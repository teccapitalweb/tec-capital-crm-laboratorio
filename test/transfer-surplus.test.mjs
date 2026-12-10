import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, PASSWORD, until, whatsappLab } from './helpers/crm.mjs';
import { metaText, metaInbound } from './helpers/fake-meta.mjs';

for (const timing of ['antes de la cotización', 'después de la cotización', 'en el nuevo pedido']) {
  test('La contadora concilia $379 contra $329 y entrega un acceso · comprobante ' + timing, async t => {
    const lab = await whatsappLab(t, { AI_PROVIDER: '' });
    const { db, admin, meta } = lab;
    const origin = lab.origin();
    const api = (path, cookie, body, expected = 200, method) => call(origin, path, { cookie, body, expected, method });
    db.prepare("INSERT INTO roles(id,name,permissions,created_at,updated_at) VALUES('fin','Contadora',?,1,1)").run(
      JSON.stringify(['sales.payments.confirm']),
    );
    const { cookie: accountant } = await api('/api/auth/register', '', {
      username: 'contaexcedente',
      name: 'Contabilidad',
      password: PASSWORD,
    });
    db.prepare("UPDATE users SET role='agent',team_role_id='fin' WHERE username='contaexcedente'").run();
    db.prepare(
      "INSERT INTO brand_members(user_id,brand_id) SELECT id,'globalvet' FROM users WHERE username='contaexcedente'",
    ).run();
    await api('/api/payments/brands/globalvet', admin, { enabled: true, expectedRevision: 0 }, 200, 'PATCH');
    await api(
      '/api/real-mode/brands/globalvet',
      admin,
      { enabled: true, confirm: true, expectedRevision: 0 },
      200,
      'PATCH',
    );
    const from = '15550100979',
      waId = () => 'wamid.' + randomUUID(),
      hello = waId();
    await metaText(origin, from, hello, 'Hola');
    const { conversation_id: cid } = await until(
      () => db.prepare('SELECT conversation_id FROM messages WHERE provider_ref=?').get(hello),
      'chat de prueba',
    );
    const base = '/api/conversations/' + cid;
    const charge = async body => (await api(base + '/orders', admin, body, 201)).order;
    const old = await charge({});
    assert.equal(old.amount_cents, 37900);
    const url = 'https://clases.example.test/ensayo-excedente';
    await api(
      '/api/course-access/editions/' + old.edition_id,
      admin,
      { enabled: true, expectedRevision: 0, body: 'Acceso a {{curso}} ' + url },
      200,
      'PUT',
    );
    const sends = () => meta.sent.filter(m => !m.refused && m.to === from && m.text?.body?.includes(url)).length;
    const upload = async () => {
      const id = waId();
      meta.media.set('7631', {
        mime: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 Ensayo de transferencia por MXN 379'),
      });
      await metaInbound(origin, from, id, {
        type: 'document',
        document: {
          id: '7631',
          mime_type: 'application/pdf',
          filename: 'recibo.pdf',
          caption: 'Ya pagué, aquí está el comprobante de transferencia',
        },
      });
      await until(() => lab.inboxRow(id)?.state === 'done', 'procesamiento del archivo');
    };
    if (timing === 'antes de la cotización') await upload();
    await api(
      base + '/messages',
      admin,
      { text: 'Te confirmo $329.00 MXN.', asAgent: true, clientRef: randomUUID() },
      201,
    );
    let selected = old;
    if (timing === 'en el nuevo pedido') {
      await api(
        '/api/coupons',
        admin,
        { brandId: 'globalvet', code: 'EST50', name: 'Estudiante', kind: 'amount', value: 5000 },
        201,
      );
      selected = await charge({ coupon: 'EST50' });
    }
    if (timing !== 'antes de la cotización') await upload();
    const receipt = db.prepare('SELECT * FROM receipts WHERE order_id=?').get(selected.id);
    assert.ok(receipt);
    const detailPath = '/api/payments/orders/' + selected.id;
    const d = await api(detailPath, accountant);
    const s = d.transferSurplus;
    assert.ok(s);
    assert.deepEqual([s.receivedCents, s.appliedCents, s.excessCents], [37900, 32900, 5000]);
    const card = await api('/api/course-access/conversations/' + cid, accountant);
    assert.equal(card.order.surplus.excessCents, 5000);
    const path = '/api/real-mode/orders/' + selected.id + '/surplus';
    const input = {
      sourceId: s.sourceId,
      sourceRevision: s.sourceRevision,
      targetId: s.targetId,
      targetRevision: s.targetRevision,
      expectedRevision: d.order.revision,
      reference: 'ENSAYO-379',
      bankVerified: true,
      receivedCents: 37900,
      appliedCents: 32900,
    };
    await api(path, accountant, { ...input, receivedCents: 32900 }, 409);
    await api(path, accountant, { ...input, bankVerified: false }, 400);
    await api(path, accountant, { ...input, expectedRevision: -1 }, 409);
    await api(path, accountant, { ...input, targetRevision: -1 }, 409);
    const { cookie: advisor } = await api('/api/auth/register', '', {
      username: 'asesorexcedente',
      name: 'Asesor',
      password: PASSWORD,
    });
    db.prepare("UPDATE users SET role='agent' WHERE username='asesorexcedente'").run();
    db.prepare(
      "INSERT INTO brand_members(user_id,brand_id) SELECT id,'globalvet' FROM users WHERE username='asesorexcedente'",
    ).run();
    await api(path, advisor, input, 403);
    await api(
      '/api/real-mode/orders/' + selected.id + '/paid',
      accountant,
      { how: 'transfer', receivedCents: 37900, reference: input.reference, expectedRevision: d.order.revision },
      409,
    );
    const writeReading = raw =>
      db.prepare("UPDATE receipts SET reading_status='done',reading=? WHERE id=?").run(JSON.stringify(raw), receipt.id);
    const read = {
      amountCents: 37900,
      currency: 'MXN',
      legible: true,
      date: new Date().toISOString().slice(0, 10),
      operationState: 'completed',
    };
    for (const invalid of [
      { operationState: 'pending' },
      { amountCents: 32900 },
      { currency: 'USD' },
      { date: '2010-01-01' },
    ]) {
      writeReading({ ...read, ...invalid });
      await api(path, accountant, input, 409);
    }
    writeReading(read);
    assert.equal(sends(), 0);
    const [a, b] = await Promise.all([api(path, accountant, input), api(path, accountant, input)]);
    assert.deepEqual(a, b);
    const result = a.settlement;
    assert.ok(result.reconciled);
    assert.equal(result.balanceStatus, 'pending');
    assert.equal(result.excessCents, 5000);
    assert.notEqual(result.targetId, old.id);
    if (selected.id !== old.id) assert.equal(result.targetId, selected.id);
    await api(path, accountant, { ...input, reference: 'OTRO-FOLIO' }, 409);
    await until(() => sends() === 1, 'acceso enviado al WhatsApp simulado');
    await upload();
    await api(path, accountant, input);
    const n = sql => db.prepare(sql).get(old.opportunity_id).n;
    assert.equal(n("SELECT count(*) n FROM orders WHERE opportunity_id=? AND status='paid'"), 1);
    assert.equal(n('SELECT count(*) n FROM enrollments WHERE opportunity_id=?'), 1);
    assert.equal(
      n(
        'SELECT count(*) n FROM course_access_deliveries d JOIN enrollments e ON e.id=d.enrollment_id WHERE e.opportunity_id=?',
      ),
      1,
    );
    const sale = await until(
      () => db.prepare("SELECT amount_cents FROM ledger_entries WHERE kind='sale' AND order_id=?").get(result.targetId),
      'venta contabilizada',
    );
    assert.equal(sale.amount_cents, 32900);
    assert.equal((await api('/api/pay/' + old.id + '/customer', '')).order.status, 'superseded');
    assert.deepEqual((await api('/api/payments/orders/' + old.id, accountant)).transferSurplus, result);
    assert.deepEqual((await api('/api/payments/orders/' + result.targetId, accountant)).transferSurplus, result);
    assert.equal(
      db.prepare("SELECT count(*) n FROM payment_events WHERE kind='transfer.reconciled' AND order_id=?").get(old.id).n,
      1,
    );
    assert.equal(db.prepare('SELECT status FROM receipts WHERE id=?').get(receipt.id).status, 'accepted');
    if (timing === 'antes de la cotización') {
      await api(base + '/action', admin, { action: 'automate' });
      const ask = async text => {
        const id = waId();
        await metaText(origin, from, id, text);
        return await until(
          () =>
            db
              .prepare(
                'SELECT r.reply_text,r.action FROM reply_log r JOIN messages m ON m.id=r.trigger_message_id WHERE m.provider_ref=?',
              )
              .get(id),
          'respuesta sobre el excedente',
        );
      };
      assert.match((await ask('¿Qué pasó con mis $50?')).reply_text, /50.00 MXN a favor.*pendiente/);
      const ret = '/api/real-mode/orders/' + old.id + '/surplus/return';
      const corrected = '/api/real-mode/orders/' + result.targetId + '/surplus/return';
      const request = {
        targetId: result.targetId,
        reference: 'REGRESO-FICTICIO',
        bankVerified: true,
        amountCents: 5000,
      };
      await api(ret, advisor, request, 403);
      await api(ret, accountant, { ...request, bankVerified: false }, 400);
      await api(ret, accountant, { ...request, amountCents: 32900 }, 409);
      await api(ret, accountant, { ...request, reference: input.reference }, 409);
      const [first, retry] = await Promise.all([api(ret, accountant, request), api(corrected, accountant, request)]);
      assert.deepEqual(first, retry);
      assert.equal(first.settlement.balanceStatus, 'returned');
      assert.equal(first.settlement.refund.recordedBy, 'Contabilidad');
      assert.ok(first.settlement.refund.recordedAt > 0);
      await api(ret, accountant, { ...request, reference: 'OTRO-FOLIO' }, 409);
      assert.deepEqual((await api(detailPath, accountant)).transferSurplus, first.settlement);
      const answer = await ask('¿Ya me devolvieron los 50 pesos?');
      assert.match(answer.reply_text, /registró la devolución de 50.00 MXN/);
      assert.ok(!answer.reply_text.includes(request.reference));
      // un importe que no cuadra lo revisa el equipo por dentro; la IA sigue atendiendo (docs/PLAN_IA_SIEMPRE_VENDE.md)
      const mismatch = await ask('¿Qué pasó con mis $80?');
      assert.equal(mismatch.action, 'replied');
      assert.doesNotMatch(mismatch.reply_text, /asesor/);
      assert.equal((await ask('¿Qué pasó con mis $50 USD?')).action, 'replied');
      assert.equal(
        n(
          "SELECT count(*) n FROM payment_events p JOIN orders o ON o.id=p.order_id WHERE o.opportunity_id=? AND p.kind='surplus.returned'",
        ),
        1,
      );
      assert.equal(
        n('SELECT count(*) n FROM ledger_entries l JOIN orders o ON o.id=l.order_id WHERE o.opportunity_id=?'),
        1,
      );
      assert.equal(
        n(
          'SELECT sum(l.amount_cents) n FROM ledger_entries l JOIN orders o ON o.id=l.order_id WHERE o.opportunity_id=?',
        ),
        32900,
      );
    }
    assert.equal(sends(), 1);
  });
}

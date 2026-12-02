import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, PASSWORD, until, whatsappLab } from './helpers/crm.mjs';
import { metaInbound, metaText } from './helpers/fake-meta.mjs';

test('WhatsApp: tarifa de estudiante, conciliación y acceso único al reenviar el comprobante', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '' });
  const { db, admin, meta } = lab;
  const origin = lab.origin();
  const api = (path, cookie, body, expected = 200, method) => call(origin, path, { cookie, body, expected, method });
  const staff = async (username, roleId = null) => {
    const { cookie } = await api('/api/auth/register', '', { username, name: username, password: PASSWORD });
    const { id } = db.prepare('SELECT id FROM users WHERE username=?').get(username);
    db.prepare("UPDATE users SET role='agent',team_role_id=? WHERE id=?").run(roleId, id);
    db.prepare("INSERT INTO brand_members(user_id,brand_id) VALUES(?,'globalvet')").run(id);
    return { id, cookie };
  };
  db.prepare("INSERT INTO roles(id,name,permissions,created_at,updated_at) VALUES('fin','Contadora',?,1,1)").run(
    JSON.stringify(['sales.payments.confirm']),
  );
  const advisor = await staff('asesorprueba');
  const accountant = await staff('contaprueba', 'fin');
  db.prepare(
    "INSERT INTO finance_access(user_id,can_mark_paid,granted_by,created_at) SELECT ?,0,id,1 FROM users WHERE role='admin' LIMIT 1",
  ).run(accountant.id);
  const { entry } = await api(
    '/api/replies/knowledge',
    admin,
    {
      brandId: 'globalvet',
      topic: 'general',
      question: '¿Hay descuento para estudiantes?',
      answer:
        'Sí, tenemos descuento para estudiantes. Mándanos tu credencial vigente y un asesor te confirma el precio.',
    },
    201,
  );
  await api('/api/replies/knowledge/' + entry.id + '/approve', admin, { expectedRevision: entry.revision });
  await api('/api/payments/brands/globalvet', admin, { enabled: true, expectedRevision: 0 }, 200, 'PATCH');
  await api(
    '/api/real-mode/brands/globalvet',
    admin,
    { enabled: true, confirm: true, expectedRevision: 0 },
    200,
    'PATCH',
  );

  const from = '15550100077';
  const waId = () => 'wamid.' + randomUUID();
  const reply = providerId =>
    db
      .prepare(
        'SELECT r.action,r.reply_text,m.conversation_id FROM reply_log r JOIN messages m ON m.id=r.trigger_message_id WHERE m.provider_ref=?',
      )
      .get(providerId);
  const ask = waId();
  await metaText(origin, from, ask, '¿Hay descuento para estudiantes con credencial?');
  const first = await until(() => reply(ask), 'respuesta sobre el descuento');
  assert.match(first.reply_text, /credencial vigente/);
  const cid = first.conversation_id;
  const course = db
    .prepare('SELECT k.id,k.title FROM conversations c JOIN courses k ON k.id=c.course_id WHERE c.id=?')
    .get(cid);
  const base = '/api/conversations/' + cid;
  const doc = (mediaId, caption) => ({
    type: 'document',
    document: { id: mediaId, mime_type: 'application/pdf', filename: 'documento.pdf', caption },
  });
  meta.media.set('7101', { mime: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Credencial ficticia') });
  const credential = waId();
  await metaInbound(origin, from, credential, doc('7101', 'Aquí está mi credencial'));
  const handoff = await until(() => reply(credential), 'entrega al asesor');
  assert.equal(handoff.action, 'escalated');
  assert.ok(handoff.reply_text.includes(course.title));
  const ops = '/api/operations/conversations/' + cid;
  const { state } = await api(ops, advisor.cookie);
  await api(ops + '/take', advisor.cookie, { expectedRevision: state.revision, clientRef: randomUUID() });
  const agreed = 32900;
  const coupon = 'CREDENCIAL';
  const initial = await api(base + '/orders/preview', advisor.cookie);
  const list = initial.amountCents;
  assert.match(initial.couponError, /total exacto/);
  assert.equal(initial.message, null);
  assert.ok(list > agreed);
  await api(
    '/api/coupons',
    admin,
    {
      brandId: 'globalvet',
      courseId: course.id,
      name: 'Tarifa de prueba',
      code: coupon,
      kind: 'amount',
      value: list - agreed,
    },
    201,
  );
  const preview = await api(base + '/orders/preview?coupon=' + coupon, advisor.cookie);
  assert.match(preview.couponError, /CREDENCIAL.*329\.00.*total exacto/);
  const quote = 'Revisé tu credencial. El precio de estudiante para ' + course.title + ' es de $329.00 MXN.';
  const delivered = text => meta.sent.filter(m => !m.refused && m.to === from && m.text?.body?.includes(text));
  await api(base + '/messages', advisor.cookie, { asAgent: true, text: quote, clientRef: randomUUID() }, 201);
  await until(() => delivered(quote).length, 'cotización en WhatsApp');
  const forgotten = await api(base + '/orders/preview', advisor.cookie);
  assert.match(forgotten.couponError, /329\.00.*379\.00/);
  assert.equal(forgotten.message, null);
  const blocked = await api(base + '/orders', advisor.cookie, {}, 409);
  assert.match(blocked.error, /329\.00/);
  await api(
    '/api/coupons',
    admin,
    { brandId: 'globalvet', courseId: course.id, name: 'Otro descuento', code: 'OTRO', kind: 'amount', value: 1000 },
    201,
  );
  const wrong = await api(base + '/orders/preview?coupon=OTRO', advisor.cookie);
  assert.match(wrong.couponError, /329\.00.*369\.00/);
  assert.equal(wrong.message, null);
  await api(base + '/orders', advisor.cookie, { coupon: 'OTRO' }, 409);
  assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE conversation_id=?').get(cid).n, 0);
  assert.equal(delivered('$379.00').length, 0);
  assert.equal(delivered('$369.00').length, 0);
  assert.equal((await api(base + '/orders/preview?coupon=' + coupon, advisor.cookie)).couponError, null);
  let { order } = await api(base + '/orders', advisor.cookie, { coupon }, 201);
  assert.equal(order.amount_cents, agreed);
  assert.equal(order.discount_cents, list - agreed);
  assert.equal(order.coupon_code, coupon);
  await until(
    () => delivered('$329.00').some(m => !m.text.body.includes(quote)),
    'importe del pedido enviado a WhatsApp',
  );
  // Una cotización posterior también protege el reenvío de un enlace ya creado.
  const linkEvents = () =>
    db.prepare("SELECT count(*) n FROM payment_events WHERE order_id=? AND kind='link.sent'").get(order.id).n;
  const say = text => api(base + '/messages', advisor.cookie, { asAgent: true, text, clientRef: randomUUID() }, 201);
  await say('Con el descuento, el total final es de $319.');
  const stale = await api(base + '/orders', advisor.cookie, { resend: true }, 409);
  assert.match(stale.error, /pedido anterior ya no está vigente/);
  assert.match((await api(base + '/orders/preview', advisor.cookie)).couponError, /319\.00/);
  assert.equal(linkEvents(), 1);
  await say(quote);
  const retiredId = order.id;
  assert.equal((await api('/api/pay/' + retiredId + '/customer', '')).order.status, 'superseded');
  ({ order } = await api(base + '/orders', advisor.cookie, { coupon }, 201));
  assert.notEqual(order.id, retiredId);
  const accessLink = 'https://clases.example.test/ingreso-alumna';
  await api(
    '/api/course-access/editions/' + order.edition_id,
    admin,
    {
      enabled: true,
      expectedRevision: 0,
      body: 'Hola {{nombre}}, tu acceso a {{curso}} está en ' + accessLink,
    },
    200,
    'PUT',
  );

  const reference = 'ENSAYO-0329';
  const proof = Buffer.from('%PDF-1.4 Transferencia ficticia MXN 329.00. Referencia ' + reference);
  const upload = async (mediaId, eventId) => {
    meta.media.set(mediaId, { mime: 'application/pdf', buffer: proof });
    const result = await metaInbound(
      origin,
      from,
      eventId,
      doc(mediaId, 'Ya pagué, adjunto el comprobante de transferencia'),
    );
    assert.equal(result.status, 200);
    await until(() => lab.inboxRow(eventId)?.state === 'done', 'procesamiento del comprobante');
    assert.ok(db.prepare('SELECT id FROM messages WHERE provider_ref=?').get(eventId));
  };
  const count = sql => db.prepare(sql).get(order.id).n;
  const proofs = () => count('SELECT count(*) n FROM receipts WHERE order_id=?');
  const enrollments = () => count('SELECT count(*) n FROM enrollments WHERE order_id=?');
  const accesses = () =>
    count(
      'SELECT count(*) n FROM course_access_deliveries d JOIN enrollments e ON e.id=d.enrollment_id WHERE e.order_id=?',
    );
  const noticeCount = () =>
    db
      .prepare("SELECT count(*) n FROM notifications WHERE kind='receipt' AND conversation_id=? AND user_id=?")
      .get(cid, accountant.id).n;
  const firstReceipt = waId();
  await upload('7102', firstReceipt);
  await Promise.all([upload('7102', firstReceipt), upload('7103', waId()), upload('7105', waId())]);
  await until(() => noticeCount() === 1, 'aviso para la contadora');
  assert.equal(proofs(), 1);
  const card = await api('/api/course-access/conversations/' + cid, accountant.cookie);
  assert.equal(card.order.status, 'review');
  assert.equal(card.order.canMarkPaid, true);
  const response = await fetch(origin + card.receipt.url, { headers: { Cookie: accountant.cookie } });
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), proof);
  const { revision } = db.prepare('SELECT revision FROM orders WHERE id=?').get(order.id);
  const paidPath = '/api/real-mode/orders/' + order.id + '/paid';
  const payment = {
    how: 'transfer',
    reference,
    receivedCents: agreed,
    expectedRevision: revision,
    clientRef: randomUUID(),
  };
  await api(paidPath, advisor.cookie, payment, 403);
  for (const mismatch of [agreed - 1, list]) {
    await api(paidPath, accountant.cookie, { ...payment, receivedCents: mismatch, clientRef: randomUUID() }, 409);
  }
  assert.equal(enrollments(), 0);
  assert.equal(accesses(), 0);
  assert.equal(delivered(accessLink).length, 0);
  const confirmed = (await api(paidPath, accountant.cookie, payment)).order;
  assert.equal(confirmed.status, 'paid');
  assert.equal(confirmed.confirmed_by, accountant.id);
  assert.equal(confirmed.amount_cents, agreed);
  await until(() => delivered(accessLink).length, 'acceso enviado al alumno por WhatsApp');
  await Promise.all([upload('7104', waId()), api(paidPath, accountant.cookie, payment)]);
  const { stats } = await api('/api/payments/orders?brand=globalvet', admin);
  assert.equal(stats.paidAmountCents, agreed);
  assert.equal(count("SELECT count(*) n FROM payment_events WHERE order_id=? AND kind='manual.recorded'"), 1);
  const { details } = db
    .prepare("SELECT details FROM payment_events WHERE order_id=? AND kind='manual.recorded'")
    .get(order.id);
  assert.equal(JSON.parse(details).receivedCents, agreed);
  assert.equal(JSON.parse(details).reference, reference);
  assert.equal(proofs(), 1);
  assert.equal(noticeCount(), 1);
  assert.equal(enrollments(), 1);
  assert.equal(accesses(), 1);
  assert.equal(delivered(accessLink).length, 1);
  t.diagnostic(
    'Catálogo ' +
      list / 100 +
      ' MXN; cotización, pedido y cobro conciliado 329 MXN; 1 comprobante, 1 inscripción y 1 envío de acceso.',
  );
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, PASSWORD, until, whatsappLab } from './helpers/crm.mjs';
import { metaInbound, metaText } from './helpers/fake-meta.mjs';

test('una credencial adjunta conserva el curso y llega al asesor, incluso con un pedido abierto', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '' });
  const { db, admin } = lab;
  const origin = lab.origin();
  const { entry } = await call(origin, '/api/replies/knowledge', {
    cookie: admin,
    expected: 201,
    body: {
      brandId: 'globalvet',
      topic: 'general',
      question: '¿Hay descuento para estudiantes?',
      answer:
        'Sí, tenemos precio especial para estudiantes. Sólo necesitamos un comprobante de que estás estudiando (tu credencial vigente o un documento oficial de tu escuela). Mándamelo por aquí y una persona del equipo te confirma el precio de estudiante para tu curso y te pasa los datos de pago.',
    },
  });
  await call(origin, '/api/replies/knowledge/' + entry.id + '/approve', {
    cookie: admin,
    body: { expectedRevision: entry.revision },
  });
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, expectedRevision: 0 },
  });
  const customer = (
    await call(origin, '/api/auth/register', {
      body: { username: 'alumna', name: 'Alumna de prueba', password: PASSWORD },
    })
  ).cookie;
  const file = {
    name: 'archivo.pdf',
    type: 'application/pdf',
    base64: Buffer.from('%PDF-1.4 muestra ficticia sin datos personales').toString('base64'),
  };
  const title = db.prepare("SELECT title FROM courses WHERE id='aves'").get().title;
  for (const [channel, caption, withOrder] of [
    ['whatsapp', '', false],
    ['instagram', 'Aquí está mi credencial', true],
  ]) {
    const { conversation: c } = await call(origin, '/api/conversations', {
      cookie: customer,
      body: { courseId: 'aves', channel },
    });
    const base = '/api/conversations/' + c.id;
    const send = (text, attachment, clientRef = randomUUID(), expected = 201) =>
      call(origin, base + '/messages', { cookie: customer, expected, body: { text, attachment, clientRef } });
    let order;
    if (withOrder) {
      await send('Quiero inscribirme al curso');
      order = await until(
        () => db.prepare("SELECT id FROM orders WHERE conversation_id=? AND status='pending'").get(c.id),
        'pedido abierto por el asistente',
      );
    }
    await send('¿Hay descuento para estudiantes con credencial?');
    await until(
      () =>
        db
          .prepare(
            "SELECT id FROM messages WHERE conversation_id=? AND sender_kind='automation' AND text LIKE '%credencial vigente%'",
          )
          .get(c.id),
      'la petición de credencial',
    );
    const ref = randomUUID();
    if (withOrder) {
      const sideQuestion = await send('¿Cuándo empieza el curso?');
      await until(
        () =>
          db.prepare("SELECT id FROM reply_log WHERE trigger_message_id=? AND action='replied'").get(sideQuestion.id),
        'respuesta del otro turno sobre fechas',
      );
    }
    const upload = await send(caption, file, ref);
    const outcome = await until(
      () => db.prepare('SELECT action,reply_text FROM reply_log WHERE trigger_message_id=?').get(upload.id),
      'la decisión tras el adjunto',
    );
    t.diagnostic(channel + ' · ' + outcome.action + ' · ' + outcome.reply_text);
    assert.equal(outcome.action, 'escalated');
    assert.ok(outcome.reply_text.includes(title));
    assert.match(outcome.reply_text, /asesor/);
    assert.doesNotMatch(outcome.reply_text, /m[aá]nda|env[ií]a|\$|aprobada/i);
    const detail = await call(origin, base, { cookie: admin });
    assert.equal(detail.conversation.course_id ?? detail.conversation.courseId, 'aves');
    assert.equal(detail.conversation.status, 'waiting');
    assert.ok(db.prepare('SELECT queued_since FROM service_state WHERE conversation_id=?').get(c.id).queued_since);
    const { messages } = await call(origin, base + '/messages', { cookie: admin });
    const evidence = messages.find(m => m.id === upload.id);
    assert.ok(evidence.attachmentUrl);
    assert.equal((await fetch(origin + evidence.attachmentUrl, { headers: { Cookie: admin } })).status, 200);
    assert.equal((await send(caption, file, ref, 200)).duplicate, true);
    if (order) {
      await send('Aquí está otra vez mi credencial', file);
      assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'pending');
      assert.equal(db.prepare('SELECT count(*) n FROM receipts WHERE order_id=?').get(order.id).n, 0);
      await send('Ya pagué, aquí está mi comprobante de transferencia', file);
      assert.equal(db.prepare('SELECT count(*) n FROM receipts WHERE order_id=?').get(order.id).n, 1);
    }
  }
  const replyFor = id =>
    db
      .prepare(
        'SELECT r.action,r.reply_text,m.conversation_id FROM reply_log r JOIN messages m ON m.id=r.trigger_message_id WHERE m.provider_ref=?',
      )
      .get(id);
  const question = '¿Hay descuento para estudiantes con credencial?';
  for (const [from, withFile] of [
    ['15550100101', true],
    ['15550100102', false],
  ]) {
    const ask = 'wamid.' + randomUUID();
    await metaText(origin, from, ask, question);
    await until(
      () => replyFor(ask)?.reply_text.includes('credencial vigente'),
      'respuesta sobre descuento por el adaptador de WhatsApp',
    );
    const id = 'wamid.' + randomUUID();
    if (withFile) {
      lab.meta.media.set('4501', {
        mime: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/ukAAAAASUVORK5CYII=',
          'base64',
        ),
      });
      await metaInbound(origin, from, id, {
        type: 'image',
        image: { id: '4501', mime_type: 'image/png', caption: 'Aki esta, profe 👍' },
      });
    } else await metaText(origin, from, id, 'Ya se la mandé');
    const r = await until(() => replyFor(id), 'pase al asesor desde WhatsApp');
    t.diagnostic((withFile ? 'foto por WhatsApp' : 'aviso sin adjunto') + ' · ' + r.reply_text);
    assert.equal(r.action, 'escalated');
    assert.ok(r.reply_text.includes(title));
    assert.match(r.reply_text, withFile ? /Recibí tu archivo/ : /localice la credencial/);
    assert.doesNotMatch(r.reply_text, /m[aá]nda|env[ií]a|\$/i);
  }
});

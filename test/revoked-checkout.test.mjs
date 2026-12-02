import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { call, PASSWORD, until, whatsappLab } from './helpers/crm.mjs';
import { metaText } from './helpers/fake-meta.mjs';

test('un enlace abierto a $379 deja de aceptar pagos al acordar $329 por chat', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '', CONNECTOR_WEBHOOK_SECRET: 'prueba-local' });
  const { db, admin } = lab;
  const origin = lab.origin();
  const api = (path, options = {}) => call(origin, path, options);
  await api('/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, expectedRevision: 0 },
  });
  const from = '15550100188';
  const hello = 'wamid.' + randomUUID();
  await metaText(origin, from, hello, 'Hola');
  const { conversation_id: cid } = await until(
    () => db.prepare('SELECT conversation_id FROM messages WHERE provider_ref=?').get(hello),
    'conversación del alumno ficticio',
  );
  const base = '/api/conversations/' + cid;
  const charge = async body => (await api(base + '/orders', { cookie: admin, body, expected: 201 })).order;
  const say = text =>
    api(base + '/messages', { cookie: admin, body: { text, asAgent: true, clientRef: randomUUID() }, expected: 201 });
  const old = await charge({});
  const path = '/api/pay/' + old.id;
  await until(
    () => lab.meta.sent.some(m => m.to === from && m.text?.body?.includes(old.id)),
    'enlace original entregado',
  );
  const opened = (await api(path + '/customer')).order;
  assert.equal(opened.status, 'pending');
  assert.match(opened.amountLabel, /379\.00/);
  assert.ok(opened.methods.length);
  await say('¿Quieres que revise si hay descuento con credencial?');
  assert.equal((await api(path + '/customer')).order.status, 'pending');
  await say('Te confirmo $329.00 MXN.');
  // El botón de la pestaña abierta envía la misma petición, sin volver a consultar el pedido.
  for (const method of ['card', 'oxxo']) await api(path + '/pay', { body: { method }, expected: 409 });
  const retired = (await api(path + '/customer')).order;
  assert.notEqual(retired.status, 'pending');
  assert.match(retired.statusLabel, /tarifa|precio/i);
  assert.deepEqual(retired.methods, []);
  assert.equal(retired.checkoutUrl, null);
  assert.equal(retired.paymentInstructions, null);
  assert.equal(retired.paymentImageUrl, null);
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(old.id).n, 0);
  const raw = JSON.stringify({
    events: [
      { id: randomUUID(), type: 'payment.succeeded', data: { orderId: old.id, amountCents: 37900, method: 'card' } },
    ],
  });
  const callback = await fetch(origin + '/api/webhooks/payment/simulated', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-lab-signature': createHmac('sha256', 'prueba-local').update(raw).digest('hex'),
    },
    body: raw,
  });
  assert.equal(callback.status, 200);
  assert.match((await callback.json()).results[0].result, /rechazado: enlace desactivado/);
  await say('El total a pagar es de $379.00.');
  await api(path + '/pay', { body: { method: 'card' }, expected: 409 });
  await say('El total a pagar es de $329.00.');
  await api('/api/coupons', {
    cookie: admin,
    expected: 201,
    body: { brandId: 'globalvet', code: 'ESCOLAR50', name: 'Estudiante de prueba', kind: 'amount', value: 5000 },
  });
  const next = await charge({ coupon: 'ESCOLAR50' });
  assert.notEqual(old.id, next.id);
  assert.equal(next.amount_cents, 32900);
  assert.equal((await api('/api/pay/' + next.id + '/pay', { body: { method: 'card' } })).order.status, 'paid');
  await api(path + '/pay', { body: { method: 'card' }, expected: 409 });
  assert.deepEqual(
    db
      .prepare('SELECT order_id FROM enrollments WHERE order_id IN (?,?)')
      .all(old.id, next.id)
      .map(r => r.order_id),
    [next.id],
  );
});

test('un enlace anterior a la actualización conserva la primera recotización posterior al envío', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '' });
  const { db, admin } = lab;
  const api = (path, cookie, body, expected = 200, method) =>
    call(lab.origin(), path, { cookie, body, expected, method });
  await api('/api/payments/brands/globalvet', admin, { enabled: true, expectedRevision: 0 }, 200, 'PATCH');
  const { cookie } = await api('/api/auth/register', '', {
    username: 'alumnolegacy',
    name: 'Estudiante de prueba',
    password: PASSWORD,
  });
  const { conversation: c } = await api('/api/conversations', cookie, { courseId: 'aves', channel: 'whatsapp' });
  const { order: o } = await api('/api/conversations/' + c.id + '/orders', admin, {}, 201);
  // Reproduce la base anterior: evento sin posición del chat y mensajes ya guardados sin el nuevo aviso.
  db.prepare(
    "UPDATE payment_events SET details=json_remove(details,'$.messageSeq') WHERE order_id=? AND kind='created'",
  ).run(o.id);
  const insert = db.prepare(
    "INSERT INTO messages(id,conversation_id,sender_kind,text,client_ref,created_at) VALUES(?,?,'agent',?,?,?)",
  );
  for (const price of [329, 379])
    insert.run(randomUUID(), c.id, 'El total a pagar es de $' + price + '.', randomUUID(), o.created_at + 1);
  const path = '/api/payments/orders/' + o.id;
  await api(path + '/pay', cookie, { method: 'oxxo' }, 409);
  assert.equal((await api(path + '/customer', cookie)).order.status, 'superseded');
  assert.equal(
    db.prepare("SELECT count(*) n FROM payment_events WHERE order_id=? AND kind='quote.revoked'").get(o.id).n,
    1,
  );
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(o.id).status, 'cancelled');
});

test('con comprobante en revisión, el enlace pierde vigencia y la evidencia queda disponible para contabilidad', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '' });
  const { db, admin } = lab;
  const api = (path, cookie, body, expected = 200, method) =>
    call(lab.origin(), path, { cookie, body, expected, method });
  const { cookie: student } = await api('/api/auth/register', '', {
    username: 'alumnoprueba',
    name: 'Alumno de prueba',
    password: PASSWORD,
  });
  await api('/api/payments/brands/globalvet', admin, { enabled: true, expectedRevision: 0 }, 200, 'PATCH');
  await api(
    '/api/real-mode/brands/globalvet',
    admin,
    {
      enabled: true,
      expectedRevision: 0,
      confirm: true,
      paymentInstructions: 'Instrucciones ficticias de laboratorio.',
    },
    200,
    'PATCH',
  );
  const { conversation } = await api('/api/conversations', student, { courseId: 'aves', channel: 'whatsapp' });
  const base = '/api/conversations/' + conversation.id;
  await api(base + '/messages', student, { text: 'Hola', clientRef: randomUUID() }, 201);
  const { order } = await api(base + '/orders', admin, {}, 201);
  const path = '/api/payments/orders/' + order.id;
  assert.match((await api(path + '/customer', student)).order.paymentInstructions, /ficticias/);
  const proof = Buffer.from('%PDF-1.4 Comprobante ficticio');
  await api(
    base + '/messages',
    student,
    {
      text: 'Ya pagué por transferencia',
      clientRef: randomUUID(),
      attachment: { name: 'recibo.pdf', type: 'application/pdf', base64: proof.toString('base64') },
    },
    201,
  );
  await api(
    base + '/messages',
    admin,
    { asAgent: true, text: 'Con la credencial te queda en $329.00.', clientRef: randomUUID() },
    201,
  );
  const retired = (await api(path + '/customer', student)).order;
  assert.equal(retired.status, 'superseded');
  assert.equal(retired.paymentInstructions, null);
  assert.deepEqual(retired.methods, []);
  await api(path + '/pay', student, { method: 'card' }, 409);
  const card = await api('/api/course-access/conversations/' + conversation.id, admin);
  assert.equal(card.order.status, 'review');
  assert.equal(card.order.canMarkPaid, false);
  assert.equal(card.order.link, null);
  const evidence = await fetch(lab.origin() + card.receipt.url, { headers: { Cookie: admin } });
  assert.deepEqual(Buffer.from(await evidence.arrayBuffer()), proof);
  const rejected = await api(
    '/api/real-mode/orders/' + order.id + '/paid',
    admin,
    { how: 'transfer', reference: 'ENSAYO-ANTERIOR', receivedCents: 37900, expectedRevision: card.order.revision },
    409,
  );
  assert.match(rejected.error, /cambio de tarifa/);
  assert.equal(
    db.prepare("SELECT count(*) n FROM payment_events WHERE order_id=? AND kind='manual.recorded'").get(order.id).n,
    0,
  );
  assert.equal(db.prepare('SELECT status FROM receipts WHERE order_id=?').get(order.id).status, 'pending');
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(order.id).n, 0);
  await api('/api/payments/receipts/' + card.receipt.id + '/reject', admin, {
    reason: 'Se aclaró el importe con el alumno.',
  });
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'cancelled');
});

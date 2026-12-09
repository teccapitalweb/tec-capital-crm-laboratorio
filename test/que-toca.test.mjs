// «Qué toca ahora» (docs/PLAN_QUE_TOCA_AHORA.md): las reglas son funciones puras sobre lo que el CRM ya guarda; en un
// servidor real, una persona que pidió precio sin pedido, una que lleva más de una hora esperando, una que dijo «lo
// pienso» hace días, un comprobante por revisar y un pago sin accesos salen en orden de urgencia con su siguiente paso;
// cada conversación sale una sola vez; el alcance es por marca; la razón de una conversación se pide aparte; la persona
// cliente no ve nada. Todos los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ago, reasonOf, WAIT_MS } from '../server/modules/que-toca/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const H = 3600_000,
  D = 24 * H;
const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
]).toString('base64');

test('reglas: motivo, orden y textos en palabras', () => {
  assert.equal(ago(5 * 60_000), '5 min');
  assert.equal(ago(80 * 60_000), '1 h 20 min');
  assert.equal(ago(3 * H), '3 h');
  assert.equal(ago(26 * H), '1 día');
  assert.equal(ago(3 * D), '3 días');
  const now = Date.now();
  const base = {
    last_kind: 'automation',
    last_at: now - 10 * 60_000,
    order_status: null,
    price_at: null,
    think_at: null,
  };
  assert.equal(reasonOf(base, now), null, 'contestada y sin nada pendiente');
  assert.equal(
    reasonOf({ ...base, last_kind: 'customer', last_at: now - 20 * 60_000 }, now),
    null,
    'menos de una hora no urge',
  );
  const w = reasonOf({ ...base, last_kind: 'customer', last_at: now - WAIT_MS - 20 * 60_000 }, now);
  assert.equal(w.kind, 'wait');
  assert.equal(w.label, 'Lleva 1 h 20 min esperando');
  assert.equal(w.action, 'reply');
  const p = reasonOf({ ...base, price_at: now - 2 * H }, now);
  assert.equal(p.kind, 'price');
  assert.equal(p.actionLabel, 'Mandar enlace de pago');
  assert.equal(
    reasonOf({ ...base, price_at: now - 2 * H, order_status: 'pending' }, now),
    null,
    'con pedido vivo ya no',
  );
  assert.equal(reasonOf({ ...base, price_at: now - 4 * D }, now), null, 'un precio de hace 4 días ya no cuenta');
  assert.equal(reasonOf({ ...base, price_at: now - 2 * H, order_status: 'cancelled' }, now).kind, 'price');
  const t = reasonOf({ ...base, think_at: now - 3 * D, last_customer_at: now - 3 * D }, now);
  assert.equal(t.kind, 'think');
  assert.equal(t.label, 'Dijo «lo pienso» hace 3 días');
  assert.equal(reasonOf({ ...base, think_at: now - 1 * D }, now), null, 'todavía no toca seguimiento');
  assert.equal(reasonOf({ ...base, think_at: now - 8 * D }, now), null, 'muy viejo');
  assert.equal(
    reasonOf({ ...base, think_at: now - 3 * D, last_customer_at: now - 1 * D }, now),
    null,
    'si volvió a escribir después, ya no es «lo pienso»',
  );
  // lo más urgente manda cuando hay varios motivos
  assert.equal(
    reasonOf({ ...base, order_status: 'review', price_at: now - H, last_kind: 'customer', last_at: now - 2 * H }, now)
      .kind,
    'pay',
  );
  assert.equal(
    reasonOf({ ...base, access_pending: 1, last_kind: 'customer', last_at: now - 2 * H }, now).kind,
    'access',
  );
  assert.equal(reasonOf({ ...base, last_kind: 'customer', last_at: now - 2 * H, price_at: now - H }, now).kind, 'wait');
});

test('en el servidor: la lista por urgencia, el alcance por marca y la razón de una conversación', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-que-toca-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  assertSchemaCurrent(db);
  const admin = await registerAdmin(origin, code);
  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const person = async (username, name, courseId = 'aves') => {
    const cookie = await register(username, name);
    const conv = (await call(origin, '/api/conversations', { cookie, body: { courseId, channel: 'whatsapp' } }))
      .conversation;
    const say = text =>
      call(origin, '/api/conversations/' + conv.id + '/messages', {
        cookie,
        body: { text, clientRef: randomUUID() },
        expected: 201,
      });
    return { cookie, conv, say };
  };
  const ps = (await call(origin, '/api/payments/settings', { cookie: admin })).settings.find(
    s => s.brand_id === 'globalvet',
  );
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, linkHours: 48, expectedRevision: ps.revision },
  });
  const list = (cookie = admin, q = '') => call(origin, '/api/que-toca' + q, { cookie });
  const answered = conv =>
    until(
      () =>
        db.prepare("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind!='customer'").get(conv.id)
          .n > 0,
      'la respuesta del asistente',
      { logs: server.logs },
    );

  // nada pendiente al principio
  assert.deepEqual((await list()).items, []);

  // 1) precio sin pedido
  const luis = await person('luis', 'Luis Ramos');
  await luis.say('Hola, ¿cuánto cuesta el curso?');
  await answered(luis.conv);
  let r = await list();
  assert.equal(r.total, 1);
  assert.equal(r.items[0].kind, 'price');
  assert.equal(r.items[0].customerName, 'Luis Ramos');
  assert.equal(r.items[0].action, 'charge');
  assert.equal(r.counts.price, 1);

  // 2) esperando: una persona del equipo tomó el chat y la cliente volvió a escribir hace más de una hora
  const rosa = await person('rosa', 'Rosa Lira');
  await rosa.say('Hola, ¿cuánto cuesta?');
  await answered(rosa.conv);
  await call(origin, '/api/conversations/' + rosa.conv.id + '/action', { cookie: admin, body: { action: 'take' } });
  await rosa.say('¿Y me pueden dar factura?');
  db.prepare(
    "UPDATE messages SET created_at=created_at-80*60000 WHERE conversation_id=? AND sender_kind='customer' AND seq=(SELECT MAX(seq) FROM messages WHERE conversation_id=?)",
  ).run(rosa.conv.id, rosa.conv.id);
  r = await list();
  const rosaItem = r.items.find(i => i.customerName === 'Rosa Lira');
  assert.equal(rosaItem.kind, 'wait', 'esperar manda sobre el precio que también pidió');
  assert.equal(rosaItem.label, 'Lleva 1 h 20 min esperando');
  assert.equal(rosaItem.agentName, 'Administración');
  assert.equal(r.items.filter(i => i.id === rosa.conv.id).length, 1, 'una conversación sale una sola vez');

  // 3) «lo pienso» hace 3 días
  const ana = await person('ana', 'Ana Villarreal');
  await ana.say('¿Cuánto cuesta?');
  await answered(ana.conv);
  await ana.say('Lo pienso y te aviso');
  await until(
    () =>
      db.prepare("SELECT count(*) n FROM reply_log WHERE conversation_id=? AND intent='later'").get(ana.conv.id).n > 0,
    'la respuesta a «lo pienso»',
    { logs: server.logs },
  );
  db.prepare('UPDATE messages SET created_at=created_at-? WHERE conversation_id=?').run(3 * D, ana.conv.id);
  db.prepare('UPDATE reply_log SET created_at=created_at-? WHERE conversation_id=?').run(3 * D, ana.conv.id);
  // el aviso de venta caliente de ese «lo pienso» también tiene 3 días: ya pasó su ventana de 24 h
  db.prepare('UPDATE notifications SET created_at=created_at-? WHERE conversation_id=?').run(3 * D, ana.conv.id);
  r = await list();
  const anaItem = r.items.find(i => i.customerName === 'Ana Villarreal');
  assert.equal(anaItem.kind, 'think');
  assert.equal(anaItem.label, 'Dijo «lo pienso» hace 3 días');
  assert.equal(anaItem.actionLabel, 'Dar seguimiento');

  // 4) comprobante por revisar: lo más urgente, va primero
  const bea = await person('bea', 'Bea Soto');
  await bea.say('Hola, buenas tardes');
  await answered(bea.conv);
  await call(origin, '/api/conversations/' + bea.conv.id + '/orders', { cookie: admin, body: {}, expected: 201 });
  await call(origin, '/api/conversations/' + bea.conv.id + '/messages', {
    cookie: bea.cookie,
    body: { text: '', clientRef: randomUUID(), attachment: { name: 'c.png', type: 'image/png', base64: PNG } },
    expected: 201,
  });
  r = await list();
  assert.equal(r.items[0].customerName, 'Bea Soto');
  assert.equal(r.items[0].kind, 'pay');
  assert.equal(r.items[0].actionLabel, 'Revisar');
  assert.deepEqual(
    r.items.map(i => i.kind),
    ['pay', 'wait', 'price', 'think'],
    'orden: pago, esperando, precio, lo pensó',
  );
  assert.equal(r.counts.all, 4);
  assert.equal(r.total, 4);
  // con pedido vivo, Bea ya no cuenta como «pidió precio»; validado el pago, sale de la lista (sin accesos encendidos no hay nada que mandar)
  const sale = await call(origin, '/api/course-access/conversations/' + bea.conv.id, { cookie: admin });
  await call(origin, '/api/payments/receipts/' + sale.receipt.id + '/accept', { cookie: admin, body: { note: '' } });
  r = await list();
  assert.equal(
    r.items.find(i => i.customerName === 'Bea Soto'),
    undefined,
  );

  // 5) pagó y sus accesos no han salido: la apertura tiene accesos encendidos pero el pago fue de prueba y la entrega se saltó
  const cris = await person('cris', 'Cris Vega');
  await cris.say('Hola, buenas');
  await answered(cris.conv);
  const order = (
    await call(origin, '/api/conversations/' + cris.conv.id + '/orders', { cookie: admin, body: {}, expected: 201 })
  ).order;
  await call(origin, '/api/course-access/editions/' + order.edition_id, {
    cookie: admin,
    method: 'PUT',
    body: {
      enabled: true,
      body: 'Hola {{nombre}}, estos son tus accesos: https://clases.example.test/aves · guárdalos.',
      expectedRevision: 0,
    },
  });
  await call(origin, '/api/payments/orders/' + order.id + '/pay', { cookie: cris.cookie, body: { method: 'card' } });
  await until(
    () => db.prepare('SELECT count(*) n FROM course_access_deliveries WHERE conversation_id=?').get(cris.conv.id).n > 0,
    'la entrega (saltada) de accesos',
    { logs: server.logs },
  );
  r = await list();
  const crisItem = r.items.find(i => i.customerName === 'Cris Vega');
  assert.equal(crisItem.kind, 'access');
  assert.equal(crisItem.actionLabel, 'Mandar accesos');
  // Bea paga la misma apertura, así que también queda con accesos pendientes: los dos van antes que esperar
  assert.equal(r.items[0].kind, 'access', 'accesos pendientes va antes que esperar');
  assert.deepEqual(
    r.items
      .filter(i => i.kind === 'access')
      .map(i => i.customerName)
      .sort(),
    ['Bea Soto', 'Cris Vega'],
  );

  // la razón de una sola conversación, y el límite
  assert.equal(
    (await call(origin, '/api/que-toca/conversations/' + rosa.conv.id, { cookie: admin })).item.kind,
    'wait',
  );
  assert.equal(
    (await call(origin, '/api/que-toca/conversations/' + luis.conv.id, { cookie: admin })).item.kind,
    'price',
  );
  assert.equal((await list(admin, '?limit=2')).items.length, 2);
  assert.equal((await list(admin, '?limit=2')).total, 5);

  // alcance: otra marca no tiene nada; una marca ajena o la persona cliente no ven la lista
  assert.equal((await list(admin, '?brand=odonteck')).total, 0);
  assert.equal((await list(admin, '?brand=globalvet')).total, 5);
  await call(origin, '/api/que-toca', { cookie: luis.cookie, expected: 403 });
  await call(origin, '/api/que-toca/conversations/' + rosa.conv.id, { cookie: luis.cookie, expected: 403 });
  const agent = await register('asesor', 'Asesora');
  // quien se registra sin invitación es una persona cliente: no ve la lista
  await call(origin, '/api/que-toca', { cookie: agent, expected: 403 });
});

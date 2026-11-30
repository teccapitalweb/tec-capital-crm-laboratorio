// «Reactivación» (docs/PLAN_REACTIVACION.md): el grupo por antigüedad es puro; en un servidor real los que pidieron precio
// y no compraron (dormidos, sin pedido, sin secuencia) salen en el pool, reactivar en lote reutiliza las secuencias (con
// su resultado por persona), el ajuste automático se valida y es de administración para encenderlo, y «lo que se recupera»
// cuenta los pagos posteriores a una inscripción de reactivación. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ageBucket } from '../server/modules/reactivacion/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const DAY = 24 * 3600_000;

test('grupo por antigüedad (puro)', () => {
  assert.equal(ageBucket(4), 'd3_7');
  assert.equal(ageBucket(6), 'd3_7');
  assert.equal(ageBucket(7), 'd7_30');
  assert.equal(ageBucket(29), 'd7_30');
  assert.equal(ageBucket(30), 'd30');
  assert.equal(ageBucket(120), 'd30');
});

test('en el servidor: pool de fríos, ajuste automático, reactivar en lote y recuperados', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-react-'));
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
  const now = Date.now();

  // sin sesión del equipo: 401
  await call(origin, '/api/reactivacion', { expected: 401 });

  // un frío: pidió precio y no compró; lo volvemos dormido (5 días)
  const cli = (
    await call(origin, '/api/auth/register', { body: { username: 'frio', name: 'Frida Río', password: PASSWORD } })
  ).cookie;
  const conv = (
    await call(origin, '/api/conversations', { cookie: cli, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: cli,
    body: { text: '¿Cuánto cuesta el curso?', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () =>
      db
        .prepare("SELECT 1 FROM reply_log WHERE conversation_id=? AND intent='price' AND action='replied'")
        .get(conv.id),
    'la respuesta del precio',
    { logs: server.logs },
  );
  db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(now - 5 * DAY, conv.id);
  db.prepare("UPDATE reply_log SET created_at=? WHERE conversation_id=? AND intent='price'").run(
    now - 5 * DAY,
    conv.id,
  );

  // el pool lo trae, en el grupo de 3–7 días
  let v = await call(origin, '/api/reactivacion?brand=globalvet', { cookie: admin });
  assert.ok(v.pool.total >= 1);
  const frio = v.pool.items.find(i => i.id === conv.id);
  assert.ok(frio, 'el frío aparece en el pool');
  assert.equal(frio.bucket, 'd3_7');
  assert.equal(frio.intent, 'pidió precio');
  assert.equal(v.settings.brand_id, 'globalvet');
  assert.equal(v.settings.enabled, false);

  // una secuencia encendida para poder elegirla
  const seqId = randomUUID();
  db.prepare(
    'INSERT INTO sequences(id,brand_id,title,steps,settings,enabled,trigger_cursor,revision,created_at,updated_at) VALUES(?,?,?,?,?,1,0,1,?,?)',
  ).run(seqId, 'globalvet', 'Reactivación de prueba', '[]', '{}', now, now);
  v = await call(origin, '/api/reactivacion?brand=globalvet', { cookie: admin });
  assert.ok(v.sequences.some(s => s.id === seqId));

  // ajuste automático: validación, revisión, y encender es de administración
  await call(origin, '/api/reactivacion/settings', {
    cookie: admin,
    method: 'PUT',
    body: { brandId: 'globalvet', enabled: true, sequenceId: seqId, minDays: 0, expectedRevision: 0 },
    expected: 400,
  });
  await call(origin, '/api/reactivacion/settings', {
    cookie: admin,
    method: 'PUT',
    body: { brandId: 'globalvet', enabled: true, expectedRevision: 0 },
    expected: 400, // sin secuencia no se puede encender
  });
  await call(origin, '/api/reactivacion/settings', {
    cookie: admin,
    method: 'PUT',
    body: { brandId: 'globalvet', enabled: true, sequenceId: seqId, minDays: 3, expectedRevision: 9 },
    expected: 409,
  });
  const saved = (
    await call(origin, '/api/reactivacion/settings', {
      cookie: admin,
      method: 'PUT',
      body: { brandId: 'globalvet', enabled: true, sequenceId: seqId, minDays: 3, dailyCap: 10, expectedRevision: 0 },
    })
  ).settings;
  assert.equal(saved.enabled, true);
  assert.equal(saved.sequence_id, seqId);
  // una asesora no puede encenderla
  const ase = (
    await call(origin, '/api/auth/register', { body: { username: 'aseo', name: 'Aseo', password: PASSWORD } })
  ).cookie;
  const aseId = db.prepare("SELECT id FROM users WHERE username='aseo'").get().id;
  db.prepare("UPDATE users SET role='agent' WHERE id=?").run(aseId);
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(aseId, 'globalvet');
  await call(origin, '/api/reactivacion/settings', {
    cookie: ase,
    method: 'PUT',
    body: { brandId: 'globalvet', enabled: true, sequenceId: seqId, minDays: 3, expectedRevision: saved.revision },
    expected: 403,
  });

  // reactivar en lote: responde con la estructura (inscritos / omitidos con su motivo)
  const r = await call(origin, '/api/reactivacion/enroll', {
    cookie: admin,
    body: { conversationIds: [conv.id], sequenceId: seqId, clientRef: randomUUID() },
  });
  assert.ok(Array.isArray(r.enrolled) && Array.isArray(r.skipped));
  assert.equal(r.enrolled.length + r.skipped.length, 1, 'el frío se inscribió o se omitió con su motivo');

  // «lo que se recupera»: una inscripción de reactivación con un pago posterior cuenta
  const cli2 = (
    await call(origin, '/api/auth/register', { body: { username: 'vuelto', name: 'Vito Vuelto', password: PASSWORD } })
  ).cookie;
  const conv2 = (
    await call(origin, '/api/conversations', { cookie: cli2, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv2.id + '/messages', {
    cookie: cli2,
    body: { text: 'Hola', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () => db.prepare('SELECT 1 FROM conversation_opportunities WHERE conversation_id=?').get(conv2.id),
    'la oportunidad',
    { logs: server.logs },
  );
  const opp = db
    .prepare(
      'SELECT o.id,o.contact_id FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=?',
    )
    .get(conv2.id);
  const edition = db.prepare("SELECT id FROM editions WHERE course_id='aves' AND status='published'").get();
  const startedAt = now - 2 * DAY;
  db.prepare(
    'INSERT INTO sequence_enrollments(id,sequence_id,brand_id,conversation_id,sequence_revision,definition,state,source,next_index,schedule_seq,reply_seen_seq,revision,started_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,0,0,1,?,?)',
  ).run(randomUUID(), seqId, 'globalvet', conv2.id, 1, '{}', 'active', 'reactivation', startedAt, now);
  db.prepare(
    'INSERT INTO orders(id,reference,brand_id,contact_id,opportunity_id,conversation_id,course_id,edition_id,amount_cents,currency,status,method,source,expires_at,paid_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    randomUUID(),
    'REACT-' + randomUUID().slice(0, 8),
    'globalvet',
    opp.contact_id,
    opp.id,
    conv2.id,
    'aves',
    edition.id,
    50000,
    'MXN',
    'paid',
    'transfer',
    'agent',
    now + 48 * 3600_000,
    now - DAY,
    now - DAY,
    now,
  );
  v = await call(origin, '/api/reactivacion?brand=globalvet', { cookie: admin });
  assert.ok(v.recovered.reactivados >= 1);
  assert.ok(v.recovered.pagaron >= 1);
  assert.ok(v.recovered.amountCents >= 50000);
});

// «Mi meta» (docs/PLAN_MI_META.md): el tablero del vendedor. Las funciones de mes y ritmo son puras; en un servidor real
// cada persona ve sus marcas sumadas (inscripciones = pedidos pagados del mes, monto, embudo), pone su meta por marca y
// nadie más la ve, y «Para llegar a la meta» viene de «Qué toca ahora». Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monthStart, monthWindow, paceOf } from '../server/modules/metas/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

test('mes en curso y ritmo (funciones puras)', () => {
  const tz = 'America/Mexico_City';
  const t = Date.UTC(2026, 10, 15, 18, 0); // 15 nov 12:00 en el centro de México (UTC−6)
  assert.equal(monthStart(t, tz), Date.UTC(2026, 10, 1, 6, 0), 'el mes empieza el 1 a medianoche local');
  const w = monthWindow(t, tz);
  assert.equal(w.day, 15);
  assert.equal(w.daysInMonth, 30);
  assert.equal(w.remaining, 15);
  assert.equal(w.label, 'noviembre');
  assert.equal(w.from, Date.UTC(2026, 10, 1, 6, 0));

  assert.equal(paceOf(0, 0, 15, 30).state, 'none', 'sin meta no hay estado');
  assert.equal(paceOf(10, 8, 15, 30).state, 'done', 'ya la alcanzó');
  assert.equal(paceOf(5, 10, 15, 30).state, 'ok', 'a ese ritmo llega (proyecta 10)');
  assert.equal(paceOf(3, 10, 15, 30).state, 'warn', 'a medias (proyecta 6)');
  assert.equal(paceOf(2, 10, 15, 30).state, 'bad', 'muy atrás (proyecta 4)');
  const p = paceOf(2, 10, 15, 30);
  assert.equal(Math.round(p.needPerDay * 100) / 100, 0.53, 'faltan 8 en 15 días');
  // una zona rara cae al centro de México, sin romperse
  assert.equal(monthWindow(t, 'zona/invalida').label, 'noviembre');
});

test('en el servidor: tablero sumado, meta por marca con revisión y alcance, y un pedido pagado cuenta', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-metas-'));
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

  // vista inicial: administración ve las tres marcas de demostración, sin meta todavía
  let v = await call(origin, '/api/metas', { cookie: admin });
  assert.equal(v.brands.length, 3, 'las tres marcas de demostración');
  assert.equal(v.totals.state, 'none');
  assert.equal(v.totals.goalEnrollments, 0);
  assert.ok(v.month.label);
  assert.ok(Number.isInteger(v.month.remaining));
  assert.ok(Array.isArray(v.todo));

  // poner la meta de una marca
  let r = await call(origin, '/api/metas/globalvet', {
    cookie: admin,
    method: 'PUT',
    body: { enrollments: 8, amount: 60000, expectedRevision: 0 },
  });
  assert.equal(r.brand.goalEnrollments, 8);
  assert.equal(r.brand.goalAmountCents, 6000000);
  assert.equal(r.brand.revision, 1);

  v = await call(origin, '/api/metas', { cookie: admin });
  assert.equal(v.totals.goalEnrollments, 8, 'la meta suma al total');
  assert.equal(v.brands.find(b => b.id === 'globalvet').goalEnrollments, 8);

  // validación: número inválido, revisión vieja, marca ajena
  await call(origin, '/api/metas/globalvet', {
    cookie: admin,
    method: 'PUT',
    body: { enrollments: -1, amount: 0, expectedRevision: 1 },
    expected: 400,
  });
  await call(origin, '/api/metas/globalvet', {
    cookie: admin,
    method: 'PUT',
    body: { enrollments: 5, amount: 0, expectedRevision: 0 },
    expected: 409,
  });
  await call(origin, '/api/metas/no-existe', {
    cookie: admin,
    method: 'PUT',
    body: { enrollments: 5, amount: 0, expectedRevision: 0 },
    expected: 404,
  });

  // alcance: una asesora sólo ve su marca y no puede ver /api/metas sin sesión del equipo
  await call(origin, '/api/metas', { expected: 401 });
  const asesora = (
    await call(origin, '/api/auth/register', { body: { username: 'ase', name: 'Ase', password: PASSWORD } })
  ).cookie;
  const aseId = db.prepare("SELECT id FROM users WHERE username='ase'").get().id;
  db.prepare("UPDATE users SET role='agent' WHERE id=?").run(aseId);
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(aseId, 'globalvet');
  const vase = await call(origin, '/api/metas', { cookie: asesora });
  assert.equal(vase.brands.length, 1, 'sólo su marca');
  assert.equal(vase.brands[0].id, 'globalvet');
  assert.equal(vase.brands[0].goalEnrollments, 0, 'su meta es suya: no ve la de administración');

  // un pedido pagado este mes cuenta como inscrito y suma al monto
  const conv = (
    await call(origin, '/api/conversations', { cookie: admin, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: admin,
    body: { text: 'Quiero inscribirme', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () => db.prepare('SELECT 1 FROM conversation_opportunities WHERE conversation_id=?').get(conv.id),
    'la oportunidad de la conversación',
    { logs: server.logs },
  );
  const opp = db
    .prepare(
      'SELECT o.id,o.contact_id FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=?',
    )
    .get(conv.id);
  const edition = db.prepare("SELECT id FROM editions WHERE course_id='aves' AND status='published'").get();
  const now = Date.now();
  db.prepare(
    'INSERT INTO orders(id,reference,brand_id,contact_id,opportunity_id,conversation_id,course_id,edition_id,amount_cents,currency,status,method,source,expires_at,paid_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    randomUUID(),
    'META-' + randomUUID().slice(0, 8),
    'globalvet',
    opp.contact_id,
    opp.id,
    conv.id,
    'aves',
    edition.id,
    55000,
    'MXN',
    'paid',
    'transfer',
    'agent',
    now + 48 * 3600_000,
    now,
    now,
    now,
  );
  v = await call(origin, '/api/metas', { cookie: admin });
  const gv = v.brands.find(b => b.id === 'globalvet');
  assert.equal(gv.inscritos, 1, 'el pedido pagado cuenta como inscrito');
  assert.equal(gv.amountCents, 55000);
  assert.equal(v.totals.inscritos, 1);
  assert.equal(v.funnel.inscritos, 1);
});

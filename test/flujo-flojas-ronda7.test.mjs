// Respuestas flojas de la séptima ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la séptima ronda»), con casos vecinos que no cambian:
//  · «¿Es para médicos veterinarios o también estudiantes?» no ofrece cambiar de curso.
//  · «¿Cómo pago?» da la respuesta aprobada de cómo pagar, no la de pagos en partes ni la de validar.
//  · «¿Puedo pagar en dólares?» da la respuesta aprobada de pagar desde fuera de México.
//  · «¿Cuántas horas dura en total?» suma las sesiones del horario.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { candidates } from '../server/course-match.mjs';
import { totalHours } from '../server/reply-copy.mjs';

test('preguntar para quién es el curso no es pedir otro curso', () => {
  const list = [
    { id: 'a', title: 'Citología veterinaria' },
    { id: 'b', title: 'Dermatología veterinaria' },
    { id: 'c', title: 'Parasitología clínica veterinaria' },
  ];
  assert.deepEqual(candidates(list, 'es para medicos veterinarios o tambien estudiantes?', { strict: true }), []);
  assert.deepEqual(candidates(list, 'para quien es el curso de veterinaria?', { strict: true }), []);
  assert.equal(candidates(list, 'tambien tienen cursos de veterinaria?', { strict: true }).length, 3, 'vecino');
});

test('las horas en total salen de las sesiones', () => {
  const ctx = { style: { emojis: false } };
  assert.equal(
    totalHours({ ...ctx, sessions: [120, 120, 120, 120].map(m => ({ duration_min: m })) }),
    'En total son 8 horas: 4 sesiones de 2 horas.',
  );
  assert.equal(totalHours({ ...ctx, sessions: [{ duration_min: 90 }] }), 'En total son 1 hora y 30 minutos.');
  assert.equal(totalHours({ ...ctx, sessions: [{ duration_min: 120 }, { duration_min: null }] }), '');
  assert.equal(totalHours({ ...ctx, sessions: [] }), '');
});

test('respuestas flojas de la séptima ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo7-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE brand_id='globalvet'").run();
  let at = Date.now();
  const knowledge = (topic, question, answer) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, answer, at, (at += 1000));
  knowledge(
    'payment',
    '¿Cómo puedo pagar?',
    'Puedes pagar por depósito o transferencia bancaria, o en efectivo en OXXO.',
  );
  knowledge(
    'payment',
    '¿Tienen meses sin intereses o puedo pagar en partes?',
    'El pago es en una sola exhibición, sin pagos en partes.',
  );
  knowledge('payment', '¿Cuánto tardan en validar mi pago?', 'Validar un pago lo hace una persona del equipo.');
  knowledge(
    'general',
    'Soy de otro país, ¿puedo tomar el curso?',
    'Claro. Desde fuera de México el pago se hace por PayPal.',
  );
  const now = Date.now(),
    D = 86400000;
  db.prepare("UPDATE editions SET starts_at=?, ends_at=? WHERE id='edition-aves'").run(now + 2 * D, now + 5 * D);
  for (let i = 0; i < 4; i++)
    db.prepare(
      "INSERT INTO edition_sessions(id,edition_id,brand_id,number,title,starts_at,duration_min,status,created_at,updated_at) VALUES(?,'edition-aves','globalvet',?,?,?,120,'scheduled',?,?)",
    ).run(randomUUID(), i + 1, 'Sesión ' + (i + 1), now + (2 + i) * D, now, now);
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- cómo pagar: las formas de pago, no los pagos en partes ni la validación
  for (const text of ['ok me interesa, como pago?', 'como pago?', 'cuales son las formas de pago?']) {
    const r = await sim(text);
    assert.match(r.reply, /depósito o transferencia/, text + ' → ' + r.reason);
  }
  assert.match((await sim('se puede pagar en partes?')).reply, /una sola exhibición/, 'vecino: pagos en partes');
  assert.match((await sim('cuanto tardan en validar mi pago?')).reply, /Validar un pago/, 'vecino: validar');

  // ---- dólares: la de pagar desde fuera de México
  const usd = await sim('puedo pagar en dolares?');
  assert.match(usd.reply, /fuera de México/, usd.reason);

  // ---- horas en total: la suma del horario
  const horas = await sim('cuantas horas dura en total?');
  assert.match(horas.reply, /En total son 8 horas: 4 sesiones de 2 horas/, horas.reason);
  // desde el arreglo de la duración por curso, «¿cuánto dura el curso?» también dice el total del horario
  assert.match((await sim('cuanto dura el curso?')).reply, /En total son 8 horas/);
});

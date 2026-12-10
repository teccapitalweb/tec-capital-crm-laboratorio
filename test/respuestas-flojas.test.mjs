// Respuestas flojas que salieron en la prueba de GlobalVet del 9 dic 2026 (docs/PLAN_RESPUESTAS_DE_VENTA.md), cada una
// con su frase y un caso vecino que no debe cambiar:
//  · «Está muy caro, ¿tienen descuento?» sin decir que estudia no recibe la tarifa de estudiante.
//  · «¿A qué hora son las clases? ¿Y si no puedo entrar a una?» contesta las dos cosas.
//  · «¿Aceptan tarjeta o sólo depósito? ¿Puedo pagar en 2 partes?» contesta las formas de pago y sólo lo de partes lo
//    ve una persona.
//  · Un mensaje que el asistente no logra contestar tras todos los intentos pasa a una persona (antes quedaba sin nadie).
// Frases y respuestas inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

test('respuestas flojas de la prueba de GlobalVet', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flojas-'));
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
  const day = 24 * 3600e3,
    edition = db.prepare("SELECT id FROM editions WHERE course_id='aves' AND status='published' LIMIT 1").get().id;
  db.prepare('UPDATE editions SET starts_at=?,ends_at=?,timezone=? WHERE id=?').run(
    Date.now() + 10 * day,
    Date.now() + 15 * day,
    'America/Mexico_City',
    edition,
  );
  const knowledge = (topic, question, answer) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, answer, Date.now(), Date.now());
  knowledge(
    'general',
    '¿Tienen descuento para estudiantes?',
    'Sí: con tu credencial vigente de estudiante te damos un precio especial.',
  );
  knowledge(
    'recording',
    '¿Qué pasa si no puedo entrar a una clase?',
    'Cada sesión queda grabada y la puedes ver después.',
  );
  knowledge('payment', '¿Aceptan tarjeta?', 'Aceptamos depósito, transferencia y OXXO.');
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- «está caro» sin decir que estudia: nada de la tarifa de estudiante
  const caro = await sim('Está muy caro, ¿no tienen descuento?');
  assert.doesNotMatch(caro.reply, /estudiante|credencial/i, caro.reply);
  const student = await sim('Soy estudiante, ¿tienen descuento?');
  assert.match(student.reply, /credencial/, 'quien dice que estudia sí recibe su respuesta');

  // ---- dos preguntas, una con una situación: se contestan las dos
  const both = await sim('¿A qué hora son las clases? ¿Y si no puedo entrar a una?');
  assert.match(both.reply, /grabada/, both.reply);
  assert.ok(
    both.sources.some(s => s.type === 'catalogue'),
    'el horario sale del catálogo: ' + both.reply,
  );
  const only = await sim('¿Qué pasa si no puedo entrar a una clase?');
  assert.ok(!only.sources.some(s => s.type === 'catalogue'), 'la situación sola sigue igual');

  // ---- tarjeta o depósito, y en partes: las formas de pago se contestan; lo de partes lo confirma el equipo por dentro
  const pay = await sim('¿Aceptan tarjeta o solo depósito? ¿Puedo pagar en 2 partes?');
  assert.ok(pay.task && !pay.handoff);
  assert.match(pay.reply, /depósito, transferencia y OXXO/, pay.reply);
  const parts = await sim('¿Puedo pagar en 2 partes?');
  assert.doesNotMatch(parts.reply, /OXXO/, 'sin preguntar las formas de pago no se agregan');

  // ---- un mensaje que el asistente no logra contestar: tras el último intento pasa a una persona
  const ana = (
    await call(origin, '/api/auth/register', {
      body: { username: 'ana-flojas', name: 'Ana Prueba', password: PASSWORD },
    })
  ).cookie;
  const conv = (
    await call(origin, '/api/conversations', { cookie: ana, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  // cualquier respuesta automática de esta conversación falla (como una caída a media respuesta)
  db.exec(
    `CREATE TRIGGER falla_respuesta BEFORE INSERT ON reply_log WHEN NEW.conversation_id='${conv.id}' BEGIN SELECT RAISE(ABORT,'falla de prueba'); END`,
  );
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: ana,
    body: { text: '¿Cuánto cuesta?', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () => db.prepare("SELECT 1 FROM jobs WHERE conversation_id=? AND attempts>=1 AND state='pending'").get(conv.id),
    'el primer intento falla',
    { logs: server.logs },
  );
  db.prepare("UPDATE jobs SET attempts=4,next_attempt_at=0 WHERE conversation_id=? AND state='pending'").run(conv.id);
  await until(
    () => db.prepare('SELECT 1 FROM conversations WHERE id=? AND bot_enabled=0').get(conv.id),
    'pasa a una persona',
    { logs: server.logs },
  );
  const c = db.prepare('SELECT status FROM conversations WHERE id=?').get(conv.id);
  assert.equal(c.status, 'waiting');
  assert.equal(db.prepare('SELECT state FROM jobs WHERE conversation_id=?').get(conv.id).state, 'cancelled');
  assert.ok(
    db
      .prepare("SELECT 1 FROM automation_events WHERE kind='legacy_job_abandoned' AND details LIKE ?")
      .get('%falla de prueba%'),
  );
  db.exec('DROP TRIGGER falla_respuesta');
});

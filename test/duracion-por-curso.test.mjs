// La duración de cada clase depende del curso (el dueño, 11 dic 2026: «mayormente 1 hora, a veces 2»). Con el horario de la
// apertura cargado, el asistente dice lo que marca ese horario y no pone encima una respuesta aprobada general como «cada
// sesión dura una hora»; sin horario, esa respuesta sigue saliendo como antes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('la duración de las clases sale del horario de cada curso', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-duracion-'));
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
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','duration','¿Cuánto dura cada clase?','[]','Cada sesión en vivo dura una hora.','approved',?,?)",
  ).run(randomUUID(), Date.now(), Date.now());
  const now = Date.now(),
    D = 86400000;
  db.prepare("UPDATE editions SET starts_at=?, ends_at=? WHERE id='edition-aves'").run(now + 2 * D, now + 5 * D);
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- sin horario: la respuesta aprobada, como siempre
  assert.match((await sim('cuanto dura el curso?')).reply, /dura una hora/, 'sin horario');

  // ---- con horario de 2 horas por sesión: lo dice el horario, sin «una hora»
  for (let i = 0; i < 4; i++)
    db.prepare(
      "INSERT INTO edition_sessions(id,edition_id,brand_id,number,title,starts_at,duration_min,status,created_at,updated_at) VALUES(?,'edition-aves','globalvet',?,?,?,120,'scheduled',?,?)",
    ).run(randomUUID(), i + 1, 'Sesión ' + (i + 1), now + (2 + i) * D, now, now);
  const curso = await sim('cuanto dura el curso?');
  assert.match(curso.reply, /En total son 8 horas: 4 sesiones de 2 horas/, curso.reason);
  assert.doesNotMatch(curso.reply, /una hora/, curso.reply);
  const clase = await sim('cuanto dura cada clase?');
  assert.match(clase.reply, /dura 2 horas/, clase.reason);
  assert.doesNotMatch(clase.reply, /una hora/, clase.reply);
});

// Descuento por grupo (11 dic 2026, docs/PLAN_RESPUESTAS_DE_VENTA.md, «Descuento por grupo»): con una respuesta aprobada
// de descuento para varias personas, «somos 3, ¿nos hacen descuento?» y «¿tienen descuento por grupo?» la reciben tal cual
// (antes: «déjame preparar la inscripción de todos» o el precio con «no hay promoción vigente»). Sin esa respuesta, todo
// sigue como antes. Frases y respuesta inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('descuento por grupo con respuesta aprobada', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-grupo-'));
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
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;
  const ASK = ['somos 3 personas, nos hacen descuento?', 'tienen descuento por grupo?'];

  // ---- sin respuesta aprobada: como antes (lo confirma una persona, o el precio sin promoción)
  const before = await sim(ASK[0]);
  assert.match(before.reply, /prepar|revisar/, before.reply);
  assert.doesNotMatch(before.reply, /10 %/, before.reply);

  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','payment',?,?,?,'approved',?,?)",
  ).run(
    randomUUID(),
    '¿Hay descuento si nos inscribimos varias personas?',
    JSON.stringify(['¿Tienen descuento por grupo?', 'Somos tres, ¿nos hacen descuento?']),
    'Sí: si se inscriben 3 o más personas juntas, cada una tiene 10 % de descuento. Dime cuántas personas son.',
    Date.now(),
    Date.now(),
  );
  // como en producción: una respuesta aprobada que ofrece un asesor no se pega por la palabra «personas»
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','general',?,'[]',?,'approved',?,?)",
  ).run(
    randomUUID(),
    '¿Puedo hablar con una persona?',
    'Claro. Si prefieres hablar con una persona del equipo, dímelo y te paso con un asesor.',
    Date.now(),
    Date.now(),
  );
  for (const text of ASK) {
    const r = await sim(text);
    assert.doesNotMatch(r.reply, /asesor/, text + ' → ' + r.reply);
    assert.match(r.reply, /3 o más personas juntas, cada una tiene 10 % de descuento/, text + ' → ' + r.reply);
    assert.ok(
      r.sources.some(s => s.type === 'knowledge'),
      text + ': la fuente es el conocimiento aprobado',
    );
  }

  // ---- vecinos que no cambian: inscribir a varios sin hablar de descuento sigue avisando al equipo; «¿hay descuento?»
  // sin grupo no recibe el de grupo
  const enroll = await sim('quiero inscribir a mi hermana también');
  assert.doesNotMatch(enroll.reply, /10 %/, enroll.reply);
  const plain = await sim('hay algun descuento?');
  assert.doesNotMatch(plain.reply, /10 %/, plain.reply);
});

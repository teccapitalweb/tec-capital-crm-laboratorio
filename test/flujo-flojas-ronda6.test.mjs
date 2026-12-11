// Respuestas flojas de la sexta ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la sexta ronda»), con casos vecinos que no cambian:
//  · «Nos inscribimos 3, ¿hay descuento?» da el descuento de grupo (antes armaba un pedido de una persona).
//  · «Me inscribí pero no me llegó nada» llega al equipo como posventa (antes no se entendía).
//  · «¿A qué hora es en Argentina?» dice la hora de su país aunque no diga «soy de».
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { countryOf } from '../server/replies.mjs';

test('la hora del país también cuando la pregunta no dice «soy de»', () => {
  assert.equal(countryOf('a que hora es en Argentina?')?.[0], 'Argentina');
  assert.equal(countryOf('que horario seria para Colombia?')?.[0], 'Colombia');
  assert.equal(countryOf('soy de Perú, a qué hora es?')?.[0], 'Perú');
  assert.equal(countryOf('hay cursos en Argentina?'), null);
  assert.equal(countryOf('a que hora empieza?'), null);
});

test('respuestas flojas de la sexta ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo6-'));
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
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','payment','¿Hay descuento si nos inscribimos varias personas?','[]','Sí: si se inscriben 3 o más personas juntas, cada una tiene 10 % de descuento.','approved',?,?)",
  ).run(randomUUID(), Date.now(), Date.now());
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- tres personas que preguntan por el descuento: el de grupo, sin pedido de una sola persona
  const tres = await sim('nos inscribimos 3, hay descuento?');
  assert.match(tres.reply, /10 %/, tres.reason);
  const somos = await sim('somos 3, hay descuento?');
  assert.match(somos.reply, /10 %/, 'el de siempre sigue igual');

  // ---- se inscribió y no le llegó nada: al equipo, sin «no la tengo a la mano»
  for (const text of ['me inscribi pero no me llego nada', 'me registre y no me ha llegado ningun correo']) {
    const r = await sim(text);
    assert.equal(r.intent, 'access', text + ' → ' + r.reason);
    assert.equal(r.task?.kind, 'access', text);
    assert.doesNotMatch(r.reply, /no la tengo a la mano/, r.reply);
  }
  const link = await sim('no me llego el link de pago');
  assert.notEqual(link.intent, 'access', 'el enlace de pago de un prospecto sigue igual');
});

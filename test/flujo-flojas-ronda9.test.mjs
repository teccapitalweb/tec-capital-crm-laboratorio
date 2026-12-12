// Respuestas flojas de la novena ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la novena ronda»), con casos vecinos que no cambian:
//  · «¿Me pasas el link para entrar a la clase?» sin compra usa lo aprobado de cuándo llega el enlace.
//  · «¿Cuándo es el siguiente? Este ya no alcanzo» dice corto cuál es la única fecha, sin la ficha completa.
//  · «¿Hay precio para egresados?» lo confirma una persona y, mientras, da el precio de siempre.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('respuestas flojas de la novena ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo9-'));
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
    'certificate',
    'Si veo las clases en grabación y no en vivo, ¿me dan el certificado?',
    'Sí. Si no puedes conectarte en vivo, ves la grabación y recibes tu certificado igual.',
  );
  knowledge(
    'general',
    '¿Cuándo me agregan al grupo o me mandan el enlace de la clase?',
    'Al confirmarse tu pago recibes tus accesos por este chat y ahí llega el enlace de cada sesión.',
  );
  const starts = Date.UTC(2027, 0, 18, 1, 0);
  db.prepare("UPDATE editions SET starts_at=?, timezone='America/Mexico_City' WHERE course_id='aves'").run(starts);
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- el enlace de la clase sin compra: cuándo llega, no lo del certificado
  const link = await sim('me pasas el link para entrar a la clase?');
  assert.match(link.reply, /Al confirmarse tu pago recibes tus accesos/, link.reason);
  const enlace = await sim('cual es el enlace de la clase?');
  assert.match(enlace.reply, /Al confirmarse tu pago/, '«enlace» sigue igual');

  // ---- la siguiente fecha: corto, sin la ficha completa
  const siguiente = await sim('cuando es el siguiente curso? este ya no alcanzo');
  assert.match(
    siguiente.reply,
    /única fecha programada de \*Plan sanitario para aves\* es la que inicia el/,
    siguiente.reason,
  );
  assert.match(siguiente.reply, /Avísame/, siguiente.reply);
  assert.doesNotMatch(siguiente.reply, /Docente|Modalidad/, siguiente.reply);
  const empieza = await sim('cuando empieza?');
  assert.match(empieza.reply, /Inicio/, '«¿cuándo empieza?» sigue con la ficha');

  // ---- egresados: lo confirma una persona y, mientras, el precio de siempre
  const egresados = await sim('hay precio para egresados?');
  assert.match(egresados.reply, /Déjame confirmar si aplica una tarifa especial/, egresados.reason);
  assert.match(egresados.reply, /Mientras tanto, el precio de .* es de \$/, egresados.reply);
  assert.equal(egresados.task?.kind, 'confirm', 'a una persona le llega el aviso para confirmar');
  const precio = await sim('cuanto cuesta?');
  assert.doesNotMatch(precio.reply, /Mientras tanto/, 'el precio suelto sigue igual');
});

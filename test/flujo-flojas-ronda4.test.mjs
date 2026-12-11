// Dos respuestas flojas de la cuarta ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Dos respuestas flojas de la cuarta ronda»), con un caso vecino que no cambia:
//  · «¿Lo puedo ver desde el celular?» y «¿necesito computadora o puedo desde el cel?» usan la respuesta aprobada del celular.
//  · «Está muy caro» ya no pide dos veces que escriba «Quiero inscribirme».
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { withoutEnrollInvite } from '../server/reply-copy.mjs';

test('quitar la invitación repetida: sólo la frase con «Quiero inscribirme»', () => {
  assert.equal(
    withoutEnrollInvite(
      'El pago es en una sola exhibición. Si te ayuda, escribe «Quiero inscribirme» y te mando los datos.',
    ),
    'El pago es en una sola exhibición.',
  );
  const only = 'Escribe «Quiero inscribirme» y te mando los datos.';
  assert.equal(withoutEnrollInvite(only), only);
});

test('dos respuestas flojas de la cuarta ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo4-'));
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
    'requirements',
    '¿Qué necesito para tomar el curso?',
    'No se requieren conocimientos previos; sólo internet y un dispositivo.',
  );
  // la del celular trae como variante «¿qué necesito para tomarlo?» y es más nueva: aun así, «¿qué necesito…?» sin aparato
  // se queda con la de requisitos (en producción la tomó al abrir el tema, 11 dic 2026)
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','modality','¿Puedo tomar el curso desde el celular?',?,'Sí. Te conectas con computadora, tableta o celular.','approved',?,?)",
  ).run(randomUUID(), JSON.stringify(['¿Qué necesito para tomar el curso?']), at, (at += 1000));
  knowledge(
    'payment',
    '¿Tienen meses sin intereses o puedo pagar en partes?',
    'Por ahora el pago es en una sola exhibición, sin pagos en partes. Si te ayuda, escribe «Quiero inscribirme» y te mando los datos.',
  );
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- desde el celular: la respuesta aprobada de modalidad, aunque se reconozca como requisito
  for (const text of ['lo puedo ver desde el celular?', 'necesito computadora o puedo desde el cel?']) {
    const r = await sim(text);
    assert.match(r.reply, /computadora, tableta o celular/, text + ' → ' + r.reason);
  }
  const need = await sim('que necesito para tomar el curso?');
  assert.match(need.reply, /conocimientos previos/, 'los requisitos siguen igual');

  // ---- «está muy caro»: una sola invitación a inscribirse
  const caro = await sim('uy esta muy caro');
  assert.match(caro.reply, /una sola exhibición/, caro.reason);
  assert.equal(caro.reply.match(/Quiero inscribirme/g).length, 1, caro.reply);
  const parts = await sim('se puede pagar en dos partes?');
  assert.match(parts.reply, /Quiero inscribirme/, 'sola, la respuesta aprobada conserva su invitación');
});

// Tres respuestas flojas de la tercera ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Tres respuestas flojas de la tercera ronda»), con un caso vecino que no cambia:
//  · «¿Puedo pagar la mitad ahora y la mitad después?» usa la única respuesta aprobada de pagos en partes.
//  · «¿El curso es en vivo o grabado?» dice las dos cosas con lo aprobado de modalidad y de grabación.
//  · La recomendación de un solo curso se dice en singular.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import * as copy from '../server/reply-copy.mjs';

test('la recomendación de un solo curso va en singular', () => {
  const ctx = { brand: { name: 'Marca' }, course: { title: 'Curso A' }, style: { emojis: true } };
  const one = copy.recommend(ctx, [{ title: 'Cirugía', start: 'lunes', price: '$1' }], { multi: true });
  assert.match(one, /te puede servir este curso de Marca/);
  assert.match(one, /Si te interesa, responde con su nombre/);
  assert.doesNotMatch(one, /estos cursos|del que te interesa/);
  const two = copy.recommend(
    ctx,
    [
      { title: 'Cirugía', start: 'lunes', price: '$1' },
      { title: 'Anestesia', start: 'martes', price: '$2' },
    ],
    { multi: true },
  );
  assert.match(two, /te pueden servir estos cursos de Marca/);
  assert.match(two, /del que te interesa/);
});

test('tres respuestas flojas de la tercera ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo3-'));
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
    '¿Tienen meses sin intereses o puedo pagar en partes?',
    'Por ahora el pago es en una sola exhibición, sin pagos en partes.',
  );
  knowledge('modality', '¿Puedo tomar el curso desde el celular?', 'Sí. Es en vivo por Google Meet, desde el celular.');
  knowledge('modality', '¿El curso es en línea o presencial?', 'Las sesiones son en vivo por Google Meet.');
  knowledge('recording', '¿Si no puedo asistir, queda grabado?', 'Sí. Cada sesión se graba y se comparte al terminar.');
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- pagar la mitad: la respuesta aprobada, sin pasar a una persona
  const half = await sim('puedo pagar la mitad ahora y la mitad despues?');
  assert.match(half.reply, /una sola exhibición/, half.reason);
  assert.equal(half.handoff, false);

  // ---- en vivo o grabado: las dos, sin el «Sí.» suelto
  const both = await sim('el curso es en vivo o grabado?');
  assert.equal(
    both.reply,
    'Las sesiones son en vivo por Google Meet.\n\nCada sesión se graba y se comparte al terminar.',
  );
  const rec = await sim('las clases quedan grabadas?');
  assert.doesNotMatch(rec.reply, /Google Meet/, 'sólo grabado sigue como antes');
});

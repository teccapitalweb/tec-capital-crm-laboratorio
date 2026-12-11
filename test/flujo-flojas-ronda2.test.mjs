// Tres respuestas flojas de la segunda ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Tres respuestas flojas de la segunda ronda»), con un caso vecino que no cambia:
//  · «¿El certificado tiene costo?» dice que va incluido en el precio, no sólo el precio del curso.
//  · «Soy auxiliar en una estética canina, ¿me sirve?» contesta con la ficha del curso que nombra su perfil.
//  · Una respuesta aprobada que termina en «y, si prefieres, te paso con un asesor» sale sin esa cola (la IA siempre vende).
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { withoutAdvisorOffer } from '../server/reply-copy.mjs';

test('quitar la oferta de asesor: sólo la cola, nunca la respuesta entera', () => {
  assert.equal(
    withoutAdvisorOffer(
      'Es normal tener dudas. Puedes conocernos en nuestra página y, si prefieres, te paso con un asesor.',
    ),
    'Es normal tener dudas. Puedes conocernos en nuestra página.',
  );
  const short = 'Claro. Si prefieres hablar con una persona, dímelo y te paso con un asesor.';
  assert.equal(withoutAdvisorOffer(short), short);
  assert.equal(withoutAdvisorOffer('No hay requisitos previos.'), 'No hay requisitos previos.');
});

test('tres respuestas flojas de la segunda ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo2-'));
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
  const knowledge = (topic, question, answer, course = null) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,course_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), course, topic, question, answer, at, (at += 1000));
  knowledge(
    'general',
    '¿Qué incluye el curso?',
    'Incluye clases en vivo, la grabación de cada sesión y certificado digital con QR y folio.',
  );
  knowledge(
    'requirements',
    '¿Puedo tomarlo si soy estudiante o no soy veterinario?',
    'Sí. Los cursos son para veterinarios, estudiantes y técnicos. Cuéntame a qué te dedicas.',
  );
  knowledge(
    'general',
    '¿Para quién es este curso y qué voy a aprender?',
    'Es para clínicos, auxiliares, rescatistas y personal de estéticas y pensiones. Nivel básico.',
    'aves',
  );
  knowledge(
    'general',
    'Me da miedo inscribirme, no sé si confiar',
    'Es normal tener dudas. Las clases son en vivo con un especialista y puedes conocernos en nuestra página y, si prefieres, te paso con un asesor para que resuelva tus dudas.',
  );
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- «¿El certificado tiene costo?»: va incluido en el precio
  const cert = await sim('el certificado tiene costo?');
  assert.match(cert.reply, /no tiene costo aparte: ya va incluido en el precio/, cert.reason);
  assert.match(cert.reply, /certificado digital con QR y folio/, cert.reply);
  const plain = await sim('cuanto cuesta el curso?');
  assert.doesNotMatch(plain.reply, /no tiene costo aparte/, 'el precio del curso no cambia');

  // ---- «Soy auxiliar en una estética canina, ¿me sirve?»: la ficha del curso, no «cuéntame a qué te dedicas»
  const aux = await sim('soy auxiliar en una estetica canina, me sirve?');
  assert.match(aux.reply, /personal de estéticas/, aux.reason);
  const other = await sim('soy contador, me sirve?');
  assert.doesNotMatch(other.reply, /personal de estéticas/, 'un perfil que la ficha no nombra no recibe la ficha');

  // ---- dudas de confianza: la respuesta aprobada, sin «te paso con un asesor», sin pedido y sin tratarlo como queja
  for (const text of [
    'me da miedo inscribirme, no se si confiar',
    'es seguro pagar? no es estafa?',
    'como se que no es fraude?',
  ]) {
    const r = await sim(text);
    assert.match(r.reply, /Es normal tener dudas/, text + ' → ' + r.reason);
    assert.doesNotMatch(r.reply, /asesor/, r.reply);
    assert.equal(r.intent, 'objection', text + ' no es inscribirse ni queja');
    assert.equal(r.task, null, text);
    assert.equal(r.handoff, false, text);
  }
  // quien pide su dinero sigue siendo una queja
  const money = await sim('quiero mi dinero de vuelta, esto es un fraude');
  assert.equal(money.intent, 'refund', money.reason);
  // inscribirse sin dudas sigue siendo inscribirse
  assert.equal((await sim('quiero inscribirme')).intent, 'enroll');
});

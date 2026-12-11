// Cuatro respuestas flojas de la prueba del flujo de GlobalVet del 11 dic 2026 (docs/PLAN_RESPUESTAS_DE_VENTA.md,
// «Cuatro respuestas flojas del 11 dic»), con su frase y un caso vecino que no debe cambiar:
//  · «¿Lo puedo tomar si no soy veterinaria?» toma la respuesta de quien no es veterinario, no la de otro país.
//  · «¿Y si somos 3 amigas?» dice el descuento por grupo aprobado sin pasar por la IA.
//  · «Trabajo en las tardes, si no alcanzo a entrar» contesta primero lo que le sirve y no repite la ficha.
//  · «¿Se puede pagar con tarjeta desde Perú?» contesta las formas de pago para fuera de México, sin OXXO.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

test('cuatro respuestas flojas del flujo de GlobalVet', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo-'));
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
  // el conocimiento de la marca de ejemplo se archiva: sólo cuentan las respuestas de esta prueba
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE brand_id='globalvet'").run();
  const knowledge = (topic, question, answer) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, answer, Date.now(), Date.now());
  knowledge(
    'requirements',
    '¿Puedo tomarlo si soy estudiante o no soy veterinario?',
    'Sí. Los cursos son para veterinarios, estudiantes y técnicos que trabajan con animales.',
  );
  knowledge(
    'general',
    'Soy de otro país, ¿puedo tomar el curso?',
    '¡Claro! Es en línea. Desde fuera de México el pago se hace por PayPal.',
  );
  knowledge('requirements', '¿Hay requisitos, tareas o examen?', 'No hay requisitos previos ni examen.');
  knowledge(
    'general',
    '¿Hay descuento para estudiantes?',
    'Sí, tenemos precio especial para estudiantes con tu credencial vigente.',
  );
  knowledge(
    'payment',
    '¿Hay descuento si nos inscribimos varias personas?',
    'Sí: si se inscriben 3 o más personas juntas, cada una tiene 10 % de descuento.',
  );
  knowledge(
    'general',
    'No tengo tiempo, salgo tarde del trabajo',
    'Te entiendo. Las sesiones son en la noche y quedan grabadas, así que la ves después con calma.',
  );
  knowledge(
    'payment',
    '¿Aceptan tarjeta, OXXO, transferencia o PayPal?',
    'Puedes pagar por depósito o transferencia bancaria, en efectivo en OXXO o por PayPal.',
  );
  knowledge('payment', '¿Cómo puedo pagar?', 'Puedes pagar por depósito o transferencia bancaria, o en OXXO.');
  const sim = async (text, history = []) =>
    (
      await call(origin, '/api/replies/test', {
        cookie: admin,
        body: { brandId: 'globalvet', text, courseId: 'aves', history },
      })
    ).result;
  const kq = r => r.sources.filter(x => x.type === 'knowledge').map(x => x.question);

  // ---- «no soy veterinaria»: la respuesta de quien no es veterinario, no la de otro país (antes empataban y ganaba la más nueva)
  const notVet = await sim('lo puedo tomar si no soy veterinaria?');
  assert.deepEqual(kq(notVet), ['¿Puedo tomarlo si soy estudiante o no soy veterinario?'], notVet.reason);
  const abroad = await sim('Soy de otro país, ¿puedo tomar el curso?');
  assert.deepEqual(kq(abroad), ['Soy de otro país, ¿puedo tomar el curso?'], 'la de otro país sigue igual');

  // ---- «¿y si somos 3 amigas?» sin la palabra «descuento»: el descuento por grupo aprobado, sin pasar por la IA
  const amigas = await sim('y si somos 3 amigas?');
  assert.match(amigas.reply, /10 % de descuento/, amigas.reason);
  assert.ok(!amigas.needsProvider, 'no consulta a la IA');
  const withWord = await sim('somos 3 amigas, nos hacen descuento?');
  assert.match(withWord.reply, /10 % de descuento/, 'con la palabra «descuento» sigue igual');
  const alone = await sim('¿y si no puedo pagar todo junto?');
  assert.doesNotMatch(alone.reply, /10 % de descuento/, 'sin varias personas no sale el descuento por grupo');

  // ---- «trabajo en las tardes, si no alcanzo a entrar»: primero lo de la grabación, sin la ficha de inscripción
  const tarde = await sim('es que trabajo en las tardes, si no alcanzo a entrar');
  assert.equal(tarde.intent, 'objection', tarde.reason);
  assert.match(tarde.reply, /^Te entiendo\. Las sesiones son en la noche y quedan grabadas/, tarde.reply);
  assert.equal(tarde.reply.match(/Te entiendo/g).length, 1, 'no repite «Te entiendo»');
  assert.doesNotMatch(tarde.reply, /Docente|Quiero inscribirme/, tarde.reply);
  const deadline = await sim('¿todavía alcanzo a entrar al curso?');
  assert.equal(deadline.intent, 'schedule', 'preguntar si todavía hay tiempo de entrar sigue siendo un plazo');

  // ---- pagar desde Perú: lo aprobado para fuera de México, sin OXXO
  const peru = await sim('se puede pagar con tarjeta desde peru?');
  assert.match(peru.reply, /fuera de México el pago se hace por PayPal/, peru.reason);
  assert.doesNotMatch(peru.reply, /OXXO/, peru.reply);
  const home = await sim('¿Cómo puedo pagar?');
  assert.match(home.reply, /OXXO/, 'en México la respuesta general sigue igual');

  // ---- «soy estudiante, ¿tienen descuento?»: la tarifa de estudiante, sin pegarle otra respuesta por «soy estudiante»
  const student = await sim('soy estudiante, tienen descuento?');
  assert.match(student.reply, /credencial/, student.reason);
  assert.doesNotMatch(student.reply, /veterinarios, estudiantes y técnicos/, student.reply);
  const both = await sim('soy estudiante, puedo tomarlo si no soy veterinaria?');
  assert.match(both.reply, /veterinarios, estudiantes y técnicos/, 'una pregunta de verdad sí se contesta');

  // ---- la hora en su país se dice una vez por conversación, no en cada respuesta
  const cookie = (
    await call(origin, '/api/auth/register', {
      body: { username: 'cliente-peru', name: 'Lucía Prueba', password: PASSWORD },
    })
  ).cookie;
  const conv = (await call(origin, '/api/conversations', { cookie, body: { courseId: 'aves', channel: 'whatsapp' } }))
    .conversation;
  const bot = () =>
    db
      .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq")
      .all(conv.id)
      .map(m => m.text);
  const say = async (text, count) => {
    await call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie,
      body: { text, clientRef: randomUUID() },
      expected: 201,
    });
    await until(() => bot().length >= count, 'responde el asistente', { logs: server.logs });
  };
  await say('Hola, soy de Perú, ¿a qué hora sería para mí?', 1);
  const before = bot().length;
  await say('se puede pagar con tarjeta desde peru?', before + 1);
  const peruLines = bot().filter(text => text.includes('(hora de Perú)'));
  assert.equal(peruLines.length, 1, bot().join('\n----\n'));
});

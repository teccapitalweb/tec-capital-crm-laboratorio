// Respuestas flojas de la prueba de GlobalVet del 10 dic 2026 (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Dos preguntas juntas y
// otras respuestas flojas»), cada una con su frase y un caso vecino que no debe cambiar:
//  · «el costo y si dan constancia»: el certificado general, no el de la grabación, y antes del cierre; sin «Sí.» suelto.
//  · «¿quién da el curso? ¿qué experiencia tiene?»: no se pega el nivel del curso por una variante.
//  · «¿qué temas ve? ¿es básico o avanzado?»: no pide «escribe temario» debajo del temario.
//  · «si no puedo entrar en vivo, ¿cómo le hago?»: la grabación, no la modalidad.
//  · «¿para cuándo hay otro? ¿en enero?»: otra fecha.
//  · «soy de Colombia, ¿a qué hora sería para mí?»: que sí puede y la hora en su país.
// («el 3» a una lista de 2 cursos está en test/whatsapp-multi.test.mjs.) Frases y respuestas inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('dos preguntas juntas y otras respuestas flojas de la prueba de GlobalVet', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-juntas-'));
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
  // 7 p.m. del centro de México (UTC-6) dentro de 10 días: en Colombia (UTC-5) son las 8 p.m.
  const start = new Date(Date.now() + 10 * day);
  start.setUTCHours(1, 0, 0, 0);
  db.prepare('UPDATE editions SET starts_at=?,ends_at=?,timezone=? WHERE id=?').run(
    start.getTime(),
    start.getTime() + 5 * day,
    'America/Mexico_City',
    edition,
  );
  let at = Date.now() - 1000 * 60;
  const knowledge = (topic, question, answer, variants = []) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,?,?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, JSON.stringify(variants), answer, ++at, at);
  // el mismo orden que en producción: la de la grabación es la más reciente del tema certificado
  knowledge(
    'certificate',
    '¿Entregan certificado?',
    'Sí. Al terminar el curso recibes un certificado digital con folio y código QR.',
  );
  knowledge(
    'requirements',
    '¿Es nivel básico o avanzado?',
    'Van de lo básico a lo intermedio. El temario te dice si es lo que buscas: escribe «temario».',
    ['¿Necesito experiencia?'],
  );
  knowledge('recording', '¿Si no puedo asistir, queda grabado?', 'Sí. Cada sesión se graba y la puedes ver después.');
  knowledge('modality', '¿El curso es en línea o presencial?', 'Las sesiones son en vivo por Google Meet.');
  knowledge('general', '¿Entregan material o las presentaciones?', 'Después de cada sesión se comparte el material.');
  knowledge(
    'certificate',
    'Si veo las clases en grabación y no en vivo, ¿me dan el certificado?',
    'Sí. Si no puedes conectarte en vivo, ves la grabación y recibes tu certificado igual.',
    ['¿Me dan la constancia si sólo veo la grabación?'],
  );
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;
  const paras = r => r.reply.split('\n\n');

  // ---- costo y constancia: el certificado general, antes del cierre, sin «Sí.» suelto ni la grabación
  const cost = await sim('hola buenas tardes, quisiera saber el costo y si dan constancia');
  assert.match(cost.reply, /certificado[^\n]*folio/, cost.reply);
  assert.doesNotMatch(cost.reply, /grabación/, cost.reply);
  assert.doesNotMatch(cost.reply, /^Sí\./m, cost.reply);
  assert.equal(cost.reply.match(/folio/g).length, 1, 'el certificado una sola vez: ' + cost.reply);
  const last = paras(cost).slice(-2).join('\n');
  assert.match(last, /Quiero inscribirme|Precio de ejemplo/, 'el cierre va al final: ' + cost.reply);
  const certOnly = await sim('¿dan constancia?');
  assert.match(certOnly.reply, /certificado/, 'la constancia sola sigue con su respuesta: ' + certOnly.reply);

  // ---- quién da el curso: no se pega el nivel por la variante «¿necesito experiencia?»
  const teacher = await sim('quien da el curso? que experiencia tiene?');
  assert.doesNotMatch(teacher.reply, /básico/, teacher.reply);

  // ---- temario y nivel: el nivel va, sin «escribe temario», y antes de la pregunta final
  const level = await sim('que temas ve el curso? es basico o avanzado?');
  assert.match(level.reply, /lo básico a lo intermedio/, level.reply);
  assert.doesNotMatch(level.reply, /escribe «temario»/, level.reply);
  assert.match(paras(level).at(-1), /^¿/, 'la pregunta final sigue al final: ' + level.reply);
  const material = await sim('¿qué incluye el curso? ¿dan material?');
  assert.match(material.reply, /se comparte el material/, 'el caso del 9 dic sigue igual: ' + material.reply);

  // ---- no puede entrar en vivo: la grabación
  const live = await sim('me interesa pero trabajo a esa hora, si no puedo entrar en vivo como le hago?');
  assert.equal(live.intent, 'recording', live.reason);
  assert.match(live.reply, /se graba/, live.reply);
  assert.equal((await sim('¿es en vivo?')).intent, 'modality', '«¿es en vivo?» sigue siendo modalidad');

  // ---- otra fecha
  const next = await sim('y para cuando hay otro? en enero?');
  assert.match(next.reply, /única fecha/, next.reply);
  assert.notEqual((await sim('¿cuándo es la próxima clase?')).reply.includes('única fecha'), true);

  // ---- desde otro país: sí puede y la hora en su país
  const abroad = await sim('soy de colombia, puedo tomarlo? como pago desde aca y a que hora seria para mi');
  assert.match(abroad.reply, /Sí puedes tomarlo desde Colombia/, abroad.reply);
  assert.match(abroad.reply, /8:00 p\.m\.\*? \(hora de Colombia\)/, abroad.reply);
  assert.doesNotMatch((await sim('¿el curso tiene chile?')).reply, /Colombia|Chile:/);
});

// «Ya no me está cuadrando lo que contesta» (GlobalVet, 9 dic 2026): las frases que se evaluaron con el dueño, cada una con lo
// que debe contestar y un caso vecino que no debe cambiar (docs/PLAN_RESPUESTAS_DE_VENTA.md, «El asistente contesta mejor»).
// Frases y respuestas inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { softenYesNo } from '../server/replies.mjs';
import * as copy from '../server/reply-copy.mjs';

test('una respuesta que apenas se parece no sale con un «Sí.» o «No.» de otra pregunta', () => {
  assert.equal(softenYesNo('Sí. Es 100 % en línea por Zoom.'), 'Es 100 % en línea por Zoom.');
  assert.equal(softenYesNo('No, por ahora sólo en línea.'), 'Por ahora sólo en línea.');
  assert.equal(softenYesNo('Sin costo extra.'), 'Sin costo extra.', 'una palabra que empieza con «si» no se toca');
  assert.equal(softenYesNo('Nosotros te avisamos.'), 'Nosotros te avisamos.');
});

test('el último día del curso es la última sesión, no el cierre de la apertura', () => {
  const day = 24 * 3600e3,
    start = Date.UTC(2026, 11, 14, 18);
  const ctx = {
    edition: { starts_at: start, ends_at: start + 5 * day, timezone: 'America/Mexico_City' },
    sessions: [{ starts_at: start }, { starts_at: start + 3 * day }, { starts_at: start + day }],
  };
  assert.equal(copy.lastDay(ctx), start + 3 * day);
  assert.equal(copy.lastDay({ edition: ctx.edition }), start + 5 * day, 'sin sesiones, el fin de la apertura');
});

test('el asistente contesta mejor las frases de la prueba de GlobalVet', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-contesta-'));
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
  db.prepare('UPDATE editions SET starts_at=?,ends_at=?,timezone=?,instructor=? WHERE id=?').run(
    Date.now() + 10 * day,
    Date.now() + 15 * day,
    'America/Mexico_City',
    'Dra. Prueba Uno',
    edition,
  );
  const knowledge = (topic, question, answer) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, answer, Date.now(), Date.now());
  knowledge('payment', '¿Cómo puedo pagar?', 'Puedes pagar por depósito o transferencia.');
  knowledge('general', '¿Dan material de apoyo?', 'Sí. Recibes las diapositivas de cada sesión en PDF.');
  knowledge('modality', '¿Las clases son en vivo?', 'Sí. Es 100 % en línea y en vivo por Zoom.');
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- qué pasa después de pagar, preguntado antes de pagar
  for (const text of [
    'Cuando pague, ¿me mandan los accesos?',
    'si me inscribo hoy cuando me llega la info para entrar?',
  ]) {
    const r = await sim(text);
    assert.equal(r.intent, 'after_pay', text + ' → ' + r.intent);
    assert.match(r.reply, /En cuanto se confirma tu pago/, r.reply);
    assert.doesNotMatch(r.reply, /depósito o transferencia/, 'no le contesta cómo pagar');
  }
  assert.equal(
    (await sim('cuando pague me llega la constancia?')).intent,
    'certificate',
    'la constancia es otra pregunta',
  );
  assert.equal((await sim('Ya pagué, ¿cómo entro?')).intent, 'payment', 'quien ya pagó sigue igual');

  // ---- pagar en partes «la otra semana» no es «pago después»
  const half = await sim('¿puedo pagar la mitad ahorita y la otra mitad la otra semana?');
  assert.doesNotMatch(half.reply, /sin prisa/i, half.reply);
  assert.ok(half.task && !half.handoff, 'pagar en partes lo confirma el equipo por dentro');
  assert.match((await sim('Te pago la otra semana')).reply, /prisa|listo|cuando/i, '«pago después» sigue igual');

  // ---- «no tengo dinero, ¿el próximo mes hay otro?» pregunta por otra fecha
  const next = await sim('me interesa pero ahorita no tengo dinero, para el proximo mes hay otro?');
  assert.notEqual(next.intent, 'objection', next.reply);
  assert.match(next.reply, /única fecha/, next.reply);
  assert.doesNotMatch(next.reply, /escribe «asesor»/, 'sin mandarlo a escribir «asesor»');
  assert.equal((await sim('Está muy caro')).intent, 'objection', '«está caro» sigue siendo objeción');

  // ---- «¿quién da el curso?»: el docente primero
  const who = await sim('quién da el curso? tiene experiencia?');
  assert.match(who.reply, /lo imparte \*?Dra\. Prueba Uno/, who.reply);
  assert.match((await sim('¿Qué días y horario son las clases?')).reply, /Dra\. Prueba Uno|Inicio|📅/, 'horario igual');

  // ---- «¿hasta cuándo tengo para pagar?» sin pedido: el plazo real
  const until = await sim('hasta cuándo tengo para pagar');
  assert.match(until.reply, /antes de que empiece/, until.reply);

  // ---- «¿cómo quedamos?»: en qué va la plática, sin la ficha otra vez
  const recap = await sim('disculpa entonces como quedamos');
  assert.equal(recap.intent, 'recap');
  assert.match(recap.reply, /Íbamos en/, recap.reply);

  // ---- dos preguntas: la del catálogo y una del conocimiento
  const both = await sim('¿Qué temas ve el curso? ¿dan material?');
  assert.match(both.reply, /diapositivas/, both.reply);

  // ---- una respuesta que apenas se parece no sale con «Sí.» suelto (sin IA)
  const install = await sim('¿por qué plataforma? ¿necesito instalar algo?');
  assert.doesNotMatch(install.reply, /^Sí\./, install.reply);
});

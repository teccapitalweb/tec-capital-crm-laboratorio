// Respuestas flojas de la quinta ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la quinta ronda»), con casos vecinos que no cambian:
//  · «Si falto a una clase, ¿pierdo el certificado?» usa lo aprobado sobre certificado y grabación, sin el «Sí.» suelto.
//  · «Ya me inscribí, ¿cuándo empieza?» da la fecha, sin formas de pago, descuento de grupo ni otra invitación.
//  · «Ya me inscribí» suelto pide el comprobante (antes le llegaba el descuento de grupo).
//  · «¿Cuántos alumnos son por grupo?» dice el tamaño del grupo del catálogo.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('respuestas flojas de la quinta ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo5-'));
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
    'recording',
    '¿Si no puedo asistir, queda grabado?',
    'Sí. Cada sesión se graba y la grabación se comparte con el grupo al terminar.',
  );
  knowledge(
    'payment',
    '¿Hay descuento si nos inscribimos varias personas?',
    'Sí: si se inscriben 3 o más personas juntas, cada una tiene 10 % de descuento.',
  );
  knowledge(
    'payment',
    '¿Aceptan tarjeta, OXXO, transferencia o PayPal?',
    'Puedes pagar por depósito o transferencia bancaria, o en efectivo en OXXO.',
  );
  db.prepare("UPDATE editions SET capacity=30 WHERE course_id='aves'").run();
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- faltar a una clase: recibe el certificado igual, sin un «Sí.» que se lea como «sí lo pierdes»
  const falto = await sim('si falto a una clase pierdo el certificado?');
  assert.match(falto.reply, /recibes tu certificado igual/, falto.reason);
  assert.doesNotMatch(falto.reply, /^Sí/, falto.reply);
  const grabado = await sim('si no puedo asistir queda grabado?');
  assert.match(grabado.reply, /^Sí\. Cada sesión se graba/, 'la pregunta por la grabación sigue igual');

  // ---- ya inscrito: la fecha, sin pago, descuento ni otra invitación
  const empieza = await sim('ya me inscribi, cuando empieza?');
  assert.match(empieza.reply, /Inicio/, empieza.reason);
  assert.match(empieza.reply, /comprobante/, empieza.reply);
  assert.doesNotMatch(empieza.reply, /OXXO|10 %|Quiero inscribirme/, empieza.reply);
  const suelto = await sim('ya me inscribi');
  assert.match(suelto.reply, /comprobante/, suelto.reason);
  assert.doesNotMatch(suelto.reply, /10 %/, suelto.reply);
  const grupo = await sim('hay descuento si nos inscribimos varias personas?');
  assert.match(grupo.reply, /10 %/, 'el descuento de grupo sigue igual');

  // ---- tamaño del grupo: el del catálogo
  const alumnos = await sim('cuantos alumnos son por grupo?');
  assert.match(alumnos.reply, /30 lugares/, alumnos.reason);
  const cupo = await sim('hay cupo todavia?');
  assert.match(cupo.reply, /30 lugares/, 'el cupo sigue igual');
});

// Respuestas flojas de la décima ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la décima ronda»), con casos vecinos que no cambian:
//  · «¿Las clases son de lunes a jueves?» da el horario (antes los días no contaban como pregunta de horario).
//  · «¿Necesito cámara o micrófono?» usa lo aprobado de qué se necesita.
//  · «Ya pagué, ¿a nombre de quién sale el certificado?» acusa el pago y además contesta lo del nombre.
//  · «¿Me lo recomiendas si apenas voy en tercer semestre?» contesta con la ficha del curso de la plática.
//  · «¿Puedo pagar en OXXO hoy y mañana te mando el ticket?» dice que sí con lo aprobado de formas de pago.
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('respuestas flojas de la décima ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo10-'));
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
  // Las de requisitos tal como están en GlobalVet: en producción «¿necesito cámara o micrófono?» tomaba «¿Hay requisitos,
  // tareas o examen?», que no habla del equipo (décima ronda, 11 dic 2026).
  knowledge(
    'requirements',
    '¿Hay requisitos, tareas o examen?',
    'No hay requisitos previos ni examen. Sólo necesitas conectarte a las sesiones, en vivo o en su grabación.',
  );
  knowledge(
    'requirements',
    '¿Es nivel básico o avanzado?',
    'Van de lo básico a lo intermedio: empiezan por los fundamentos y llegan a casos de la práctica diaria.',
  );
  knowledge(
    'requirements',
    '¿Puedo tomarlo si soy estudiante o no soy veterinario?',
    'Sí. Nuestros cursos están pensados para médicos veterinarios, estudiantes de veterinaria y técnicos o auxiliares.',
  );
  knowledge(
    'requirements',
    '¿Qué necesito para tomar el curso?',
    'No se requieren conocimientos previos: el curso parte de lo básico. Sólo necesitas conexión a internet y un dispositivo para conectarte a las sesiones en vivo.',
  );
  knowledge(
    'general',
    '¿Cómo escribo mi nombre para el certificado?',
    'Escríbelo completo, tal como quieres que aparezca en tu certificado.',
  );
  knowledge(
    'payment',
    '¿Aceptan tarjeta, OXXO, transferencia o PayPal?',
    'Puedes pagar por transferencia, en efectivo en OXXO o por PayPal. Cuando pagues, manda por aquí tu comprobante.',
  );
  knowledge(
    'general',
    '¿Para quién es este curso y qué voy a aprender?',
    'Es para productores y estudiantes. Nivel básico: no necesitas experiencia previa.',
    'aves',
  );
  const starts = Date.UTC(2027, 0, 19, 1, 0);
  db.prepare("UPDATE editions SET starts_at=?, timezone='America/Mexico_City' WHERE course_id='aves'").run(starts);
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- días de la semana: el horario
  const dias = await sim('las clases son de lunes a jueves?');
  assert.equal(dias.intent, 'schedule', dias.reason);
  assert.match(dias.reply, /Inicio/, dias.reply);
  const sabados = await sim('hay clases los sabados?');
  assert.equal(sabados.intent, 'schedule', sabados.reason);
  const regreso = await sim('regreso el lunes');
  assert.notEqual(regreso.intent, 'schedule', 'decir un día no pregunta el horario');

  // ---- cámara o micrófono: lo aprobado de qué se necesita
  const camara = await sim('necesito camara o microfono para las clases?');
  assert.match(camara.reply, /conexión a internet y un dispositivo/, camara.reason);
  assert.match(camara.reason, /¿Qué necesito para tomar el curso\?/, 'no la de requisitos, tareas o examen');
  for (const frase of ['¿ocupo computadora para las clases?', '¿tengo que prender la cámara?']) {
    const r = await sim(frase);
    assert.match(r.reason + r.reply, /internet y un dispositivo/, frase + ': ' + r.reason);
  }
  const requisitos = await sim('hay requisitos?');
  assert.match(
    requisitos.reply,
    /No hay requisitos previos ni examen/,
    '«¿hay requisitos?» sigue igual: ' + requisitos.reason,
  );

  // ---- ya pagó y pregunta el nombre del certificado: las dos cosas
  const pago = await sim('ya pague, a nombre de quien sale el certificado?');
  assert.match(pago.reply, /Lo estoy validando/, pago.reason);
  assert.match(pago.reply, /tal como quieres que aparezca en tu certificado/, pago.reply);
  const pagoSolo = await sim('ya pague');
  assert.doesNotMatch(pagoSolo.reply, /certificado/, '«ya pagué» suelto sigue igual');

  // ---- «¿me lo recomiendas?»: la ficha del curso de la plática
  const recomienda = await sim('me lo recomiendas si apenas voy en tercer semestre?');
  assert.match(recomienda.reply, /no necesitas experiencia previa/, recomienda.reason);
  const cual = await sim('cual me recomiendas?');
  assert.match(cual.reply, /Qué tema te interesa/, '«¿cuál me recomiendas?» sigue preguntando el tema');

  // ---- pagar en OXXO y mandar el ticket después: sí, con las formas de pago
  const oxxo = await sim('puedo pagar en oxxo hoy y mañana te mando el ticket?');
  assert.match(oxxo.reply, /^¡Claro! Puedes pagar por transferencia, en efectivo en OXXO/, oxxo.reason);
  const viernes = await sim('te pago el viernes');
  assert.match(viernes.reply, /sin prisa/, '«te pago el viernes» sigue igual');
});

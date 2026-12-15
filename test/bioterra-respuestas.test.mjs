// Respuestas que salieron mal en la prueba del asistente de Bioterra del 15 dic 2026 (docs/PLAN_RESPUESTAS_DE_VENTA.md,
// «Respuestas de la prueba de Bioterra»). Cada una lleva su frase y un caso vecino que no debe cambiar:
//  · «¿Tienen curso de ajolotes?» con ese curso sin grupo abierto: se dice que existe y que no tiene fecha (antes contestaba
//    «no vendemos organismos» con una respuesta aprobada que se parecía).
//  · Un temario de relleno («Por completar por el equipo…») no se le manda al cliente; al equipo le llega el aviso.
//  · «¿Qué diferencia hay con el de nutrición?»: los dos cursos lado a lado, sin cambiar de curso.
//  · «Si empezó el lunes y me inscribo el martes, ¿aún puedo?»: la respuesta aprobada, sin armar un pedido.
//  · «¿Y cuánto me quedaría?» tras la tarifa de estudiante: sigue siendo la tarifa (antes, las horas de la constancia).
//  · «¿Qué formas de pago aceptan?» con una respuesta de pagos en partes más nueva que también nombra OXXO: contesta la de
//    formas de pago, y «¿la mitad ahora y la mitad después?» la de partes.
// Frases y respuestas inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';
import { placeholderSyllabus, realSyllabus } from '../server/lib/syllabus-filler.mjs';

test('temario de relleno: se reconoce sin confundir un temario real', () => {
  assert.ok(
    placeholderSyllabus('Por completar por el equipo: copiar aquí el temario que aparece en el flyer del curso.'),
  );
  assert.ok(placeholderSyllabus('Temario de ejemplo para la prueba (pendiente el real)\nBiología de tortugas'));
  assert.ok(placeholderSyllabus(''));
  assert.ok(!placeholderSyllabus('Prevención de enfermedades\nBioseguridad en la granja'));
  assert.equal(realSyllabus('Por completar por el equipo'), '');
  assert.equal(realSyllabus('Bioseguridad'), 'Bioseguridad');
});

test('respuestas de la prueba de Bioterra', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-bioterra-'));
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
  const day = 24 * 3600e3;
  for (const course of ['aves', 'nutricion']) {
    const id = db.prepare("SELECT id FROM editions WHERE course_id=? AND status='published' LIMIT 1").get(course)?.id;
    assert.ok(id, 'el curso ' + course + ' tiene apertura publicada');
    db.prepare('UPDATE editions SET starts_at=?,ends_at=?,timezone=? WHERE id=?').run(
      Date.now() + 10 * day,
      Date.now() + 15 * day,
      'America/Mexico_City',
      id,
    );
  }
  // un curso activo SIN apertura (como el de ajolotes de Bioterra)
  db.prepare(
    "INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,active,updated_at) VALUES('ajolote','globalvet','Manejo y cría del ajolote mexicano en cautiverio',0,'','Por completar por el equipo: copiar aquí el temario que aparece en el flyer del curso.','',1,?)",
  ).run(Date.now());
  const knowledge = (topic, question, answer, variants = []) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,?,?,'approved',?,?)",
      )
      .run(randomUUID(), topic, question, JSON.stringify(variants), answer, Date.now(), Date.now());
  knowledge(
    'general',
    '¿Venden productos, organismos o equipo?',
    'No vendemos productos, organismos ni equipo: nos dedicamos únicamente a la capacitación.',
    ['¿Venden ajolotes?', '¿Venden peces?'],
  );
  knowledge(
    'general',
    '¿Puedo inscribirme si el curso ya empezó?',
    'Si el curso empezó hace un día, todavía te integramos: ves la grabación de la primera clase.',
  );
  knowledge(
    'payment',
    '¿Hay descuento para estudiantes?',
    'Sí, hay un descuento para estudiantes activos. Manda tu credencial vigente y una persona te confirma cuánto queda.',
  );
  knowledge(
    'certificate',
    '¿Por cuántas horas sale la constancia? ¿Puede ser por más horas?',
    'La constancia se emite por las horas que dura el curso.',
  );
  knowledge(
    'payment',
    '¿Qué formas de pago aceptan?',
    'Puedes pagar por transferencia bancaria, depósito en OXXO o PayPal. Escribe tu nombre completo en el concepto.',
  );
  // aprobada después: queda primero en la lista
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet','payment',?,'[]',?,'approved',?,?)",
  ).run(
    randomUUID(),
    '¿Puedo pagar en dos partes?',
    'No se puede pagar en partes ni a meses: el curso se paga en un solo pago, por transferencia, depósito en OXXO o PayPal.',
    Date.now() + 1000,
    Date.now() + 1000,
  );
  const sim = async (text, courseId = 'aves') =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId } })).result;

  // ---- curso sin grupo abierto: existe, sin fecha, con los que sí la tienen
  const ajolote = await sim('¿tienen curso de ajolotes?');
  assert.match(
    ajolote.reply,
    /Sí tenemos el curso \*Manejo y cría del ajolote mexicano en cautiverio\*/,
    ajolote.reply,
  );
  assert.match(ajolote.reply, /no tiene un grupo abierto con fecha/, ajolote.reply);
  assert.match(ajolote.reply, /Plan sanitario para aves/, ajolote.reply);
  assert.doesNotMatch(ajolote.reply, /No vendemos/, ajolote.reply);
  const venden = await sim('¿venden ajolotes?');
  assert.match(venden.reply, /No vendemos/, 'preguntar si venden el animal sigue contestando la respuesta aprobada');
  const cirugia = await sim('¿tienen algo de cirugía?');
  assert.match(cirugia.reply, /No encontré un curso con ese tema/, 'un tema que nadie tiene sigue igual');

  // ---- temario de relleno: no se manda y al equipo le llega el aviso
  db.prepare('UPDATE courses SET syllabus=? WHERE id=?').run(
    'Por completar por el equipo: copiar aquí el temario que aparece en el flyer del curso.',
    'aves',
  );
  const filler = await sim('¿qué temas ven en el curso?');
  assert.doesNotMatch(filler.reply, /Por completar|copiar aquí/, filler.reply);
  assert.match(filler.reply, /te lo comparto por aquí en cuanto lo tenga listo/, filler.reply);
  assert.equal(filler.task?.kind, 'confirm');
  db.prepare('UPDATE courses SET syllabus=? WHERE id=?').run(
    'Prevención de enfermedades\nBioseguridad en la granja',
    'aves',
  );
  const real = await sim('¿qué temas ven en el curso?');
  assert.match(real.reply, /Bioseguridad en la granja/, 'un temario real se manda como siempre');
  assert.ok(!real.task, 'sin aviso al equipo');

  // ---- comparar con otro curso: los dos lado a lado, sin cambiar de curso
  const compare = await sim('¿qué diferencia hay con el de nutrición?');
  assert.match(compare.reply, /lado a lado/, compare.reply);
  assert.match(compare.reply, /Plan sanitario para aves/, compare.reply);
  assert.match(compare.reply, /Nutrición en perros y gatos/, compare.reply);
  assert.match(compare.reply, /Bioseguridad en la granja/, 'con el temario real del curso');
  assert.ok(!compare.order && !compare.handoff);
  const otro = await sim('¿tienen algo de nutrición?');
  assert.doesNotMatch(otro.reply, /lado a lado/, 'buscar un tema sigue recomendando');

  // ---- formas de pago y pagos en partes: cada pregunta su respuesta
  for (const text of ['¿qué formas de pago aceptan?', '¿cómo pago?']) {
    const methods = await sim(text);
    assert.match(methods.reply, /nombre completo en el concepto/, text + ' → ' + methods.reply);
  }
  const half = await sim('¿puedo pagar la mitad ahora y la mitad después?');
  assert.match(half.reply, /No se puede pagar en partes/, half.reply);

  // ---- con el curso empezado: la respuesta aprobada, sin pedido
  const late = await sim('si empezó el lunes y me inscribo el martes ¿aún puedo?');
  assert.match(late.reply, /todavía te integramos/, late.reply);
  assert.ok(!late.order, 'no arma un pedido');
  const enroll = await sim('quiero inscribirme');
  assert.equal(enroll.intent, 'enroll', 'inscribirse sigue igual');

  // ---- «¿y cuánto me quedaría?» después de la tarifa de estudiante, en una conversación de verdad
  db.prepare("UPDATE reply_settings SET mode='autonomous' WHERE brand_id='globalvet'").run();
  const cookie = (
    await call(origin, '/api/auth/register', {
      body: { username: 'cliente-bioterra', name: 'Luz Prueba', password: PASSWORD },
    })
  ).cookie;
  const conv = (await call(origin, '/api/conversations', { cookie, body: { courseId: 'aves', channel: 'whatsapp' } }))
    .conversation;
  const say = async text => {
    const before = db
      .prepare("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind='automation'")
      .get(conv.id).n;
    await call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie,
      body: { text, clientRef: randomUUID() },
      expected: 201,
    });
    await until(
      () =>
        db.prepare("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind='automation'").get(conv.id)
          .n > before,
      'responde el asistente',
      { logs: server.logs },
    );
    return db
      .prepare(
        "SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq DESC LIMIT 1",
      )
      .get(conv.id).text;
  };
  const student = await say('soy estudiante, ¿hay descuento?');
  assert.match(student, /credencial vigente/, student);
  const amount = await say('¿y cuánto me quedaría?');
  assert.match(amount, /credencial vigente/, amount);
  assert.match(amount, /Sin descuento, el precio de/, amount);
  assert.doesNotMatch(amount, /constancia/, amount);
  // sin la tarifa justo antes, la misma frase no se lee como descuento
  const alone = await sim('¿y cuánto me quedaría?');
  assert.doesNotMatch(alone.reply, /Sin descuento/, alone.reply);
});

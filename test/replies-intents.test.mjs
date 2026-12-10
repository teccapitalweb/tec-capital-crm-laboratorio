import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Banco de frases realistas (docs/PLAN_MOTOR_PRECISO.md). Una regla demasiado amplia contesta MAL y gratis; estas frases fijan la ruta correcta.
// ruta: cat = catálogo por reglas · kb = conocimiento aprobado · per = pasa a una persona · ia = llega a la IA · gen = respuesta genérica (nada parecido en el conocimiento)
const BANK = [
  // lo de siempre sigue igual
  ['Hola, me interesa el curso', 'greeting', 'cat'],
  ['¿Cuánto cuesta?', 'price', 'cat'],
  ['cuanto sale el curso', 'price', 'cat'],
  ['en cuanto me queda', 'price', 'cat'],
  ['¿Cuándo empieza?', 'schedule', 'cat'],
  ['que dia inicia', 'schedule', 'cat'],
  ['¿Qué temas incluye?', 'syllabus', 'cat'],
  ['Quiero inscribirme', 'enroll', 'cat'],
  ['Quiero hablar con un asesor', 'human', 'per'],
  ['Quiero un reembolso', 'refund', 'per'],
  ['Ya pagué, les mando el comprobante', 'payment', 'per'],
  ['¿Entregan certificado?', 'certificate', 'kb'],
  ['¿Se graba la clase?', 'recording', 'kb'],
  ['¿Cuánto dura el curso?', 'duration', 'kb'],
  ['¿Aceptan tarjeta?', 'payment', 'kb'],
  ['Gracias, lo voy a pensar y les aviso.', 'later', 'cat'],
  ['Ok, gracias. Lo platico en casa y les escribo.', 'later', 'cat'],
  ['ok perfecto', 'thanks', 'cat'],
  // precisión nueva: antes caían en la ficha equivocada
  ['¿Qué voy a saber hacer cuando termine?', 'unknown', null], // «cuando» no es una pregunta de fechas
  // la posventa («access») sólo existe con una inscripción o un pago en la conversación (PLAN_RESPUESTAS_DE_VENTA); el simulador no los tiene
  ['cuando me mandan el link de la clase', 'unknown', null],
  ['el curso vale la pena?', 'unknown', null], // «vale» no es precio ni agradecimiento
  ['cuanto tiempo tengo para pagar', 'payment', 'kb'], // no es la duración del curso
  ['¿Quién da el curso?', 'schedule', 'cat'], // docente: ficha de la edición, no «¿para quién es el curso?»
  ['a que hora son las clases', 'schedule', 'cat'],
  ['tienen alguna promo', 'price', 'cat'],
  ['¿cuánto hay que pagar?', 'price', 'cat'],
  ['como me apunto', 'enroll', 'cat'],
  ['ya quiero entrar al curso', 'enroll', 'cat'],
  ['me pueden llamar', 'human', 'per'],
  ['donde me conecto', 'modality', 'kb'],
  ['¿dan apuntes de las clases?', 'unknown', null], // «apuntes» no es «apuntarme»: no debe crear un pedido
  ['quiero saber si aplica para alguien que apenas va empezando', 'unknown', null], // «alguien» suelto no pide un asesor
  ['¿es para una persona sin experiencia?', 'unknown', null],
  ['quiero hablar con una persona', 'human', 'per'],
  ['¿alguien me puede ayudar?', 'human', 'per'],
  ['necesito que alguien me atienda', 'human', 'per'],
  // frases tal como las escriben los clientes reales de GlobalVet (exportación de chats, 1 dic 2026): antes caían en «unknown»
  ['¿cuáles son los requisitos?', 'requirements', 'kb'], // el plural no entraba por un «\b» tras «requisito»
  ['lo puedo tomar sin ser veterinaria', 'requirements', 'kb'],
  ['tiene alguna lista de sus cursos para poder elegir alguno', 'courses', 'cat'],
];

test('reglas de intención: cada frase del banco va a la ruta correcta y las respuestas de la IA se distinguen en el chat', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-intents-')),
    code = randomUUID(),
    password = 'Password-intents-2026!';
  let logs = '',
    db = null;
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dir,
      ADMIN_INVITE_CODE: code,
      APP_ORIGIN: '',
      NODE_ENV: 'test',
      AI_PROVIDER: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(logs)), 10000);
    server.stderr.on('data', b => (logs += b));
    server.stdout.on('data', b => {
      const m = String(b).match(/http:\/\/127.0.0.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    server.once('exit', () => {
      clearTimeout(timer);
      reject(Error(logs));
    });
  });
  t.after(async () => {
    try {
      db?.close();
    } catch {}
    if (server.exitCode === null)
      await new Promise(r => {
        server.once('exit', r);
        server.kill();
      });
    await rm(dir, { recursive: true, force: true });
  });
  async function call(path, cookie = '', body, method = body === undefined ? 'GET' : 'POST', expected = 200) {
    const r = await fetch(origin + path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, expected, path + ': ' + JSON.stringify(result));
    return { ...result, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const admin = await call('/api/auth/register', '', {
    username: 'admin',
    name: 'Administración',
    password,
    inviteCode: code,
  });
  const csv = await readFile('docs/ejemplos/conocimiento-globalvet-prueba.csv', 'utf8');
  const pre = await call('/api/knowledge-import/preview', admin.cookie, { csv });
  await call('/api/knowledge-import/apply', admin.cookie, { csv, fileHash: pre.fileHash });
  db = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  db.prepare("UPDATE knowledge_entries SET status='approved' WHERE brand_id='globalvet'").run();
  const rs = (await call('/api/replies/settings', admin.cookie)).settings.find(x => x.brand_id === 'globalvet');
  await call(
    '/api/replies/brands/globalvet',
    admin.cookie,
    { mode: 'autonomous', providerEnabled: true, expectedRevision: rs.revision },
    'PATCH',
  );
  const sim = async text => (await call('/api/replies/test', admin.cookie, { brandId: 'globalvet', text })).result;
  const route = r => {
    const types = [...new Set(r.sources.map(s => s.type))];
    // «per»: algo que hace una persona, sea porque la pidió (pase) o por un aviso por dentro (docs/PLAN_IA_SIEMPRE_VENDE.md)
    return (r.handoff || r.task) && ['human', 'refund', 'payment', 'access'].includes(r.intent)
      ? 'per'
      : r.provider.used
        ? 'ia'
        : types.includes('knowledge')
          ? 'kb'
          : types.includes('catalogue') || ['thanks', 'opt_out', 'later'].includes(r.intent)
            ? 'cat'
            : 'gen';
  };
  const wrong = [];
  for (const [text, intent, want] of BANK) {
    const r = await sim(text),
      got = route(r);
    if (r.intent !== intent) wrong.push(text + ' → intención «' + r.intent + '», esperaba «' + intent + '»');
    else if (want && got !== want)
      wrong.push(text + ' → ruta «' + got + '», esperaba «' + want + '» (' + r.reason.slice(0, 60) + ')');
    else if (!want && !['ia', 'gen', 'kb'].includes(got))
      wrong.push(
        text + ' → ruta «' + got + '»: una pregunta sin intención clara no debe contestarse con la ficha del catálogo',
      );
  }
  assert.deepEqual(wrong, []);
  const question = '¿Hay descuento para estudiantes?';
  const policyText = 'Sí, con credencial vigente. El equipo te confirma la tarifa de estudiante.';
  const seedPolicy = db.prepare(
    'INSERT INTO knowledge_entries(id,brand_id,topic,question,answer,status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,1)',
  );
  seedPolicy.run('tarifa-estudiante', 'globalvet', 'general', question, policyText, 'draft');
  assert.ok((await sim(question)).task, 'un borrador no autoriza la tarifa: lo confirma el equipo por dentro');
  const partial = await sim('¿Cuál es el costo para estudiantes y cuándo inicia?');
  assert.ok(partial.task && !partial.handoff);
  assert.ok(partial.sources.some(s => s.type === 'catalogue'));
  assert.match(partial.reply, /Déjame confirmar si aplica una tarifa especial/);
  assert.doesNotMatch(partial.reply, /apartar tu lugar/);
  assert.deepEqual(partial.context.skillDecision, {
    skill: 'tarifa_por_perfil',
    version: 3,
    outcome: 'derivar',
    reason: 'falta_politica',
  });
  const placeholder = (
    await call(
      '/api/replies/knowledge',
      admin.cookie,
      {
        brandId: 'globalvet',
        question: '¿Qué incluye esta modalidad especial?',
        answer: 'Por completar por el equipo: confirmar con coordinación.',
      },
      'POST',
      201,
    )
  ).entry;
  await call(
    '/api/replies/knowledge/' + placeholder.id + '/approve',
    admin.cookie,
    { expectedRevision: placeholder.revision },
    'POST',
    400,
  );
  db.prepare("UPDATE knowledge_entries SET status='approved' WHERE id='tarifa-estudiante'").run();
  for (const phrase of [
    question,
    '¿Cuál es el costo del curso para estudiantes?',
    'desceunto estudiantil?',
    '¿Con credencial escolar me sale más barato?',
  ]) {
    const result = await sim(phrase);
    assert.equal(result.reply, policyText, phrase);
    assert.ok(result.sources.some(s => s.type === 'knowledge' && s.id === 'tarifa-estudiante'));
  }
  const mixedDiscount = await sim('¿Cuál es el costo para estudiantes y cuándo inicia?');
  assert.ok(mixedDiscount.reply.includes(policyText));
  assert.ok(mixedDiscount.sources.some(s => s.type === 'catalogue'));
  const classQuestion = await sim('¿Cuánto dura cada clase?');
  assert.equal(classQuestion.context.skillDecision.skill, 'duracion_por_clase');
  assert.equal(Boolean(classQuestion.task), classQuestion.context.skillDecision.outcome === 'derivar');
  assert.ok((await sim('¿Hay descuento de ex alumno?')).task);
  assert.ok(!(await sim('¿Sirve para estudiantes?')).reply.includes(policyText));
  assert.ok(!(await sim('No soy estudiante, ¿cuánto cuesta el curso?')).reply.includes(policyText));
  seedPolicy.run('otra-politica', 'globalvet', 'general', question, 'No aplica descuento.', 'approved');
  assert.ok((await sim(question)).task, 'dos políticas distintas requieren revisión del equipo');
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE id='otra-politica'").run();
  // dos respuestas que antes eran falsas, vistas completas
  const pay = await sim('cuanto tiempo tengo para pagar');
  assert.doesNotMatch(pay.reason, /Cuánto dura/, 'no se contesta con la duración del curso');
  const who = await sim('¿Quién da el curso?');
  assert.doesNotMatch(who.reason, /Para quién es el curso/);
  const notes = await sim('¿dan apuntes de las clases?');
  assert.equal(notes.stage, null, '«apuntes» no avanza a inscripción');
  // quien avisa que YA pagó no recibe las formas de pago: se le agradece y al equipo le llega la tarea de validarlo por dentro
  // (nunca se confirma un pago desde el asistente); quien pregunta cómo pagar sí las recibe
  const paid = await sim('ya pague ahora que hago');
  assert.equal(paid.intent, 'payment');
  assert.equal(paid.task?.kind, 'pay');
  assert.equal(paid.handoff, false);
  assert.match(paid.reply, /Lo estoy validando y en cuanto se confirme tu pago/);
  assert.doesNotMatch(paid.reply, /Puedes pagar con|formas de pago/i);
  const deposit = await sim('Ya aboné la mitad');
  assert.equal(deposit.task?.kind, 'pay');
  assert.match(deposit.reply, /abono.*saldo pendiente/);
  assert.doesNotMatch((await sim('todavía no aboné')).reply, /Gracias por avisar del abono/);
  const how = await sim('disculpa y cuantos metodos de pago tienen');
  assert.equal(how.intent, 'payment');
  assert.equal(how.handoff, false);
  assert.equal(route(how), 'kb');
  assert.doesNotMatch(how.reply, /revisará tu pago/);

  // varias preguntas en un mismo mensaje: se contestan todas (antes sólo la primera)
  // (antes la frase decía «certificado oficial» y se contestaba con la respuesta aprobada «Sí…»: ver más abajo)
  const two = await sim('Que temas incluye, y tiene certificado?');
  assert.equal(two.intent, 'syllabus');
  assert.match(two.reply, /Esto es lo que verás en /);
  assert.match(two.reply, /• |1️⃣ /); // viñetas, o numerado en tono vendedor
  assert.match(two.reply, /certificad|constancia/i, 'también responde lo del certificado');
  assert.deepEqual([...new Set(two.sources.map(s => s.type))].sort(), ['catalogue', 'knowledge']);
  assert.match(two.reason, /Varias preguntas en un mensaje \(syllabus, certificate\)/);
  assert.equal((two.reply.match(/Quiero inscribirme/g) || []).length, 1, 'un solo cierre para todo el mensaje');
  assert.doesNotMatch(two.reply, /¿Te cuento el precio o las fechas\?/);
  // «certificado oficial» dentro de varias preguntas: nunca «Sí» a una validez oficial que no consta (PLAN_RESPUESTAS_DE_VENTA)
  const official = await sim('Que temas incluye, y tiene certificado oficial?');
  assert.match(official.reply, /Esto es lo que verás en /);
  assert.match(official.reply, /no te puedo confirmar nada por aquí/);
  assert.doesNotMatch(official.reply, /(^|\n)Sí\./);
  const pd = await sim('¿Cuánto cuesta y cuándo empieza?');
  assert.equal(pd.intent, 'price');
  assert.match(pd.reply, /El precio de .+ es de \$/);
  assert.match(pd.reply, /(• |📅 )Inicio: /);
  assert.match(pd.reply, /precio de ejemplo/i);
  assert.equal(pd.stage, 'interesado');
  const three = await sim('¿Se graba la clase? ¿Y entregan certificado? ¿Cuánto dura?');
  assert.equal(
    three.sources.filter(s => s.type === 'knowledge').length,
    3,
    'tres temas del conocimiento en una respuesta',
  );
  // una sola pregunta sigue contestándose como una sola, aunque use palabras de dos temas
  const one = await sim('¿cuánto hay que pagar?');
  assert.doesNotMatch(one.reason, /Varias preguntas/);
  assert.equal(route(one), 'cat');
  const cert = await sim('Tiene certificado o algo');
  assert.equal(cert.intent, 'certificate');
  assert.doesNotMatch(cert.reason, /Varias preguntas/);
  assert.equal(route(cert), 'kb');
  // y lo que debe ir con una persona no se mezcla: pedir asesor o avisar de un pago gana
  const person = await sim('¿Cuánto cuesta? y quiero hablar con un asesor');
  assert.equal(person.intent, 'human');
  assert.equal(person.handoff, true);
  assert.doesNotMatch(person.reason, /Varias preguntas/);
  const paid2 = await sim('ya pagué, y cuándo empieza?');
  assert.equal(paid2.task?.kind, 'pay');
  assert.match(paid2.reply, /Lo estoy validando/);
  assert.doesNotMatch(paid2.reason, /Varias preguntas/);

  // en el chat: lo que redactó la IA se marca aparte de lo que salió por reglas
  const ana = await call('/api/auth/register', '', { username: 'ana', name: 'Ana Pérez', password });
  const course = db
    .prepare(
      "SELECT c.id FROM courses c JOIN editions e ON e.course_id=c.id WHERE c.brand_id='globalvet' AND c.active=1 AND e.status='published' ORDER BY c.title LIMIT 1",
    )
    .get().id;
  const conv = (await call('/api/conversations', ana.cookie, { courseId: course, channel: 'whatsapp' })).conversation
    .id;
  const say = async (text, chat = conv, cookie = ana.cookie) => {
    const n = db.prepare('SELECT count(*) n FROM reply_log WHERE conversation_id=?').get(chat).n;
    await call('/api/conversations/' + chat + '/messages', cookie, { text, clientRef: randomUUID() }, 'POST', 201);
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      if (db.prepare('SELECT count(*) n FROM reply_log WHERE conversation_id=?').get(chat).n > n) return;
    }
    assert.fail('sin decisión del motor para «' + text + '»');
  };
  await say('¿Cuánto cuesta?');
  const other = await call('/api/auth/register', '', { username: 'otro', name: 'Prueba', password });
  const otherChat = (await call('/api/conversations', other.cookie, { courseId: course, channel: 'whatsapp' }))
    .conversation.id;
  await say('¿Hay descuento si ya tomé un curso con ustedes?', otherChat, other.cookie);
  const gaps = await call('/api/replies/gaps?brand=globalvet', admin.cookie);
  assert.ok(
    gaps.gaps.some(g => g.example.includes('ya tomé un curso con ustedes') && g.reviewReason === 'falta_politica'),
  );
  await say('¿Y para estudiantes?');
  const savedSkill = JSON.parse(
    db.prepare('SELECT skill_decision FROM reply_log WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1').get(conv)
      .skill_decision,
  );
  assert.equal(savedSkill.reason, 'politica_aprobada');
  assert.equal(savedSkill.version, 3);
  assert.equal(
    db.prepare('SELECT reply_text FROM reply_log WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1').get(conv)
      .reply_text,
    policyText,
    'la pregunta corta continúa el precio del turno anterior en este chat',
  );
  await say('¿Qué temas incluye?');
  // La última respuesta la «redactó la IA»: así queda en la bitácora cuando el motor acepta un borrador del proveedor.
  {
    const last = db
      .prepare(
        'SELECT id FROM reply_log WHERE conversation_id=? AND reply_message_id IS NOT NULL ORDER BY created_at DESC,rowid DESC LIMIT 1',
      )
      .get(conv);
    db.prepare(
      "UPDATE reply_log SET model='claude-sonnet-5-5',reason='Proveedor de IA: Redactado por el proveedor con 1 fuente(s); confianza 90%.' WHERE id=?",
    ).run(last.id);
  }
  const seen = u =>
    call('/api/conversations/' + conv + '/messages', u.cookie).then(r =>
      r.messages.filter(m => m.sender_kind === 'automation').map(m => m.ai_drafted),
    );
  assert.deepEqual(await seen(admin), [0, 0, 1], 'el equipo ve cuál respuesta redactó la IA');
  assert.deepEqual(await seen(ana), [0, 0, 1], 'y el cliente también');

  // con un pedido vigente, «ya pagué» dice el estado del pedido, no confirma nada y al equipo le llega la tarea de validarlo
  // por dentro; la IA sigue atendiendo el chat (docs/PLAN_IA_SIEMPRE_VENDE.md)
  const ps = (await call('/api/payments/settings', admin.cookie)).settings.find(x => x.brand_id === 'globalvet');
  await call('/api/payments/brands/globalvet', admin.cookie, { enabled: true, expectedRevision: ps.revision }, 'PATCH');
  await say('Quiero inscribirme');
  const order = db.prepare('SELECT reference,status FROM orders WHERE conversation_id=?').get(conv);
  assert.equal(order.status, 'pending');
  await say('ya pague ahora que hago');
  const last = db
    .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq DESC LIMIT 1")
    .get(conv).text;
  assert.match(last, /Gracias por avisar/);
  assert.ok(last.includes('Tu pedido ' + order.reference + ' todavía aparece sin pago confirmado'), last);
  assert.doesNotMatch(last, /Pago confirmado|Puedes pagar con/);
  assert.equal(
    db.prepare('SELECT status FROM orders WHERE conversation_id=?').get(conv).status,
    'pending',
    'el pedido no cambia por decir que ya se pagó',
  );
  assert.deepEqual(
    { ...db.prepare('SELECT status,bot_enabled FROM conversations WHERE id=?').get(conv) },
    { status: 'open', bot_enabled: 1 },
  );
  assert.ok(
    db
      .prepare("SELECT 1 FROM notifications WHERE conversation_id=? AND kind='task' AND title LIKE '%ya pagó%'")
      .get(conv),
    'aviso por dentro para validar el pago',
  );
  const current = db.prepare('SELECT id FROM orders WHERE conversation_id=?').get(conv);
  await call('/api/payments/orders/' + current.id + '/pay', ana.cookie, { method: 'card' });
  await say('Ya pagué');
  const afterPayment = db
    .prepare('SELECT reply_text,skill_decision FROM reply_log WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1')
    .get(conv);
  assert.match(afterPayment.reply_text, /pago confirmado y tu inscripción/);
  assert.equal(JSON.parse(afterPayment.skill_decision).reason, 'paid');
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(current.id).n, 1);
});

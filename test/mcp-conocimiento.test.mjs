import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { ensureDefaultEdition } from '../server/catalogue-schema.mjs';
import { simulateReplyThread } from '../server/lib/simulate-reply-thread.mjs';

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'crm-conocimiento-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const cookie = await registerAdmin(server.origin, code);
  async function key(brandId, scopes) {
    return (
      await call(server.origin, '/api/integrations/keys', {
        cookie,
        body: { name: 'Prueba de conocimiento', brandId, scopes },
        expected: 201,
      })
    ).token;
  }
  async function tool(token, name, args) {
    const res = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  }
  const reader = await key('globalvet', ['knowledge', 'editions']);
  return { db, key, tool, reader };
}
function addCourses(db) {
  for (const [id, title, price] of [
    ['cito', 'Citología veterinaria', 55000],
    ['derma', 'Dermatología veterinaria', 65000],
  ]) {
    db.prepare(
      'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(id, 'globalvet', title, price, 'Prueba', 'Temario', 'Bienvenido', Date.now());
    ensureDefaultEdition(db, db.prepare('SELECT * FROM courses WHERE id=?').get(id));
  }
}
test('contexto de curso, selección ambigua, reposición, enlaces y precio repetido sin pedidos', async t => {
  const { db, reader, tool, key } = await setup(t);
  const reviewer = await key('globalvet', ['knowledge_review']);
  const draft = await tool(reader, 'proponer_conocimiento', {
    pregunta: '¿Hay descuento para estudiantes?',
    respuesta:
      'Sí, tenemos precio especial para estudiantes. Mándame tu credencial vigente y un asesor te confirma el importe.',
    tema: 'general',
  });
  assert.equal(
    (await tool(reviewer, 'moderar_conocimiento', { entradaId: draft.entradaId, accion: 'aprobar', revision: 1 }))
      .estado,
    'approved',
  );
  addCourses(db);
  const simulate = (historial, mensaje, cursoId = 'cito') =>
    tool(reader, 'probar_respuesta_asistente', { cursoId, historial, mensaje });
  const missingLink = 'No me llegó el enlace.';
  async function follow(history, message) {
    const result = await simulate(history, message, 'derma');
    const turn = result.turnos.at(-1);
    assert.equal(turn.solicitariaPedido, false);
    assert.deepEqual(result.enlacesSimulados, []);
    t.diagnostic([...history, message].join(' → ') + ' ⇒ ' + turn.respuesta);
    return turn;
  }
  const both = 'Me gustan Citología y Dermatología';
  for (const [history, message] of [
    [[], both],
    [[both], '¿cuánto cuesta ese?'],
  ]) {
    const turn = await follow(history, message);
    assert.equal(turn.intencion, 'choose_course');
    assert.match(turn.respuesta, /Citología/);
    assert.match(turn.respuesta, /Dermatología/);
  }
  assert.equal((await follow([both, '¿cuánto cuesta ese?'], 'Quiero inscribirme')).estado, 'esperando_asesor');
  assert.equal(
    (await follow(['¿Hay descuento de estudiante en Citología o Dermatología?'], 'la segunda')).estado,
    'esperando_asesor',
  );
  const short = 'Estoy entre cito y derma, ¿cuál me recomiendas?';
  assert.equal((await follow([short], 'Quiero inscribirme')).intencion, 'choose_course');
  assert.equal((await follow([short], 'cito')).cursoId, 'cito');
  assert.equal((await follow([short], 'derma')).cursoId, 'derma');
  assert.equal((await follow([], 'Te cito lo que me dijeron del precio')).cursoId, 'derma');
  assert.equal((await follow([both], 'Citología')).cursoId, 'cito');
  assert.equal((await follow([both], 'la segunda')).cursoId, 'derma');
  assert.equal((await follow([both], 'quiero un asesor')).estado, 'esperando_asesor');
  assert.equal((await follow([], '¿Por dónde dan la clase?')).intencion, 'modality');
  assert.match((await follow(['¿Por dónde dan la clase?'], missingLink)).respuesta, /inscripción activa/);
  assert.match((await follow(['Quiero pagar Dermatología'], missingLink)).respuesta, /enlace de pago/);
  assert.equal(
    (await follow([], 'En caso que no me encuentre ese dia de clase me reponen la clase?')).estado,
    'esperando_asesor',
  );
  assert.equal(
    (await follow(['Cuánto cuesta dermatología', '¿y el precio?'], 'perdón, cuánto me dijiste?')).intencion,
    'price',
  );
  const returning = ['¿Queda grabada la clase?', '¿Cuánto cuesta?', '¿Cuándo empieza?', '¿Me pasas el temario?'];
  const missingRecording = await follow(returning, 'Volviendo a lo de la grabación, no me llegó el enlace');
  assert.match(missingRecording.respuesta, /enlace de la grabación/);
  assert.equal(missingRecording.estado, 'esperando_asesor');
  assert.match((await follow(returning, 'Sobre la clase, no me llegó el enlace de pago')).respuesta, /¿Te refieres/);
  const reminder = await follow(['¿Cuánto cuesta?', 'Gracias', 'Muchas gracias'], '¿Me repites el precio?');
  assert.match(reminder.respuesta, /650\.00/);
  assert.doesNotMatch(reminder.respuesta, /Quiero inscribirme/);
  assert.equal((await follow([], 'No me interesa Citología')).cursoId, 'derma');
  assert.equal((await follow([both], 'no quiero cambiar')).intencion, 'choose_course');
  assert.equal((await follow(['¿Hay descuento para estudiantes?', both], 'Dermatología')).estado, 'esperando_asesor');
  assert.equal((await follow(['¿Por dónde dan la clase?'], 'no me llegó el enlace de pago')).intencion, 'payment');
  const clear = await follow(['¿Hay descuento para estudiantes en Citología o Dermatología?'], 'la primera');
  assert.equal(clear.cursoId, 'cito');
  assert.equal(clear.precioPorConfirmar, true);
  for (const uncertain of ['No sé si Citología o Dermatología', 'Entre citolojia y dermato no me decido']) {
    assert.equal((await follow([uncertain], 'Quiero inscribirme')).intencion, 'choose_course');
  }
  const typoSwitch = await simulate(
    ['Soy estudiante, ¿hay descuento para Citología?', 'me interesa dermatolojia'],
    'Quiero inscribirme',
  );
  assert.equal(typoSwitch.turnos.at(-1).cursoId, 'derma');
  assert.equal(typoSwitch.turnos.at(-1).precioPorConfirmar, true);
  assert.equal(typoSwitch.turnos.at(-1).solicitariaPedido, false);
  assert.match((await follow(['¿Cuánto cuesta?'], 'No me mandes enlace de pago')).respuesta, /dejamos el pago/);
  assert.match((await follow(['¿Cuánto cuesta?'], 'Solo estoy viendo opciones')).respuesta, /comparar opciones/);
  for (const stay of ['No, mejor sigo en Citología', 'Me quedo con el curso de Citología veterinaria, gracias']) {
    const same = await simulate(['Me interesa Citología', stay], '¿Cuánto cuesta?');
    assert.match(same.turnos[1].respuesta, /seguimos con Citología/);
    assert.equal(same.turnos[1].intencion, 'menu');
    assert.equal(same.turnos[1].solicitariaPedido, false);
    assert.equal(same.turnos[2].cursoId, 'cito');
    assert.equal(same.turnos[2].intencion, 'price');
    assert.deepEqual(same.enlacesSimulados, []);
  }
  const priceAgain = await simulate(['Me interesa Citología'], 'Sigo en Citología, ¿cuánto cuesta?');
  assert.equal(priceAgain.turnos.at(-1).intencion, 'price');
  const person = '¿Me atiende una persona?';
  assert.match((await follow([], person)).respuesta, /asistente automático.*¿Quieres que te pase/);
  assert.equal((await follow([person], 'Sí')).estado, 'esperando_asesor');
  assert.equal((await follow([person], 'No gracias')).estado, 'bot');
  assert.equal((await follow([], '¿Eres un bot?')).intencion, 'identity');
  const misspelled = 'me intereza citolojia, hay descueto para estudientes?';
  const changedWithTypos = (await simulate([misspelled], 'mejor dermato, cuanto me saldria?', 'cito')).turnos.at(-1);
  assert.equal(changedWithTypos.solicitariaPedido, false);
  assert.equal((await follow([], misspelled)).estado, 'esperando_asesor');
  assert.equal((await follow([], misspelled)).cursoId, 'cito');
  assert.equal(changedWithTypos.cursoId, 'derma');
  assert.equal(changedWithTypos.precioPorConfirmar, true);
  assert.equal((await follow([], '¿Tienen descuento de estudiante en Citología?')).cursoId, 'cito');
});
test('moderación por marca, reemplazo atómico y simulación de las respuestas vigentes', async t => {
  const { db, key, tool, reader } = await setup(t);
  const reviewer = await key('globalvet', ['knowledge_review']);
  const foreign = await key('odonteck', ['knowledge_review']);
  const propose = (pregunta, respuesta, tema) => tool(reader, 'proponer_conocimiento', { pregunta, respuesta, tema });
  const moderate = (token, args) => tool(token, 'moderar_conocimiento', args);
  const scholarship = await propose(
    '¿Hay becas para estudiantes?',
    'Por completar por el equipo: revisar los apoyos.',
    'general',
  );
  const cases = [
    [
      '¿Hay descuento para estudiantes?',
      'general',
      'Por ahora no manejamos precio especial de estudiante.',
      'Sí, tenemos precio especial para estudiantes. Sólo necesitamos un comprobante de que estás estudiando (tu credencial vigente o un documento oficial de tu escuela). Mándamelo por aquí y una persona del equipo te confirma el precio de estudiante para tu curso y te pasa los datos de pago.',
      '¿Hay descuento para estudiantes con credencial?',
      /credencial vigente/,
    ],
    [
      '¿Cuánto dura cada clase?',
      'duration',
      'Cada sesión en vivo dura alrededor de dos horas.',
      'Cada sesión en vivo dura una hora. Consulta en la ficha de tu edición los días y horarios de clase.',
      '¿Cuánto dura cada clase en vivo?',
      /dura una hora/,
    ],
  ];
  for (const [question, topic, old, corrected, message, expected] of cases) {
    const previous = await propose(question, old, topic);
    const draft = await propose(question, corrected, topic);
    const approve = { entradaId: previous.entradaId, accion: 'aprobar', revision: 1 };
    assert.match((await moderate(reader, approve)).error, /no tiene el permiso/);
    assert.match((await moderate(foreign, approve)).error, /no disponible/);
    assert.equal((await moderate(reviewer, approve)).estado, 'approved');
    const replace = {
      ...approve,
      entradaId: draft.entradaId,
      reemplaza: { entradaId: previous.entradaId, revision: 2 },
    };
    assert.match((await moderate(reviewer, { ...replace, revision: 9 })).error, /cambió/);
    const before = await tool(reader, 'listar_conocimiento', { estado: 'approved' });
    assert.equal(before.entradas.find(e => e.entradaId === previous.entradaId)?.revision, 2);
    assert.equal((await moderate(reviewer, replace)).estado, 'approved');
    const archived = await tool(reader, 'listar_conocimiento', { estado: 'archived' });
    assert.equal(archived.entradas.find(e => e.entradaId === previous.entradaId)?.revision, 3);
    const bot = await tool(reader, 'probar_respuesta_asistente', { cursoId: 'aves', mensaje: message });
    assert.match(bot.respuesta, expected);
    assert.equal(bot.proveedorOmitido, false);
    t.diagnostic(message + ' → ' + bot.respuesta);
  }
  const remaining = await tool(reader, 'listar_conocimiento', { estado: 'draft' });
  assert.equal(remaining.entradas.find(e => e.entradaId === scholarship.entradaId)?.revision, 1);
  // ---- descartar un borrador que no se va a usar: sólo con el permiso de moderar, en su marca y con la revisión leída
  const discard = { entradaId: scholarship.entradaId, accion: 'descartar', revision: 1 };
  const live = (await tool(reader, 'listar_conocimiento', { estado: 'approved' })).entradas[0];
  assert.match((await moderate(reader, discard)).error, /no tiene el permiso/);
  assert.match((await moderate(foreign, discard)).error, /no disponible/);
  assert.match((await moderate(reviewer, { ...discard, revision: 9 })).error, /cambió/);
  assert.match(
    (await moderate(reviewer, { ...discard, reemplaza: { entradaId: live.entradaId, revision: live.revision } })).error,
    /Sólo una aprobación/,
  );
  // una respuesta vigente no se «descarta»: para eso está «archivar», que es otra decisión
  assert.match(
    (await moderate(reviewer, { entradaId: live.entradaId, accion: 'descartar', revision: live.revision })).error,
    /estado cambió/,
  );
  assert.equal(db.prepare('SELECT status FROM knowledge_entries WHERE id=?').get(live.entradaId).status, 'approved');
  const discarded = await moderate(reviewer, discard);
  assert.deepEqual([discarded.estado, discarded.descartada], ['archived', true], JSON.stringify(discarded));
  assert.equal(
    (await tool(reader, 'listar_conocimiento', { estado: 'draft' })).entradas.some(
      e => e.entradaId === scholarship.entradaId,
    ),
    false,
  );
  assert.match((await moderate(reviewer, discard)).error, /estado cambió|no disponible/);
  addCourses(db);
  const tables = [
    'users',
    'wa_numbers',
    'conversations',
    'messages',
    'reply_log',
    'orders',
    'coupons',
    'jobs',
    'flow_runs',
    'conversation_quote_scope',
  ];
  const counts = () => tables.map(table => db.prepare('SELECT COUNT(*) n FROM ' + table).get().n);
  const before = counts();
  const simulate = (historial, mensaje, cursoId = 'cito') =>
    tool(reader, 'probar_respuesta_asistente', { cursoId, historial, mensaje });
  const term = '¿Y por cuánto tiempo la puedo ver?';
  const recorded = 'Si no llego al vivo, ¿puedo ver la grabación?';
  const missingLink = 'No me llegó el enlace.';
  async function follow(history, message) {
    const result = await simulate(history, message, 'derma');
    const turn = result.turnos.at(-1);
    assert.equal(turn.solicitariaPedido, false);
    assert.deepEqual(result.enlacesSimulados, []);
    t.diagnostic([...history, message].join(' → ') + ' ⇒ ' + turn.respuesta);
    return turn;
  }
  const recordingDraft = await propose(
    '¿Por cuánto tiempo puedo ver la grabación?',
    'Puedes ver la grabación durante 15 días.',
    'recording',
  );
  const missingPolicy = await follow([recorded], term);
  assert.equal(missingPolicy.derivaAlEquipo, true);
  assert.match(missingPolicy.respuesta, /Déjame confirmar por cuánto tiempo.*grabación/);
  assert.match((await follow([], term)).respuesta, /¿Te refieres.*grabación/);
  assert.match((await follow([term], 'Sí, esa.')).respuesta, /Déjame confirmar.*grabación/);
  assert.equal(
    (
      await moderate(reviewer, {
        entradaId: recordingDraft.entradaId,
        revision: 1,
        accion: 'aprobar',
      })
    ).estado,
    'approved',
  );
  assert.match((await follow([recorded], term)).respuesta, /durante 15 días/);
  const paymentContext = 'Pásame el enlace para pagar Dermatología veterinaria.';
  const classContext = '¿Con cuánta anticipación llega el enlace de cada clase?';
  assert.match((await follow([paymentContext], missingLink)).respuesta, /Quiero inscribirme.*enlace de pago/);
  assert.match(
    (await follow([paymentContext, 'Gracias.'], missingLink)).respuesta,
    /Quiero inscribirme.*enlace de pago/,
  );
  assert.match(
    (await follow([paymentContext, '¿Cuánto cuesta la clase?'], missingLink)).respuesta,
    /¿Te refieres al enlace/,
  );
  const classLink = await follow([classContext], missingLink);
  assert.equal(classLink.derivaAlEquipo, true);
  assert.match(classLink.respuesta, /inscripción activa/);
  assert.match((await follow([], missingLink)).respuesta, /¿Te refieres al enlace para pagar o al de la clase\?/);
  assert.match((await follow(['¿Cuánto cuesta la clase?'], missingLink)).respuesta, /¿Te refieres al enlace/);
  assert.match((await follow([missingLink], 'El de pago')).respuesta, /Quiero inscribirme.*enlace de pago/);
  assert.match((await follow([missingLink], 'El de la clase')).respuesta, /inscripción activa/);
  assert.match((await follow([classContext], 'No me llegó el enlace de pago')).respuesta, /enlace de pago/);
  assert.match(
    (await follow(['¿El enlace es para pagar o para la clase?'], missingLink)).respuesta,
    /¿Te refieres al enlace/,
  );
  const first = '¿Hay descuento de estudiante para Citología veterinaria?';
  const burst = await simulate([], first + '\nMejor Dermatología veterinaria.\nCon credencial, quiero pagar.');
  assert.equal(burst.turnos.at(-1).cursoId, 'derma');
  assert.equal(burst.turnos.at(-1).solicitariaPedido, false);
  assert.doesNotMatch(burst.turnos.at(-1).respuesta || '', /650\.00/);
  for (const [history, message, expected] of [
    [[missingLink, 'el de pago', 'Gracias'], 'no me yego el enlase', /enlace de pago/],
    [[recorded, term, 'Gracias'], term, /durante 15 días/],
    [[paymentContext, missingLink], missingLink, /enlace de pago/],
    [[missingLink], 'no se cual', /¿Te refieres/],
  ]) {
    const result = await follow(history, message);
    assert.match(result.respuesta, expected);
  }
  for (const text of [
    'soy estudiante, ¿en cuanto me keda con credensial?',
    'soy estudihambre jaja, ¿en cuánto me queda derma con mi credencial?',
  ]) {
    const reply = await simulate([], text, 'derma');
    assert.match(reply.turnos[0].respuesta, /credencial/);
    assert.doesNotMatch(reply.turnos[0].respuesta, /650\.00/);
    assert.equal(reply.turnos[0].solicitariaPedido, false);
    const changed = await simulate([text], 'Cambio de Dermatología veterinaria a Citología veterinaria.', 'derma');
    assert.equal(changed.turnos.at(-1).precioPorConfirmar, true);
    assert.equal(changed.turnos.at(-1).solicitariaPedido, false);
    t.diagnostic(text + ' → ' + reply.turnos[0].respuesta);
  }
  const correction = 'Perdón, me equivoqué, era Dermatología veterinaria. ¿Cuánto cuesta ese?';
  const longDialogue = await simulate(
    [
      '¿Cuánto cuesta Citología veterinaria?',
      'No me llegó el enlace.',
      'El de pago',
      'Gracias',
      correction,
      'soy estudiante, ¿en cuanto me keda con credensial?',
      'Cambio de Dermatología veterinaria a Citología veterinaria.',
      '¿Y cuánto cuesta?',
    ],
    'Quiero pagar ya',
  );
  assert.equal(longDialogue.turnos[4].cursoId, 'derma');
  assert.match(longDialogue.turnos[5].respuesta, /credencial/);
  assert.equal(longDialogue.turnos[6].cursoId, 'cito');
  assert.ok(longDialogue.turnos.slice(6).every(t => t.precioPorConfirmar && !t.solicitariaPedido));
  assert.deepEqual(longDialogue.enlacesSimulados, []);
  const amended = await simulate(['¿Cuánto cuesta Citología veterinaria?'], correction);
  assert.equal(amended.turnos.at(-1).cursoId, 'derma');
  assert.match(amended.turnos.at(-1).respuesta, /650\.00/);
  assert.equal(amended.turnos.at(-1).solicitariaPedido, false);
  const enrollment = await simulate(['¿Cuánto cuesta Citología veterinaria?', correction], 'Quiero inscribirme');
  assert.equal(enrollment.turnos.at(-1).cursoId, 'derma');
  assert.equal(enrollment.turnos.at(-1).solicitariaPedido, true);
  const amendedDiscount = await simulate([first], correction);
  assert.equal(amendedDiscount.turnos.at(-1).precioPorConfirmar, true);
  assert.equal(amendedDiscount.turnos.at(-1).cursoId, 'derma');
  const unchanged = await simulate(['Hola'], 'No me refería a Dermatología veterinaria. ¿Cuánto cuesta?');
  assert.equal(unchanged.turnos.at(-1).cursoId, 'cito');
  const change = 'Cambio de Citología veterinaria a Dermatología veterinaria.';
  const result = await simulate([first, change], 'Ya quiero pagar, pásame el enlace.');
  assert.ok(result.turnos, JSON.stringify(result));
  assert.deepEqual(
    result.turnos.map(t => [t.cursoId, t.estado, t.precioPorConfirmar, t.solicitariaPedido]),
    [
      ['cito', 'bot', false, false],
      ['derma', 'esperando_asesor', true, false],
      ['derma', 'esperando_asesor', true, false],
    ],
  );
  assert.match(result.turnos[1].respuesta, /Déjame confirmar tu precio de estudiante/);
  assert.equal(result.turnos[2].respuesta, null);
  assert.equal((await simulate([], 'Quiero inscribirme', 'derma')).turnos[0].solicitariaPedido, true);
  assert.match((await simulate(['  '], 'hola')).error, /no vacíos/);
  assert.match((await simulate(['hola'], 'hola', 'odontologia')).error, /esta marca/);
  const course = db.prepare("SELECT * FROM courses WHERE id='cito'").get();
  const edition = db.prepare("SELECT * FROM editions WHERE course_id='cito' LIMIT 1").get();
  assert.throws(
    () =>
      simulateReplyThread(
        {
          db,
          catalogue: { info: () => ({ course, edition }) },
          plan() {
            throw new Error('fallo de prueba');
          },
        },
        course,
        ['Hola'],
      ),
    /fallo de prueba/,
  );
  assert.deepEqual(counts(), before);
  const student = mensaje => ({ rol: 'alumno', mensaje });
  const advisor = mensaje => ({ rol: 'asesor', mensaje });
  const dermaQuote = 'Para Dermatología veterinaria, te confirmo el precio de estudiante de $600 MXN.';
  const charge = amount => ({
    rol: 'asesor',
    mensaje: 'Preparar enlace',
    accion: 'generar_enlace',
    ...(amount === undefined ? {} : { cuponSimuladoCentavos: amount }),
  });
  const mixed = [
    student(first),
    student(change),
    advisor('Para Citología veterinaria, te confirmo el precio de estudiante de $500 MXN.'),
    student('Ya quiero pagar.'),
    student(dermaQuote),
    advisor('Te confirmo el descuento.'),
    advisor(dermaQuote),
    charge(),
    charge(5000),
    charge(5000),
  ];
  const replay = turnos => tool(reader, 'probar_respuesta_asistente', { cursoId: 'cito', turnos });
  const pending = await replay(mixed.slice(0, 6));
  const foreignCurrency = await replay([...mixed.slice(0, 2), advisor(dermaQuote.replace('MXN', 'USD'))]);
  assert.deepEqual(foreignCurrency.enlacesSimulados, []);
  assert.equal(foreignCurrency.turnos.at(-1).precioPorConfirmar, true);
  assert.deepEqual(pending.enlacesSimulados, []);
  assert.ok(pending.turnos.slice(1).every(t => t.cursoId === 'derma' && t.precioPorConfirmar && !t.solicitariaPedido));
  const noCoupon = await replay(mixed.slice(0, 8));
  assert.deepEqual(noCoupon.enlacesSimulados, []);
  assert.equal(noCoupon.turnos[6].estado, 'precio_confirmado');
  assert.equal(noCoupon.turnos[6].tarifaConfirmadaCentavos, 60000);
  assert.deepEqual(noCoupon.turnos[7].intentoCobro, {
    importeCentavos: 65000,
    descuentoCentavos: 0,
    moneda: 'MXN',
    bloqueado: true,
  });
  const wrong = await replay([...mixed.slice(0, 7), charge(3000)]);
  assert.equal(wrong.turnos.at(-1).intentoCobro.importeCentavos, 62000);
  assert.ok(wrong.turnos.at(-1).intentoCobro.bloqueado);
  assert.deepEqual(wrong.enlacesSimulados, []);
  assert.deepEqual((await replay([...mixed.slice(0, 3), charge(5000)])).enlacesSimulados, []);
  assert.match((await replay([{ ...charge(5000), rol: 'alumno' }])).error, /asesor/);
  const sale = await replay(mixed);
  assert.equal(sale.enlacesSimulados.length, 1);
  const [link] = sale.enlacesSimulados;
  assert.equal(link.cursoId, 'derma');
  assert.equal(link.importeCentavos, 60000);
  assert.equal(link.moneda, 'MXN');
  assert.equal(new URL(link.url).hostname, 'simulador.invalid');
  assert.deepEqual(
    sale.turnos.flatMap((t, i) => (t.solicitariaPedido ? [i] : [])),
    [8],
  );
  assert.equal(sale.turnos[6].precioPorConfirmar, false);
  assert.ok(sale.turnos[8].respuesta.includes(link.url));
  assert.equal(sale.turnos.at(-1).respuesta, null);
  assert.deepEqual((await replay(mixed)).enlacesSimulados, sale.enlacesSimulados);
  assert.match((await replay([{ rol: 'bot', mensaje: 'Hola' }])).error, /rol/);
  assert.deepEqual(counts(), before);
});

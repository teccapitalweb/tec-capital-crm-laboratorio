// Motor de los recorridos sin base de datos (server/modules/chatflows/engine.mjs; docs/PLAN_RECORRIDOS.md): tipos de
// paso que se rechazan al publicar, respuestas de una Pregunta, condiciones con la biblioteca común, qué hace cada
// mensaje de la persona y los topes contra bucles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as copy from '../server/reply-copy.mjs';
import {
  CAPS,
  advance,
  checkAnswer,
  input,
  makeEnv,
  newSession,
  route,
  safePattern,
  unsupportedProblems,
} from '../server/modules/chatflows/engine.mjs';
import { createNode, normalizeGraph } from '../public/kit/shared/flow-model.js';
import { UNAVAILABLE_TYPES } from '../public/kit/shared/flow-support.js';
import { byNumber, candidates, matchCourse } from '../server/course-match.mjs';

const NOW = Date.UTC(2026, 10, 16, 15, 0);

function fakeIo(over = {}) {
  const sent = [];
  const logs = [];
  const schedules = [];
  const io = {
    copy: { ...copy, invalidAnswer: 'No te entendí.' },
    values: () => ({ base: { nombre: 'Ana', curso: 'Aves' }, contacto: { ciudad: 'Puebla' } }),
    conditionRecord: () => ({
      attr: { ciudad: 'Puebla' },
      tags: ['t1'],
      course: 'aves',
      channel: 'whatsapp',
      open: true,
      clock: null,
    }),
    send: p => sent.push(p),
    windowOpen: () => true,
    stop: () => null,
    catalogue: () => ({ reason: 'Sin edición' }),
    material: () => ({ reason: 'Sin material' }),
    enroll: () => ({ reason: 'Sin edición' }),
    stage() {},
    setAttribute() {},
    tags() {},
    lastMessageText: () => '',
    schedule: (kind, at) => schedules.push([kind, at]),
    log: (event, d) => logs.push([event, d?.nodeId ?? null, d?.port ?? null, d?.detail ?? null]),
    ...over,
  };
  return { io, sent, logs, schedules };
}
const graphOf = (nodes, edges) =>
  normalizeGraph({
    v: 1,
    start: 'n1',
    nodes: [createNode('start', { id: 'n1' }), ...nodes.map(([id, type, data]) => createNode(type, { id, data }))],
    edges: edges.map(([from, port, to]) => ({ from, port, to })),
    variables: [],
  });
const session = env => newSession({ id: 's1', flowId: 'f1', version: 1, graph: env.graph, now: NOW });
const classify = text => ({ intent: /asesor/.test(text) ? 'human' : 'unknown' });

test('menú aclaratorio: cambiar de curso respeta el bloqueo y conserva la prioridad de botones explícitos', () => {
  const graph = graphOf(
    [
      [
        'menu',
        'buttons',
        {
          text: '¿Qué necesitas?',
          onUnexpected: 'repeat',
          options: [
            { id: 'human', label: 'Asesor', do: { type: 'goto' } },
            { id: 'price', label: 'Precio', do: { type: 'goto' } },
          ],
        },
      ],
      ['human', 'handoff', { to: 'queue', text: 'Un asesor revisará tu pedido actual.' }],
    ],
    [
      ['n1', 'next', 'menu'],
      ['menu', 'opt:human', 'human'],
      ['menu', 'opt:price', 'human'],
      ['menu', 'default', 'human'],
    ],
  );
  const f = fakeIo({
    courseFrom: () => ({ id: 'new', title: 'Dermatología' }),
    chooseCourse: () => ({ blocked: { current: 'Citología', other: 'Dermatología' } }),
  });
  const env = makeEnv({ graph, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  assert.equal(route(s, env, { text: 'Asesor' }, classify).kind, 'consume');
  const correction = route(s, env, { text: 'mejor Dermatología' }, classify);
  assert.equal(correction.kind, 'course_change');
  input(s, env, correction);
  assert.equal(s.outcome, 'handoff');
  assert.match(f.sent.at(-1).text, /pedido actual/);
});

test('al publicar se rechaza con su motivo cada tipo de paso que el servidor todavía no ejecuta', () => {
  const graph = graphOf(
    [
      ['a', 'message', { parts: [{ kind: 'text', text: 'Hola' }] }],
      ['b', 'webhook', {}],
      ['c', 'list', {}],
      ['d', 'template', {}],
      ['e', 'consent', {}],
      ['f', 'choose_course', {}],
      ['g', 'assistant', { mode: 'answer' }],
      ['h', 'assistant', { mode: 'handover' }],
      ['i', 'status', { status: 'waiting' }],
      ['j', 'status', { status: 'resolved' }],
      ['k', 'message', { parts: [{ kind: 'slot', slot: 'presentacion' }] }],
    ],
    [],
  );
  // La Lista, la Plantilla, los archivos, «guardar el botón elegido» y «¿Qué curso te interesa?» ya los ejecuta el
  // motor; el material por espacio sigue rechazado.
  const problems = unsupportedProblems(graph);
  assert.deepEqual(problems.map(p => p.nodeId).sort(), ['b', 'e', 'g', 'i', 'k']);
  assert.equal(UNAVAILABLE_TYPES.choose_course, undefined, 'la paleta ya no lo marca «Todavía no disponible»');
  assert.ok(problems.every(p => p.code === 'unsupported' && p.message.length > 20));
  assert.match(problems.find(p => p.nodeId === 'b').message, /servicios externos/);
  assert.match(problems.find(p => p.nodeId === 'k').message, /material por espacio/);
  // Una Plantilla de WhatsApp sólo pasa la revisión con un número real y sin otros canales.
  const tpl = graphOf([['d', 'template', { waTemplateId: 'x' }]], []);
  assert.deepEqual(unsupportedProblems(tpl, { realWhatsApp: true, settings: { channels: ['whatsapp'] } }), []);
  assert.match(unsupportedProblems(tpl, { realWhatsApp: false })[0].message, /número real de WhatsApp/);
  assert.match(
    unsupportedProblems(tpl, { realWhatsApp: true, settings: { channels: ['whatsapp', 'instagram'] } })[0].message,
    /sólo sale por WhatsApp/,
  );
  const media = graphOf(
    [
      ['m', 'message', { parts: [{ kind: 'media', fileId: 'f1' }] }],
      ['b', 'buttons', { header: { kind: 'media', fileId: 'f1' }, text: 'Hola', saveAs: 'eleccion' }],
    ],
    [],
  );
  assert.deepEqual(unsupportedProblems(media), []);
});

// «¿Qué curso te interesa?» con un `io` de mentira que lee las respuestas como el asistente (course-match: número de
// la lista mostrada o nombre del curso) y anota los cambios de curso en lugar de mover una conversación.
const COURSES = [
  { id: 'nutricion', title: 'Nutrición en perros y gatos', editionId: 'e-n' },
  { id: 'aves', title: 'Plan sanitario para aves', editionId: 'e-a' },
];
function courseIo({ list = COURSES, known = false, start = '', order = false, taken = [] } = {}) {
  const state = { course: known ? 'nutricion' : null, known, moves: [] };
  const f = fakeIo({
    courses: () => ({ list, known: state.known, current: state.known ? state.course : null }),
    courseFrom: (text, { titles = null, strict = false } = {}) =>
      (titles?.length && byNumber(list, text, titles.map((t, i) => i + 1 + '. ' + t).join('\n'))) ||
      matchCourse(list, text, { strict }) ||
      null,
    startText: () => start,
    chooseCourse(course) {
      if (taken.includes(course.id)) return { refused: 'taken' };
      if (order && state.known && course.id !== state.course)
        return { blocked: { current: 'Nutrición en perros y gatos', other: course.title } };
      state.moves.push(course.id);
      state.course = course.id;
      state.known = true;
      return { ok: true, moved: true };
    },
    brandName: () => 'GlobalVet',
  });
  return { ...f, state };
}
const courseGraph = (data = {}) =>
  graphOf(
    [
      ['c', 'choose_course', { skipIfKnown: true, useMessage: true, attempts: 2, ...data }],
      ['ok', 'end', { text: 'Curso elegido' }],
      ['no', 'end', { text: 'Sin curso' }],
    ],
    [
      ['n1', 'next', 'c'],
      ['c', 'next', 'ok'],
      ['c', 'none', 'no'],
    ],
  );
function courseRun(data, options) {
  const f = courseIo(options);
  const env = makeEnv({ graph: courseGraph(data), settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  const answer = text => input(s, env, route(s, env, { text }, classify));
  const exits = () => f.logs.filter(l => l[0] === 'exit' && l[1] === 'c').map(l => [l[2], l[3]]);
  return { ...f, env, s, answer, exits, texts: () => f.sent.map(p => p.text) };
}

test('«¿Qué curso te interesa?»: pasa de largo, toma el del mensaje, uno solo o ninguno, sin preguntar', () => {
  // 1) ya tiene curso: no pregunta
  let r = courseRun({}, { known: true });
  assert.deepEqual(r.texts(), ['Curso elegido']);
  assert.deepEqual(r.exits(), [['next', 'known']]);
  assert.deepEqual(r.state.moves, []);
  // sin «pasar de largo» sí pregunta aunque lo tenga
  r = courseRun({ skipIfKnown: false }, { known: true });
  assert.equal(r.s.waiting.kind, 'course');
  // 2) el mensaje que inició el recorrido nombra un curso: lo toma
  r = courseRun({}, { start: 'Hola, quiero información del curso de aves' });
  assert.deepEqual(r.state.moves, ['aves']);
  assert.deepEqual(r.exits(), [['next', 'message']]);
  assert.deepEqual(r.texts(), ['Curso elegido']);
  // … salvo que la opción esté apagada
  r = courseRun({ useMessage: false }, { start: 'Hola, quiero información del curso de aves' });
  assert.equal(r.s.waiting.kind, 'course');
  assert.deepEqual(r.state.moves, []);
  // a media conversación (ya con curso) una palabra suelta no basta: hace falta una señal, como con el asistente
  r = courseRun({ skipIfKnown: false }, { known: true, start: 'tengo 200 aves ponedoras' });
  assert.equal(r.s.waiting.kind, 'course');
  // 8) un solo curso: lo toma; ninguno: sale por «Ninguno»
  r = courseRun({}, { list: COURSES.slice(1) });
  assert.deepEqual(r.state.moves, ['aves']);
  assert.deepEqual(r.exits(), [['next', 'single']]);
  r = courseRun({}, { list: [] });
  assert.deepEqual(r.exits(), [['none', 'no_courses']]);
  assert.deepEqual(r.texts(), ['Sin curso']);
});

test('«¿Qué curso te interesa?»: pregunta como el asistente, entiende número o nombre, reintenta y sale por «Ninguno»', () => {
  // 3) y 4) la pregunta del asistente; «2» es el renglón 2 de la lista mostrada
  let r = courseRun();
  assert.equal(r.s.state, 'waiting');
  assert.deepEqual(r.s.waiting, {
    kind: 'course',
    nodeId: 'c',
    titles: COURSES.map(k => k.title),
    attempts: 2,
    tries: 0,
  });
  assert.equal(
    r.texts()[0],
    copy.chooseCourse(
      'GlobalVet',
      COURSES.map(k => k.title),
    ),
  );
  assert.equal(route(r.s, r.env, { text: '2' }, classify).course.id, 'aves');
  assert.equal(route(r.s, r.env, { text: 'el de perros' }, classify).course.id, 'nutricion');
  r.answer('2');
  assert.deepEqual(r.state.moves, ['aves']);
  assert.deepEqual(r.exits(), [['next', 'answer']]);
  assert.equal(r.texts().at(-1), 'Curso elegido');
  r = courseRun();
  r.answer('Plan sanitario para aves');
  assert.deepEqual(r.state.moves, ['aves']);
  // 5) lo que no es un curso: otra vez la pregunta (la del asistente «otra vez»), y al agotar los intentos, «Ninguno»
  r = courseRun();
  r.answer('no sé');
  assert.equal(r.s.state, 'waiting');
  assert.equal(r.s.waiting.tries, 1);
  assert.equal(
    r.texts().at(-1),
    copy.chooseCourse(
      'GlobalVet',
      COURSES.map(k => k.title),
      { again: true },
    ),
  );
  r.answer('¿cuánto cuesta?');
  assert.deepEqual(r.exits(), [['none', 'invalid']]);
  assert.equal(r.texts().at(-1), 'Sin curso');
  assert.equal(r.texts().length, 3, 'dos preguntas en total y el final');
  // con un solo intento no se repite
  r = courseRun({ attempts: 1 });
  r.answer('mmm');
  assert.deepEqual(r.exits(), [['none', 'invalid']]);
  // un «no» (la intención «decline» del asistente) sale por «Ninguno» en seguida; pedir una persona interrumpe
  r = courseRun();
  const classifyNo = text => ({ intent: /^no/.test(text) ? 'decline' : /asesor/.test(text) ? 'human' : 'unknown' });
  assert.equal(route(r.s, r.env, { text: 'no gracias' }, classifyNo).kind, 'course_none');
  assert.equal(route(r.s, r.env, { text: 'quiero un asesor' }, classifyNo).kind, 'interrupt');
  input(r.s, r.env, route(r.s, r.env, { text: 'no gracias' }, classifyNo));
  assert.deepEqual(r.exits(), [['none', 'declined']]);
  // otra conversación abierta de ese curso: no se puede pasar a él y se pregunta otra vez
  r = courseRun({}, { taken: ['aves'] });
  r.answer('aves');
  assert.equal(r.s.state, 'waiting');
  assert.deepEqual(r.state.moves, []);
});

test('«¿Qué curso te interesa?» con un pedido vigente: no cambia de curso, lo explica y sale por «Ninguno»', () => {
  const r = courseRun({ skipIfKnown: false }, { known: true, order: true });
  r.answer('aves');
  assert.deepEqual(r.state.moves, []);
  assert.equal(
    r.texts().at(-2),
    copy.switchBlocked({ course: { title: 'Nutrición en perros y gatos' } }, 'Plan sanitario para aves'),
  );
  assert.deepEqual(r.exits(), [['none', 'blocked']]);
  assert.equal(r.texts().at(-1), 'Sin curso');
  // el mismo curso que ya tiene no es un cambio: sigue por «Curso elegido»
  const same = courseRun({ skipIfKnown: false }, { known: true, order: true });
  same.answer('el de perros');
  assert.deepEqual(same.exits(), [['next', 'answer']]);
});

// Prueba real del 21 nov 2026: el recorrido saludó y la pregunta del curso volvió a saludar («¡Hola! Soy el asistente
// de…»). Si el negocio ya habló en la atención, la pregunta sale sin saludo; y si el mensaje inicial acota («algo de
// reptiles»), se ofrecen primero sólo esos cursos, con «ver todos» para la lista completa.
const FOUR = [
  { id: 'nutricion', title: 'Nutrición en perros y gatos', editionId: 'e-n' },
  { id: 'aves', title: 'Plan sanitario para aves', editionId: 'e-a' },
  { id: 'rep1', title: 'Reptiles: manejo básico', editionId: 'e-r1' },
  { id: 'rep2', title: 'Reptiles: medicina clínica', editionId: 'e-r2' },
];
function greetRun({ greeting = true, start = '', list = FOUR } = {}) {
  const f = courseIo({ list, start });
  // como el real: el negocio ya habló si el recorrido dijo algo antes de la pregunta
  f.io.spoke = () => f.sent.length > 0;
  f.io.courseCandidates = (text, opts) => candidates(list, text, opts);
  const nodes = [
    ...(greeting ? [['hi', 'message', { parts: [{ kind: 'text', text: '¡Hola! Gracias por escribir.' }] }]] : []),
    ['c', 'choose_course', { skipIfKnown: true, useMessage: true, attempts: 2 }],
    ['ok', 'end', { text: 'Curso elegido' }],
    ['no', 'end', { text: 'Sin curso' }],
  ];
  const edges = [
    ...(greeting
      ? [
          ['n1', 'next', 'hi'],
          ['hi', 'next', 'c'],
        ]
      : [['n1', 'next', 'c']]),
    ['c', 'next', 'ok'],
    ['c', 'none', 'no'],
  ];
  const env = makeEnv({ graph: graphOf(nodes, edges), settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  const answer = text => input(s, env, route(s, env, { text }, classify));
  return { ...f, env, s, answer, texts: () => f.sent.map(p => p.text) };
}

test('«¿Qué curso te interesa?» después de un saludo: la pregunta sale sin otro saludo ni presentación', () => {
  const r = greetRun();
  const titles = FOUR.map(k => k.title);
  assert.equal(r.texts().length, 2);
  assert.equal(r.texts()[1], copy.chooseCourse('GlobalVet', titles, { greeted: true }));
  assert.match(r.texts()[1], /^¿Sobre qué curso te gustaría información\?\n\n1\. /);
  assert.doesNotMatch(r.texts()[1], /Hola|Soy el asistente/);
  // sin nada antes, la pregunta del asistente de siempre, con su saludo
  const alone = greetRun({ greeting: false });
  assert.equal(alone.texts()[0], copy.chooseCourse('GlobalVet', titles));
  assert.match(alone.texts()[0], /^(👋 )?¡Hola! Soy el asistente de GlobalVet\./);
  // la del asistente fuera de un recorrido no cambia
  assert.match(
    copy.chooseCourse('GlobalVet', titles),
    /^(👋 )?¡Hola! Soy el asistente de GlobalVet\. ¿Sobre qué curso/,
  );
  // reintentar sigue con su texto «otra vez»
  r.answer('no sé');
  assert.equal(r.texts().at(-1), copy.chooseCourse('GlobalVet', titles, { again: true }));
});

test('«¿Qué curso te interesa?» con un mensaje que acota: primero sólo esos cursos y «ver todos» trae la lista', () => {
  let r = greetRun({ start: 'Hola, busco algo de reptiles' });
  const reptiles = ['Reptiles: manejo básico', 'Reptiles: medicina clínica'];
  assert.equal(r.texts()[1], copy.whichCourse(reptiles, { seeAll: true }));
  assert.match(
    r.texts()[1],
    /^(🎓 )?Tenemos 2 cursos de ese tema\. ¿Cuál te interesa\?\n\n1\. Reptiles: manejo básico\n2\./,
  );
  assert.match(r.texts()[1], /o escribe «ver todos» para ver la lista completa\.$/);
  assert.deepEqual(r.s.waiting.titles, reptiles);
  assert.equal(r.s.waiting.narrowed, true);
  // «2» es el renglón 2 de ESA lista corta
  r.answer('2');
  assert.deepEqual(r.state.moves, ['rep2']);
  // «ver todos»: la lista completa sin saludo, sin gastar un intento; después «1» es el renglón 1 de la completa
  r = greetRun({ start: 'Hola, busco algo de reptiles' });
  assert.equal(route(r.s, r.env, { text: 'Ver todos' }, classify).kind, 'course_all');
  r.answer('ver todos!');
  assert.equal(
    r.texts().at(-1),
    copy.chooseCourse(
      'GlobalVet',
      FOUR.map(k => k.title),
      { greeted: true },
    ),
  );
  assert.equal(r.s.waiting.tries, 0);
  assert.equal(r.s.waiting.narrowed, undefined);
  assert.deepEqual(
    r.s.waiting.titles,
    FOUR.map(k => k.title),
  );
  r.answer('1');
  assert.deepEqual(r.state.moves, ['nutricion']);
  // con la lista completa a la vista, «ver todos» ya no es nada especial: cuenta como respuesta no válida
  r = greetRun({ greeting: false });
  assert.equal(route(r.s, r.env, { text: 'ver todos' }, classify).kind, 'invalid');
  // un mensaje que nombra un solo curso lo toma sin preguntar (como antes); uno que no acota, la lista completa
  r = greetRun({ start: 'Quiero el de aves' });
  assert.deepEqual(r.state.moves, ['aves']);
  r = greetRun({ start: 'Hola, buenas tardes' });
  assert.equal(
    r.texts()[1],
    copy.chooseCourse(
      'GlobalVet',
      FOUR.map(k => k.title),
      { greeted: true },
    ),
  );
  // «Tomar el curso del mensaje» apagado: tampoco acota
  const off = courseIo({ list: FOUR, start: 'algo de reptiles' });
  off.io.courseCandidates = (text, opts) => candidates(FOUR, text, opts);
  const env = makeEnv({ graph: courseGraph({ useMessage: false }), settings: {}, io: off.io, now: NOW });
  advance(session(env), env);
  assert.equal(
    off.sent[0].text,
    copy.chooseCourse(
      'GlobalVet',
      FOUR.map(k => k.title),
    ),
  );
});

// Prueba real del 8 dic 2026: la conversación ya tenía un curso (de un chat anterior), la persona escribió «quiero
// información del curso de reptiles» y recibió la ficha del curso viejo, porque «reptiles» está en dos cursos y el
// paso pasaba de largo antes de ofrecerlos.
test('«¿Qué curso te interesa?»: con curso ya puesto, un mensaje que pide un tema de OTROS cursos no pasa de largo: ofrece ésos', () => {
  const run = (start, { course = 'nutricion', order = false } = {}) => {
    const f = courseIo({ list: FOUR, known: true, start, order });
    f.state.course = course;
    f.io.courseCandidates = (text, opts) => candidates(FOUR, text, opts);
    const env = makeEnv({ graph: courseGraph(), settings: {}, io: f.io, now: NOW });
    const s = session(env);
    advance(s, env);
    const answer = text => input(s, env, route(s, env, { text }, classify));
    const exits = () => f.logs.filter(l => l[0] === 'exit' && l[1] === 'c').map(l => [l[2], l[3]]);
    return { ...f, s, answer, exits, texts: () => f.sent.map(p => p.text) };
  };
  const reptiles = ['Reptiles: manejo básico', 'Reptiles: medicina clínica'];
  // el caso real: pregunta cuál de los dos en lugar de mandar el curso que ya tenía
  let r = run('Hola, quiero información del curso de reptiles');
  assert.deepEqual(r.texts(), [copy.whichCourse(reptiles, { seeAll: true })]);
  assert.deepEqual(r.s.waiting.titles, reptiles);
  assert.deepEqual(r.state.moves, []);
  r.answer('2');
  assert.deepEqual(r.state.moves, ['rep2']);
  assert.equal(r.texts().at(-1), 'Curso elegido');
  // si su curso ya es uno de ésos, sigue con el suyo sin preguntar
  r = run('Hola, quiero información del curso de reptiles', { course: 'rep1' });
  assert.deepEqual(r.exits(), [['next', 'known']]);
  assert.deepEqual(r.texts(), ['Curso elegido']);
  // sin la señal específica de curso («información» sola no basta) no cambia nada: pasa de largo con el suyo
  for (const start of ['Hola, quiero información, tengo reptiles en casa', 'Me interesa, crío reptiles', 'Hola']) {
    r = run(start);
    assert.deepEqual(r.exits(), [['next', 'known']], start);
    assert.deepEqual(r.state.moves, [], start);
  }
  // con un pedido vigente del curso que ya tiene, elegir otro se explica y no se cambia
  r = run('Hola, quiero información del curso de reptiles', { order: true });
  r.answer('1');
  assert.deepEqual(r.state.moves, []);
  assert.equal(r.exits().at(-1)[0], 'none');
});

// Orden de decisiones (segunda prueba real del 21 nov 2026, entrada por anuncio): el mensaje inicial va ANTES que
// «pasar de largo». Los cuatro casos, más el de una palabra suelta sin señal a media conversación.
test('«¿Qué curso te interesa?»: el mensaje inicial manda sobre «pasar de largo»; sin curso en el mensaje, pasa de largo o pregunta', () => {
  // 1) ya tiene curso y el mensaje nombra OTRO con señal: se toma ése (la conversación cambia de curso)
  let r = courseRun({}, { known: true, start: 'Hola, quiero información del curso de aves' });
  assert.deepEqual(r.state.moves, ['aves']);
  assert.deepEqual(r.exits(), [['next', 'message']]);
  assert.deepEqual(r.texts(), ['Curso elegido']);
  // 2) ya tiene curso y el mensaje no nombra ninguno: pasa de largo con el suyo
  r = courseRun({}, { known: true, start: 'Hola, buenas tardes' });
  assert.deepEqual(r.state.moves, []);
  assert.deepEqual(r.exits(), [['next', 'known']]);
  //    … y una palabra suelta sin señal tampoco lo cambia («tengo 200 aves»)
  r = courseRun({}, { known: true, start: 'tengo 200 aves ponedoras' });
  assert.deepEqual(r.state.moves, []);
  assert.deepEqual(r.exits(), [['next', 'known']]);
  // 3) sin «pasar de largo», ya con curso y sin curso en el mensaje: pregunta la lista
  r = courseRun({ skipIfKnown: false }, { known: true, start: 'Hola' });
  assert.equal(r.s.waiting.kind, 'course');
  assert.deepEqual(r.state.moves, []);
  //    … pero si el mensaje nombra otro con señal, lo toma sin preguntar
  r = courseRun({ skipIfKnown: false }, { known: true, start: 'me interesa el de aves' });
  assert.deepEqual(r.state.moves, ['aves']);
  assert.deepEqual(r.exits(), [['next', 'message']]);
  // 4) sin curso y sin curso en el mensaje: pregunta (aunque «pasar de largo» esté activado)
  r = courseRun({}, { start: 'Hola' });
  assert.equal(r.s.waiting.kind, 'course');
  // revisión del 21 nov 2026: con curso ya puesto, «información» o «me interesa» solos no son señal de curso
  for (const start of [
    'Hola, quiero información. Tengo una granja con 200 aves',
    'Me interesa, tengo aves en casa',
    'Info por favor, crío aves',
  ]) {
    r = courseRun({}, { known: true, start });
    assert.deepEqual(r.state.moves, [], start);
    assert.deepEqual(r.exits(), [['next', 'known']], start);
  }
  //    … y sí lo son «curso de…», «el de…», «cambiar a…» o dos palabras propias del curso
  for (const start of [
    'Sí, me interesa el curso de: Plan sanitario para aves',
    'mejor el de aves',
    'quiero cambiar a aves',
    'plan sanitario aves',
  ]) {
    r = courseRun({}, { known: true, start });
    assert.deepEqual(r.state.moves, ['aves'], start);
  }
  // con un pedido vigente del curso que ya tiene y «pasar de largo»: sigue con su curso, sin decir nada
  r = courseRun({}, { known: true, order: true, start: 'quiero el curso de aves' });
  assert.deepEqual(r.state.moves, []);
  assert.deepEqual(r.exits(), [['next', 'known']]);
  assert.deepEqual(r.texts(), ['Curso elegido']);
  // con «tomar el curso del mensaje» apagado, el mensaje no cuenta: pasa de largo como antes
  r = courseRun({ useMessage: false }, { known: true, start: 'quiero el curso de aves' });
  assert.deepEqual(r.exits(), [['next', 'known']]);
  assert.deepEqual(r.state.moves, []);
});

// Una lista de seis cursos: tres secciones de dos filas.
const sixRows = (extra = {}) => ({
  header: 'Cursos',
  text: 'Hola {{nombre}}, ¿cuál te interesa?',
  footer: 'Elige uno',
  button: 'Ver cursos',
  sections: [
    {
      title: 'Aves',
      rows: [
        { id: 'r1', title: 'Aves de corral', description: 'Básico', do: { type: 'goto' } },
        { id: 'r2', title: 'Aves exóticas', description: '', do: { type: 'goto' } },
      ],
    },
    {
      title: 'Perros',
      rows: [
        { id: 'r3', title: 'Cachorros', description: '', do: { type: 'goto' } },
        { id: 'r4', title: 'Perros senior', description: '', do: { type: 'intent', intent: 'price', stay: true } },
      ],
    },
    {
      title: 'Gatos',
      rows: [
        { id: 'r5', title: 'Gatos', description: '', do: { type: 'goto' } },
        { id: 'r6', title: 'Felinos salvajes', description: '', do: { type: 'goto' } },
      ],
    },
  ],
  saveAs: 'curso_elegido',
  ...extra,
});

test('lista: más de tres opciones, se elige por el número, por el nombre o por la fila pulsada, y se guarda', () => {
  const graph = graphOf(
    [
      ['l', 'list', sixRows()],
      ['a', 'end', { text: 'Elegiste {{var.curso_elegido}}' }],
      ['b', 'end', { text: 'Gatos' }],
    ],
    [
      ['n1', 'next', 'l'],
      ['l', 'opt:r2', 'a'],
      ['l', 'opt:r5', 'b'],
      ['l', 'opt:r6', 'a'],
    ],
  );
  const f = fakeIo();
  const env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  assert.equal(s.state, 'waiting');
  assert.equal(s.waiting.list, true);
  assert.equal(s.waiting.saveAs, 'curso_elegido');
  assert.equal(s.waiting.options.length, 6);
  const sent = f.sent[0];
  assert.equal(sent.text, 'Cursos\n\nHola Ana, ¿cuál te interesa?\n\nElige uno');
  assert.equal(sent.list.button, 'Ver cursos');
  assert.equal(sent.list.sections.length, 3);
  assert.equal(sent.list.sections[0].rows[0].id, 'l:r1', 'la fila lleva el id del paso');
  assert.equal(sent.buttons, undefined, 'una lista no se manda como botones');
  const kind = message => route(s, env, message, classify);
  assert.equal(kind({ text: '5' }).option.id, 'r5');
  assert.equal(kind({ text: 'aves EXÓTICAS' }).option.id, 'r2');
  assert.equal(kind({ text: '4' }).kind, 'intent');
  // La fila pulsada en WhatsApp llega en `reply` (columna JSON): se reconoce por su id aunque el texto no coincida.
  const tap = { text: 'otra cosa', reply: JSON.stringify({ kind: 'list', id: 'l:r6', title: 'Felinos salvajes' }) };
  assert.equal(kind(tap).option.id, 'r6');
  // Una fila de OTRA lista (otro paso) no cuenta.
  assert.equal(kind({ text: 'otra cosa', reply: { kind: 'list', id: 'zz:r6' } }).kind, 'detour');
  input(s, env, kind(tap));
  assert.equal(s.vars.curso_elegido, 'Felinos salvajes');
  assert.equal(f.sent.at(-1).text, 'Elegiste Felinos salvajes');
});

test('lista con «repetir las opciones»: se vuelve a ofrecer como texto numerado, nunca como botones', () => {
  const graph = graphOf([['l', 'list', sixRows({ onUnexpected: 'repeat' })]], [['n1', 'next', 'l']]);
  const f = fakeIo();
  const env = makeEnv({ graph, settings: { fallbackText: 'Elige una opción.' }, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  input(s, env, route(s, env, { text: 'mmm' }, classify));
  const again = f.sent.at(-1);
  assert.equal(again.buttons, undefined);
  assert.match(again.text, /^Elige una opción\.\n\n1\. Aves de corral\n2\. Aves exóticas\n3\. Cachorros/);
});

test('botones: «guardar la opción elegida» deja el texto del botón en la variable', () => {
  const graph = graphOf(
    [
      [
        'b',
        'buttons',
        {
          text: '¿Horario?',
          options: [
            { id: 'm', label: 'Mañana', do: { type: 'goto' } },
            { id: 't', label: 'Tarde', do: { type: 'goto' } },
          ],
          saveAs: 'horario',
        },
      ],
      ['e', 'end', { text: 'Anotado: {{var.horario}}' }],
    ],
    [
      ['n1', 'next', 'b'],
      ['b', 'opt:t', 'e'],
    ],
  );
  const f = fakeIo();
  const env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  input(s, env, route(s, env, { text: '2' }, classify));
  assert.equal(s.vars.horario, 'Tarde');
  assert.equal(f.sent.at(-1).text, 'Anotado: Tarde');
});

test('archivos: el motor pide el archivo a su puerta de salida; si no está, no manda otra cosa y pasa a una persona', () => {
  const graph = graphOf(
    [
      [
        'm',
        'message',
        {
          parts: [
            { kind: 'text', text: 'Te comparto el temario' },
            { kind: 'media', fileId: 'f1', caption: 'Temario de {{curso}}' },
          ],
        },
      ],
      [
        'b',
        'buttons',
        {
          header: { kind: 'media', fileId: 'f2' },
          text: '¿Te sirve?',
          options: [{ id: 'si', label: 'Sí', do: { type: 'goto' } }],
        },
      ],
    ],
    [
      ['n1', 'next', 'm'],
      ['m', 'next', 'b'],
    ],
  );
  const files = {
    f1: { id: 'f1', name: 'temario.pdf', mime: 'application/pdf' },
    f2: { id: 'f2', name: 'flyer.png', mime: 'image/png' },
  };
  let f = fakeIo({ file: id => files[id] || { reason: 'No está' } });
  let env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  let s = session(env);
  advance(s, env);
  assert.equal(s.state, 'waiting');
  assert.deepEqual(f.sent[1].file, files.f1);
  assert.equal(f.sent[1].text, 'Temario de Aves');
  assert.deepEqual(f.sent[2].file, files.f2);
  // De otra marca (la puerta de salida no lo encuentra): el mensaje se corta ahí y pasa a una persona con aviso.
  f = fakeIo({ file: () => ({ reason: 'El archivo ya no está en la biblioteca de la marca' }) });
  env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  s = session(env);
  const finals = advance(s, env);
  assert.equal(s.outcome, 'handoff');
  assert.deepEqual(finals.handoff, { to: 'queue', notice: true });
  assert.equal(f.sent.length, 1, 'sólo salió el texto anterior al archivo');
  assert.ok(f.logs.some(([event, , , detail]) => event === 'error' && /biblioteca de la marca/.test(detail)));
});

test('plantilla: sale con la ventana cerrada, puede esperar sus botones y sin plantilla válida no manda nada', () => {
  const graph = graphOf(
    [
      ['t', 'template', { waTemplateId: 'w1', wait: true, buttons: ['Sí, quiero', 'No, gracias'] }],
      ['y', 'end', { text: 'Genial' }],
    ],
    [
      ['n1', 'next', 't'],
      ['t', 'opt:1', 'y'],
    ],
  );
  const template = {
    name: 'oferta',
    text: 'Hola Ana, tenemos lugar.',
    category: 'marketing',
    template: {},
    buttons: ['Sí, quiero', 'No, gracias'],
  };
  let f = fakeIo({ windowOpen: () => false, template: () => template });
  let env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  let s = session(env);
  advance(s, env);
  assert.equal(s.state, 'waiting', 'la ventana cerrada no detiene a la plantilla');
  assert.equal(f.sent[0].template, template);
  assert.deepEqual(
    s.waiting.options.map(o => o.label),
    ['Sí, quiero', 'No, gracias'],
  );
  assert.equal(route(s, env, { text: 'Sí, quiero' }, classify).port, 'opt:1');
  // Sin plantilla aprobada (o sin número real): termina y pasa a una persona; nada sale en su lugar.
  f = fakeIo({ template: () => ({ reason: 'Las plantillas de WhatsApp sólo salen por un número real' }) });
  env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  s = session(env);
  advance(s, env);
  assert.equal(s.outcome, 'handoff');
  assert.equal(f.sent.length, 0);
});

test('respuestas de una Pregunta: formatos que se aceptan y valor que se guarda', () => {
  assert.equal(checkAnswer({ type: 'email' }, ' Ana@Example.com '), 'ana@example.com');
  assert.equal(checkAnswer({ type: 'email' }, 'no-es-correo'), null);
  assert.equal(checkAnswer({ type: 'phone' }, '55 1234 5678'), '5512345678');
  assert.equal(checkAnswer({ type: 'phone' }, '123'), null);
  assert.equal(checkAnswer({ type: 'date' }, '31/12/2026'), '2026-12-31');
  assert.equal(checkAnswer({ type: 'date' }, '31/02/2026'), null);
  assert.equal(checkAnswer({ type: 'time' }, '9:30'), '09:30');
  assert.equal(checkAnswer({ type: 'datetime' }, '2026-12-01 18:05'), '2026-12-01 18:05');
  assert.equal(checkAnswer({ type: 'number', min: 1, max: 10 }, '3,5'), '3.5');
  assert.equal(checkAnswer({ type: 'number', min: 1, max: 10 }, '11'), null);
  assert.equal(checkAnswer({ type: 'text', min: 3 }, 'ok'), null);
  assert.equal(checkAnswer({ type: 'regex', pattern: '^[A-Z]{3}\\d{2}$' }, 'ABC12'), 'ABC12');
  // Aunque llegara al motor, una expresión no segura no se evalúa: no coincide y no lanza.
  const started = Date.now();
  assert.equal(checkAnswer({ type: 'regex', pattern: '(a+)+$' }, 'a'.repeat(5000) + '!'), null);
  assert.ok(Date.now() - started < 1000);
  assert.equal(safePattern('(.*)*'), null);
  assert.equal(safePattern('a'.repeat(121)), null);
  assert.equal(safePattern('(sin cerrar'), null);
  assert.ok(safePattern('^\\d{5}$'));
  assert.equal(checkAnswer({ type: 'text' }, '   '), null);
});

test('un recorrido avanza hasta los botones y cada mensaje de la persona se clasifica como en el diseño', () => {
  const graph = graphOf(
    [
      [
        'a',
        'message',
        { parts: [{ kind: 'text', text: 'Hola, {{nombre}}. {{contacto.ciudad}} · {{var.x|sin dato}}' }] },
      ],
      [
        'b',
        'buttons',
        {
          text: '¿Seguimos?',
          options: [
            { id: 'si', label: 'Sí, me interesa', do: { type: 'goto' } },
            { id: 'pr', label: 'Ver el precio', do: { type: 'intent', intent: 'price', stay: true } },
          ],
        },
      ],
      ['c', 'end', { text: 'Listo' }],
    ],
    [
      ['n1', 'next', 'a'],
      ['a', 'next', 'b'],
      ['b', 'opt:si', 'c'],
    ],
  );
  const f = fakeIo();
  const env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  assert.equal(s.state, 'waiting');
  assert.equal(f.sent[0].text, 'Hola, Ana. Puebla · sin dato');
  assert.deepEqual(f.sent[1].buttons, ['Sí, me interesa', 'Ver el precio']);
  assert.deepEqual(
    f.schedules.map(([k]) => k),
    ['timeout'],
  );
  assert.equal(f.schedules[0][1], NOW + 1440 * 60_000);
  const kind = text => route(s, env, { text }, classify).kind;
  assert.equal(kind('sí, ME interesa'), 'consume');
  assert.equal(kind('1'), 'consume');
  assert.equal(kind('2'), 'intent');
  assert.equal(kind('quiero hablar con un asesor'), 'interrupt');
  assert.equal(kind('qué onda'), 'detour');
  const later = makeEnv({ graph, settings: {}, io: f.io, now: NOW + 1441 * 60_000 });
  assert.equal(route(s, later, { text: '1' }, classify).kind, 'expired');
  input(s, env, route(s, env, { text: '1' }, classify));
  assert.equal(s.state, 'ended');
  assert.equal(s.outcome, 'completed');
  assert.equal(f.sent.at(-1).text, 'Listo');
});

test('pregunta: error y otro intento, luego la respuesta queda en la variable y la condición la lee', () => {
  const when = {
    mode: 'all',
    groups: [{ mode: 'all', items: [{ f: 'attr', key: 'var.correo', op: 'contains', value: 'example' }] }],
  };
  const tagged = { mode: 'all', groups: [{ mode: 'all', items: [{ f: 'tag', op: 'has', tagId: 't1' }] }] };
  const graph = graphOf(
    [
      [
        'q',
        'question',
        { text: '¿Tu correo?', answer: { type: 'email' }, saveTo: { kind: 'var', name: 'correo' }, attempts: 2 },
      ],
      [
        'k',
        'condition',
        {
          cases: [
            { id: 'c1', label: 'Ejemplo', when },
            { id: 'c2', label: 'Etiqueta', when: tagged },
          ],
        },
      ],
      ['y', 'end', { text: 'Sí: {{var.correo}}' }],
      ['n', 'end', { text: 'No' }],
    ],
    [
      ['n1', 'next', 'q'],
      ['q', 'next', 'k'],
      ['k', 'case:c1', 'y'],
      ['k', 'else', 'n'],
    ],
  );
  const f = fakeIo();
  const env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  const s = session(env);
  advance(s, env);
  input(s, env, route(s, env, { text: 'no-es-correo' }, classify));
  assert.equal(s.state, 'waiting');
  assert.equal(f.sent.at(-1).text, 'No te entendí.');
  input(s, env, route(s, env, { text: 'ana@example.com' }, classify));
  assert.equal(s.outcome, 'completed');
  assert.equal(s.vars.correo, 'ana@example.com');
  assert.equal(f.sent.at(-1).text, 'Sí: ana@example.com');
});

test('sin bucles: un ciclo sin espera se detiene y un ciclo con esperas topa en los mensajes sin respuesta', () => {
  // Ciclo sin esperar a la persona (la validación lo impide al publicar; el motor también lo corta).
  const loop = graphOf(
    [
      ['a', 'message', { parts: [{ kind: 'text', text: 'Otra vez' }] }],
      ['b', 'condition', { cases: [] }],
    ],
    [
      ['n1', 'next', 'a'],
      ['a', 'next', 'b'],
      ['b', 'else', 'a'],
    ],
  );
  let f = fakeIo();
  let env = makeEnv({ graph: loop, settings: {}, io: f.io, now: NOW });
  let s = session(env);
  const finals = advance(s, env);
  assert.equal(s.outcome, 'error');
  assert.equal(f.sent.length, 1);
  assert.deepEqual(finals.handoff, { to: 'queue', notice: true });
  assert.ok(f.logs.some(([event, , , detail]) => event === 'error' && /sin esperar/.test(detail)));

  // Ciclo con una espera: cada despertar manda un mensaje; al pasar el tope de mensajes sin respuesta, termina.
  const slow = graphOf(
    [
      ['a', 'message', { parts: [{ kind: 'text', text: 'Recordatorio' }] }],
      ['d', 'delay', { seconds: 5 }],
    ],
    [
      ['n1', 'next', 'a'],
      ['a', 'next', 'd'],
      ['d', 'next', 'a'],
    ],
  );
  f = fakeIo();
  env = makeEnv({ graph: slow, settings: {}, io: f.io, now: NOW });
  s = session(env);
  advance(s, env);
  for (let i = 0; i < 40 && s.state !== 'ended'; i += 1) {
    assert.equal(s.state, 'delayed');
    s.nodeId = env.target(s.nodeId, 'next');
    s.state = 'running';
    advance(s, env);
  }
  assert.equal(s.outcome, 'error');
  assert.equal(f.sent.length, CAPS.unanswered);
});

test('el motor se detiene solo: ventana cerrada antes de hablar y una persona que tomó el chat', () => {
  const graph = graphOf([['a', 'message', { parts: [{ kind: 'text', text: 'Hola' }] }]], [['n1', 'next', 'a']]);
  let f = fakeIo({ windowOpen: () => false });
  let env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  let s = session(env);
  advance(s, env);
  assert.equal(s.outcome, 'window_closed');
  assert.equal(f.sent.length, 0);
  f = fakeIo({ stop: () => 'human_takeover' });
  env = makeEnv({ graph, settings: {}, io: f.io, now: NOW });
  s = session(env);
  advance(s, env);
  assert.equal(s.outcome, 'human_takeover');
  assert.equal(f.sent.length, 0);
});

// Flyer del curso en los pasos de catálogo (docs/PLAN_MENSAJES_AMABLES.md, «Flyer del curso»): precio, temario y fechas
// pueden adjuntar la imagen del curso; el motor se la pide al catálogo sólo cuando el paso lo tiene encendido.
test('catálogo: precio, temario y fechas adjuntan el flyer cuando el paso lo pide', () => {
  const stubCopy = {
    ...copy,
    invalidAnswer: '.',
    price: () => 'precio',
    priceBody: () => 'precio',
    syllabus: () => 'temario',
    syllabusBody: () => 'temario',
    scheduleBody: () => 'fechas',
    seats: () => '',
  };
  const run = (type, data) => {
    const calls = [];
    const f = fakeIo({
      copy: stubCopy,
      catalogue: (kind, opts = {}) => {
        calls.push([kind, Boolean(opts.flyer)]);
        return { ctx: {}, prepared: { text: 'x', flyerSnapshot: opts.flyer ? { img: true } : null } };
      },
    });
    const env = makeEnv({
      graph: graphOf([['c', type, data]], [['n1', 'next', 'c']]),
      settings: {},
      io: f.io,
      now: NOW,
    });
    advance(session(env), env);
    return { calls, last: f.sent.at(-1) };
  };
  for (const [type, data] of [
    ['price', { body: 'data', templateId: '', flyer: true }],
    ['syllabus', { body: 'data', flyer: true }],
    ['schedule', { seats: false, sessions: false, flyer: true }],
  ]) {
    const { calls, last } = run(type, data);
    assert.deepEqual(calls, [[type, true]], `${type}: le pide el flyer al catálogo`);
    assert.ok(last?.prepared?.flyerSnapshot, `${type}: el mensaje lleva el flyer`);
  }
  // Apagado (por omisión): no pide el flyer y el mensaje sale sin imagen.
  const off = run('syllabus', { body: 'data', flyer: false });
  assert.deepEqual(off.calls, [['syllabus', false]]);
  assert.equal(off.last.prepared.flyerSnapshot, null, 'sin flyer: sólo texto');
});

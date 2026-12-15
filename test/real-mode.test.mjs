// Modo real por marca (docs/PLAN_MODO_REAL.md): apagado, todo igual que hoy; encendido, ningún texto armado por el sistema
// dice que es una prueba y la página de pago no ofrece ni acepta métodos simulados; sólo el equipo con permiso marca
// pagado un pedido, con cómo y con qué referencia; otra marca sigue en laboratorio; el interruptor pide administración,
// revisión y confirmación; la migración se aplica sobre una base ya publicada. Todos los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/database.mjs';
import { NAMED, migrate } from '../server/migrations/index.mjs';
import { defineRegistry } from '../server/migrations/named.mjs';
import * as copy from '../server/reply-copy.mjs';
import { LAB_WORDING, forBrand, isRealBrand, realText } from '../server/lib/real-mode.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const MIGRATION = 'real-mode/0001-brand-real-mode';
// Más amplio que LAB_WORDING (que es lo que el modo real quita): cualquier rastro de laboratorio en un texto para el cliente.
const LAB = /de prueba|de ejemplo|simulad|de práctica|laboratorio|no se cobra|cobros? reales?|ningún cobro/i;
const clean = (text, what) => assert.doesNotMatch(String(text), LAB, what + ':\n' + text);

// Contexto de catálogo inventado, sin palabras de laboratorio, para armar cada texto fijo del asistente.
const ctx = {
  course: { title: 'Nutrición de aves', welcome: 'Hola, {{nombre}}. Te cuento de {{curso}}.', syllabus: 'Uno\nDos' },
  edition: {
    name: 'Edición de diciembre',
    starts_at: Date.UTC(2026, 11, 2, 1, 0),
    timezone: 'America/Mexico_City',
    instructor: 'Dra. Paz',
    modality: 'online',
    currency: 'MXN',
    available_seats: 4,
  },
  brand: { name: 'Marca Uno' },
  priceCents: 189000,
  currency: 'MXN',
  promotion: { name: 'Preventa', ends_at: Date.UTC(2026, 10, 30, 6) },
  dateLabel: '',
};
const ORDER = {
  reference: 'TC-ABC123',
  course: 'Nutrición de aves',
  edition: 'Edición de diciembre',
  amount: '$1,890.00',
  link: 'https://crm.example.test/?pay=1',
  until: '30 nov 2026',
};
// Cada exportación de texto de reply-copy con sus argumentos. Una exportación nueva sin entrada aquí hace fallar la prueba:
// así nadie añade un texto sin comprobar su versión real.
const TEXTS = {
  LAB_NOTE: () => copy.LAB_NOTE,
  card: () =>
    copy.card(ctx) +
    '\n' +
    copy.card({
      ...ctx,
      regularPriceCents: 250000,
      sessions: [{ starts_at: ctx.edition.starts_at, duration_min: 90 }],
      style: { emojis: true, tone: 'vendedor' },
    }) +
    '\n' +
    copy.price({ ...ctx, regularPriceCents: 250000, style: { emojis: true, tone: 'vendedor' } }),
  welcome: () => copy.welcome(ctx, 'Ana Ruiz'),
  priceBody: () => copy.priceBody(ctx),
  price: () => copy.price(ctx),
  repeatPrice: () => copy.repeatPrice(ctx),
  syllabusBody: () => copy.syllabusBody(ctx),
  syllabus: () => copy.syllabus(ctx),
  // tono vendedor (PLAN_MENSAJES_VENDEDORA.md): ayudantes puros y la ficha completa con sesiones, promoción y cupo
  seller: () => String(copy.seller({ style: { tone: 'vendedor' } })),
  sessionLines: () =>
    copy.sessionLines({ ...ctx, sessions: [{ starts_at: ctx.edition.starts_at, duration_min: 90 }] }).join('\n'),
  urgency: () => copy.urgency({ ...ctx, style: { emojis: true, tone: 'vendedor' } }),
  scheduleBody: () => copy.scheduleBody(ctx),
  schedule: () => copy.schedule(ctx),
  several: () => copy.several(['a', 'b'], { price: true }) + '\n' + copy.several(['a']),
  enrollWithOrder: () => copy.enrollWithOrder(ctx, 'Ana'),
  orderReminder: () => copy.orderReminder(),
  enrollWithAdvisor: () =>
    copy.enrollWithAdvisor(ctx, 'Ana') + '\n' + copy.enrollWithAdvisor(ctx, 'Ana', { image: true }),
  paymentMethods: () => copy.paymentMethods(ctx) + '\n' + copy.paymentMethods({ ...ctx, style: { emojis: false } }),
  paymentWithAdvisor: () => copy.paymentWithAdvisor() + '\n' + copy.paymentWithAdvisor({ image: true }),
  thanks: () => copy.thanks('Ana'),
  thanksAgain: () => copy.thanksAgain,
  affirm: () => copy.affirm(ctx),
  decline: () => copy.decline('Ana'),
  later: () => copy.later('Ana'),
  bye: () => copy.bye('Ana'),
  help: () => copy.help(ctx),
  menu: () => copy.menu(ctx),
  identity: () => copy.identity(ctx),
  seats: () =>
    [4, 30, 0, null].map(n => copy.seats({ ...ctx, edition: { ...ctx.edition, available_seats: n } })).join('\n'),
  courses: () => copy.courses(ctx, ['Otro curso']) + '\n' + copy.courses(ctx, []),
  chooseCourse: () =>
    copy.chooseCourse('Marca Uno', ['A', 'B']) + copy.chooseCourse('Marca Uno', ['A'], { again: true }),
  courseMenu: () => copy.courseMenu(ctx, ['A', 'B']),
  whichCourse: () => copy.whichCourse(['A', 'B']),
  areaQuestion: () => copy.areaQuestion('Marca Uno') + copy.areaQuestion('Marca Uno', { again: true }),
  chooseArea: () => copy.chooseArea('Marca Uno', [{ name: 'Mascotas', count: 2 }], 3),
  areaIntro: () => copy.areaIntro('Mascotas', 2, ctx),
  areaCourses: () => copy.areaCourses('Mascotas', ['A', 'B'], ctx),
  areaCarousel: () => copy.areaCarousel('Mascotas', 2, ctx),
  areaList: () => copy.areaList('Mascotas', 2, ctx),
  switchBlocked: () => copy.switchBlocked(ctx, 'Otro'),
  objection: () =>
    copy.objection(ctx) + '\n' + copy.objection(ctx, { sessions: 8, installments: 'Puedes apartar con la mitad.' }),
  thinking: () =>
    copy.thinking(ctx, 'Ana') +
    '\n' +
    copy.thinking(ctx, 'Ana', { seats: 3 }) +
    '\n' +
    copy.thinking({ ...ctx, promotion: null, edition: { ...ctx.edition, starts_at: null } }, 'Ana'),
  fallback: () => copy.fallback(ctx),
  stuck: () => copy.stuck(ctx),
  oneMoment: () => copy.oneMoment,
  offerHuman: () => copy.offerHuman,
  escalate: () => copy.escalate,
  human: () => copy.human('Ana'),
  unsupportedMedia: () => copy.unsupportedMedia('audios'),
  unreadableMessage: () => copy.unreadableMessage,
  optOutHint: () => copy.optOutHint,
  membership: () =>
    ['later', 'price', 'time', 'recording', 'courses', 'bought']
      .map(moment =>
        copy.membership(
          ctx,
          {
            name: 'Club Ejemplo',
            url: 'https://club.example.test',
            summary: 'Nuestra plataforma con cursos grabados',
            monthly_cents: 19900,
            annual_cents: 189900,
            currency: 'MXN',
            includes: 'Cursos grabados\nConstancia digital',
            live_discount_pct: 20,
            trial: 'Registro gratis con un curso para empezar',
          },
          moment,
        ),
      )
      .join('\n'),
  audioUnclear: () => copy.audioUnclear('Ana') + copy.audioUnclear(null),
  refund: () => copy.refund('Ana'),
  unavailable: () => copy.unavailable('Sin cupo'),
  orderLink: () => copy.orderLink(ORDER) + '\n' + copy.orderLink({ ...ORDER, coupon: ' Incluye tu cupón X.' }),
  realOrderLink: () =>
    copy.realOrderLink(ORDER) +
    '\n' +
    copy.realOrderLink({ ...ORDER, withImage: true, coupon: ' Incluye tu cupón X.' }, { style: { emojis: false } }),
  paymentConfirmed: () =>
    copy.paymentConfirmed({ name: 'Ana', ...ORDER }) +
    copy.paymentConfirmed({ name: 'Ana', ...ORDER, perSession: true }),
  REAL_PAYMENT_METHODS: () => copy.REAL_PAYMENT_METHODS,
  // respuestas de venta y posventa (docs/PLAN_RESPUESTAS_DE_VENTA.md)
  paidAck: () => ['review', 'pending', null].map(status => copy.paidAck({ reference: 'TC-ABC123', status })).join('\n'),
  payStatus: () =>
    ['paid', 'review', 'pending', 'none']
      .map(s => copy.payStatus(s, { reference: 'TC-ABC123', course: 'Nutrición de aves', edition: 'Diciembre' }))
      .join('\n'),
  payLater: () =>
    copy.payLater('Ana', { reference: 'TC-ABC123', until: '30 nov 2026', hold: true }) +
    copy.payLater('Ana') +
    copy.payLater('Ana', { canOrder: false }),
  paymentAdvisor: () =>
    ['invoice', 'installments', 'group', 'account', 'discount'].map(k => copy.paymentAdvisor(k)).join('\n') +
    '\n' +
    copy.paymentAdvisor('account', { image: true }),
  noPromotion: () =>
    copy.noPromotion({ ...ctx, promotion: null }) +
    copy.noPromotion({ ...ctx, promotion: null }, { enrolled: true, coupons: true }),
  enrollmentCheck: () => copy.enrollmentCheck(ctx),
  payLinkProblem: () => copy.payLinkProblem('Ana'),
  notArrived: () => copy.notArrived('Ana'),
  accessLimit: () => copy.accessLimit,
  accessChanged: () => copy.accessChanged,
  validity: () => copy.validity(ctx, 'Emisor Uno') + copy.validity(ctx),
  certDataThanks: () =>
    copy.certDataThanks('Ana', { name: 'ANA RUIZ', email: 'a@b.test', phone: '5512345678' }) +
    copy.certDataThanks('Ana', { name: 'ANA RUIZ' }, { order: true }) +
    copy.certDataThanks('Ana', { email: 'a@b.test' }, { enrolled: true }),
  certDataAsk: () => copy.certDataAsk(ctx) + copy.certDataAsk({ ...ctx, style: { emojis: false } }),
  accessResend: () => copy.accessResend('Ana', 'Enlace: https://clases.example.test/x'),
  accessPending: () => copy.accessPending,
  accessProblem: () => copy.accessProblem('Ana'),
  accessAfterPayment: () =>
    copy.accessAfterPayment('TC-ABC123', 'review') + copy.accessAfterPayment('TC-ABC123', 'pending'),
  accessUnknown: () => copy.accessUnknown,
  waitingAck: () => copy.waitingAck('Ana') + copy.waitingAck('Ana', { reference: 'TC-ABC123', review: true }),
  thanksEnrolled: () => copy.thanksEnrolled('Ana'),
  deadline: () => copy.deadline(ctx),
  nextEdition: () => copy.nextEdition(ctx),
  priceMeanwhile: () => copy.priceMeanwhile(ctx),
  pairPrice: () => copy.pairPrice(ctx, 'Desde 3 personas hay descuento.'),
  currencyNote: () => copy.currencyNote(ctx, 'Desde fuera de México se paga por PayPal.'),
  notifyNext: () => copy.notifyNext(ctx, 'Ana'),
  abroad: () => copy.abroad(ctx, ['Colombia', 'America/Bogota']),
  timeObjection: () => copy.timeObjection(ctx, 'Cada sesión se graba.') + copy.timeObjection(ctx),
  certificateIncluded: () => copy.certificateIncluded(ctx, 'Incluye las sesiones y el certificado.'),
  enrolledSchedule: () => copy.enrolledSchedule(ctx) + copy.enrolledSchedule(ctx, { enrolled: true }),
  enrolledNext: () => copy.enrolledNext(ctx, { greet: true }) + copy.enrolledNext(ctx, { enrolled: true }),
  totalHours: () => copy.totalHours({ ...ctx, sessions: [{ duration_min: 120 }, { duration_min: 120 }] }),
  groupSize: () => copy.groupSize({ ...ctx, edition: { ...ctx.edition, capacity: 30 } }),
  durationExtra: () => copy.durationExtra({ ...ctx, edition: { ...ctx.edition, ends_at: Date.UTC(2026, 11, 5) } }, 4),
  durationBody: () => copy.durationBody(ctx, 3),
  duration: () => copy.duration(ctx),
  seatsCapacity: () => copy.seatsCapacity({ ...ctx, edition: { ...ctx.edition, capacity: 30 } }),
  recommend: () =>
    copy.recommend(ctx, [{ title: 'Otro curso', start: 'lunes', price: '$500.00 MXN' }]) +
    copy.recommend(ctx, [{ title: 'Otro curso', start: null, price: '$500.00 MXN' }], { multi: true }),
  askTopic: () => copy.askTopic(ctx),
  jobs: () => copy.jobs(ctx),
  promoUntil: () => copy.promoUntil(ctx) + copy.promoUntil({ ...ctx, promotion: null }),
  payUntil: () =>
    copy.payUntil({ reference: 'TC-ABC123', until: '30 nov 2026' }) + copy.payUntil() + copy.payUntil({ ctx }),
  alreadyEnrolled: () => copy.alreadyEnrolled(ctx) + copy.alreadyEnrolled(ctx, { advisor: true }),
  orderFailed: () => copy.orderFailed,
  noTopicMatch: () => copy.noTopicMatch(ctx, ['Otro curso']) + copy.noTopicMatch(ctx, []),
  noOpening: () => copy.noOpening(ctx, ['Curso sin fecha'], ['Otro curso']),
  compare: () =>
    copy.compare(
      ctx,
      { title: 'Uno', instructor: 'Dra. Ana', start: 'lunes', price: '$100.00 MXN', sessions: 4, topics: ['Tema'] },
      { title: 'Dos', instructor: '', start: null, price: '$200.00 MXN', sessions: 0, topics: [] },
    ),
  priceWithout: () => copy.priceWithout(ctx),
  certDataNoOrder: () => copy.certDataNoOrder,
  BUTTONS_PROMPT: () => copy.BUTTONS_PROMPT,
  afterPay: () => copy.afterPay(ctx, 'Ana'),
  teacher: () => copy.teacher(ctx) + copy.teacher({ ...ctx, edition: { ...ctx.edition, instructor: null } }),
  recap: () =>
    ['info', 'order', 'review', 'enrolled']
      .map(state => copy.recap(ctx, 'Ana', { state, reference: 'TC-ABC123' }))
      .join(''),
};
const NOT_TEXT = [
  'firstName',
  'noHour',
  'startText',
  'whenText',
  'zoneWords',
  'priceText',
  'facts',
  'LAB_SWAPS',
  'lastDay',
  'withoutAdvisorOffer',
  'withoutEnrollInvite',
];

test('textos fijos del asistente: en modo real ninguno dice prueba, ejemplo ni simulado; el precio y la fecha siguen', () => {
  assert.deepEqual(
    Object.keys(copy)
      .filter(k => !NOT_TEXT.includes(k))
      .sort(),
    Object.keys(TEXTS).sort(),
    'cada texto de reply-copy tiene su comprobación en modo real',
  );
  for (const [name, build] of Object.entries(TEXTS)) {
    const lab = build(),
      real = realText(lab);
    clean(real, name);
    // el aviso suelto desaparece; todo lo demás conserva su contenido
    if (name === 'LAB_NOTE') assert.equal(real, '');
    else assert.ok(real.trim().length > 0, name + ' no queda vacío');
  }
  // el dato del catálogo no se toca
  assert.match(realText(copy.price(ctx)), /\$1,890\.00 MXN con la promoción «Preventa»/);
  assert.match(realText(copy.welcome(ctx, 'Ana')), /Inicio: martes, 1 de diciembre de 2026/);
  assert.match(realText(copy.orderLink(ORDER)), /Cómo pagar: https:\/\/crm\.example\.test\/\?pay=1/);
  assert.equal(realText(copy.paymentMethods({ ...ctx, style: { emojis: false } })), copy.REAL_PAYMENT_METHODS);
  assert.doesNotMatch(copy.REAL_PAYMENT_METHODS, /tarjeta|OXXO/i, 'en modo real no se ofrecen métodos simulados');
  // un curso real que se llama «laboratorio» o habla de práctica simulada no pierde su nombre
  assert.equal(
    realText('Bioseguridad en el laboratorio · práctica simulada con casos'),
    'Bioseguridad en el laboratorio · práctica simulada con casos',
  );
  // y el laboratorio no cambia: los textos siguen diciendo que es una prueba
  assert.match(copy.welcome(ctx, 'Ana'), /Chat de prueba: los precios y las fechas son de ejemplo\./);
});

// Recorrido de los archivos que arman mensajes para el cliente: cada cadena con palabras de laboratorio debe quedar limpia
// en modo real, salvo las que nunca llegan a un cliente por un mensaje (anotadas con su motivo).
const CUSTOMER_FILES = [
  'server/reply-copy.mjs',
  'server/replies.mjs',
  'server/payments.mjs',
  'server/catalogue.mjs',
  'server/catalogue-schema.mjs',
  'server/replies-schema.mjs',
  'server/content.mjs',
  'server/content-schema.mjs',
  'server/certificates.mjs',
  'server/surveys.mjs',
  'server/coordination.mjs',
  'server/flows.mjs',
  'server/flows-schema.mjs',
  'server/quickreplies.mjs',
  'server/scheduled.mjs',
  'server/appointments.mjs',
  'server/whatsapp.mjs',
  'server/campaigns.mjs',
  'server/service-hours.mjs',
];
const NOT_FOR_CUSTOMERS = [
  ['simulada', 'estado interno de la prelectura del comprobante (lo ve el equipo)'],
  ['no acepta pagos del proveedor simulado', 'resultado de un webhook en la bitácora de conectores'],
  ['Cliente de prueba', 'nombre de ejemplo en la vista previa de una plantilla (lo ve el equipo)'],
  [
    'meet.simulado',
    'enlace del calendario simulado: en una marca real no se genera ni sale en el recordatorio (real-mode-surfaces)',
  ],
];
test('recorrido de las cadenas de los archivos que hablan con el cliente', async () => {
  const left = [];
  for (const file of CUSTOMER_FILES) {
    const source = (await readFile(file, 'utf8'))
      .split('\n')
      .filter(line => !/^\s*(\/\/|\*)/.test(line))
      .join('\n');
    for (const literal of source.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || []) {
      const s = literal
        .slice(1, -1)
        .replace(/\$\{[^}]*\}/g, 'X')
        .replace(/\\n/g, '\n');
      if (!LAB.test(s) || !LAB.test(realText(s))) continue;
      if (!NOT_FOR_CUSTOMERS.some(([needle]) => s.includes(needle))) left.push(file + ': ' + s.slice(0, 120));
    }
  }
  assert.deepEqual(left, [], 'cadenas que seguirían diciendo «prueba» a un cliente real');
});

test('migración real-mode/0001: sobre una base ya publicada, todas las marcas quedan en laboratorio', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-modo-real-mig-'));
  const db = openDatabase(dir);
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  migrate(db, { backup: false, registry: defineRegistry(NAMED.filter(m => !m.name.startsWith('real-mode/'))) });
  const brands = db.prepare('SELECT id FROM brands ORDER BY id').all();
  assert.ok(brands.length >= 2);
  assert.equal(isRealBrand(db, 'globalvet'), false, 'sin la tabla, la marca sigue en laboratorio');
  assert.deepEqual(migrate(db, { backup: false }).applied, [MIGRATION, 'real-mode/0002-payment-image']);
  assertSchemaCurrent(db);
  assert.ok(
    db
      .prepare('PRAGMA table_info(brand_real_mode)')
      .all()
      .some(c => c.name === 'payment_image_file_id'),
    'la imagen «Datos de pago» por marca (NULL = sin imagen)',
  );
  assert.equal(db.prepare('SELECT count(*) n FROM brand_real_mode').get().n, 0);
  for (const { id } of brands) assert.equal(isRealBrand(db, id), false);
  assert.equal(forBrand(db, 'globalvet', copy.price(ctx)), copy.price(ctx), 'apagado: el texto no cambia');
  assert.throws(() => db.prepare("INSERT INTO brand_real_mode(brand_id,enabled) VALUES('globalvet',2)").run(), /CHECK/);
  db.prepare("INSERT INTO brand_real_mode(brand_id,enabled,revision) VALUES('globalvet',1,1)").run();
  assert.equal(isRealBrand(db, 'globalvet'), true);
  assert.equal(isRealBrand(db, 'odonteck'), false);
  assert.doesNotMatch(forBrand(db, 'globalvet', copy.price(ctx)), LAB_WORDING);
  assert.deepEqual(migrate(db, { backup: false }).applied, [], 'una sola vez');
});

test('modo real de punta a punta: interruptor, respuestas, página de pago, pago registrado por el equipo y otra marca en laboratorio', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-modo-real-'));
  const code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, CONNECTOR_WEBHOOK_SECRET: 'secreto-ensayo' },
  });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const ana = await register('ana', 'Ana Ruiz');
  const luis = await register('luis', 'Luis Mora');
  const agent = await register('asesor-gv', 'Asesor GlobalVet');
  {
    const id = db.prepare("SELECT id FROM users WHERE username='asesor-gv'").get().id;
    db.prepare("UPDATE users SET role='agent' WHERE id=?").run(id);
    db.prepare("INSERT INTO brand_members(user_id,brand_id) VALUES(?,'globalvet')").run(id);
  }
  const adminId = db.prepare("SELECT id FROM users WHERE username='admin'").get().id;
  for (const brand of ['globalvet', 'odonteck'])
    await call(origin, '/api/payments/brands/' + brand, {
      cookie: admin,
      method: 'PATCH',
      body: { enabled: true, linkHours: 48, expectedRevision: 0 },
    });
  const sim = async (brandId, text) =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId, text } })).result.reply;
  const PHRASES = [
    'Hola',
    '¿Cuánto cuesta?',
    '¿Qué temas incluye?',
    '¿Cuándo empieza?',
    '¿Cuáles son las formas de pago?',
    'Quiero inscribirme',
    'Está muy caro',
    '¿Quedan lugares?',
    '¿Qué otros cursos tienen?',
    '¿Eres un bot?',
    'gracias',
    'ayuda',
    '¿Qué temas incluye y cuánto cuesta?',
    '¿Me dan un certificado con validez?',
    '¿dónde me estaciono si voy?',
    'quiero un reembolso',
  ];

  // ---- apagado: todo como hoy (la marca dice que es una prueba y la página ofrece los métodos simulados)
  const before = await call(origin, '/api/real-mode', { cookie: admin });
  const gv0 = before.brands.find(b => b.brandId === 'globalvet');
  assert.equal(gv0.enabled, false);
  assert.equal(gv0.revision, 0);
  assert.ok(gv0.missing.includes('instrucciones de pago'));
  assert.ok(gv0.missing.some(m => /WhatsApp real/.test(m)));
  assert.match(await sim('globalvet', '¿Cuánto cuesta?'), /Precio de ejemplo: este es un chat de prueba/);

  // ---- el interruptor: sólo administración, con revisión y confirmación
  const patch = (cookie, body, expected = 200) =>
    call(origin, '/api/real-mode/brands/globalvet', { cookie, method: 'PATCH', body, expected });
  await call(origin, '/api/real-mode', { cookie: ana, expected: 403 });
  await patch(ana, { enabled: true, expectedRevision: 0, confirm: true }, 403);
  await patch(agent, { enabled: true, expectedRevision: 0, confirm: true }, 403);
  await patch(admin, { enabled: true, confirm: true }, 409);
  await patch(admin, { enabled: true, expectedRevision: 5, confirm: true }, 409);
  assert.equal((await patch(admin, { enabled: true, expectedRevision: 0 }, 400)).code, 'confirm_required');
  await patch(admin, { paymentInstructions: 'Pago de prueba con tarjeta', expectedRevision: 0 }, 400);
  await call(origin, '/api/real-mode/brands/no-existe', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, expectedRevision: 0, confirm: true },
    expected: 404,
  });
  const ref = randomUUID();
  const on = (await patch(admin, { enabled: true, expectedRevision: 0, confirm: true, clientRef: ref })).brand;
  assert.equal(on.enabled, true);
  assert.equal(on.revision, 1);
  assert.equal(on.updatedByName, 'Administración');
  assert.equal(
    (await patch(admin, { enabled: true, expectedRevision: 0, confirm: true, clientRef: ref })).brand.revision,
    1,
    'un reintento con el mismo clientRef no repite el cambio',
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit WHERE action='real_mode.on' AND entity_id='globalvet'").get().n,
    1,
  );
  assert.equal(isRealBrand(db, 'globalvet'), true);
  assert.equal(isRealBrand(db, 'odonteck'), false);

  // ---- respuestas del asistente: ninguna dice prueba en la marca real; la otra marca sigue igual
  for (const text of PHRASES) {
    clean(await sim('globalvet', text), 'GlobalVet en modo real · «' + text + '»');
    const other = await sim('odonteck', text);
    assert.equal(typeof other, 'string');
  }
  assert.match(await sim('odonteck', '¿Cuánto cuesta?'), /Precio de ejemplo: este es un chat de prueba/);
  assert.match(await sim('globalvet', '¿Cuánto cuesta?'), /es de \$449\.00 MXN\./, 'el precio sale del catálogo');
  // En la marca real se cobra por depósito: el cierre del precio no promete un enlace de pago que no llegará.
  {
    const price = await sim('globalvet', '¿Cuánto cuesta?');
    assert.match(price, /te mando los datos para pagar/);
    assert.doesNotMatch(price, /enlace de pago/);
    assert.match(
      await sim('odonteck', '¿Cuánto cuesta?'),
      /te mando tu enlace de pago/,
      'la marca de laboratorio sigue igual',
    );
  }

  // ---- conversación real: bienvenida, preguntas e inscripción con pedido; todos los mensajes del sistema, limpios
  const conv = (
    await call(origin, '/api/conversations', { cookie: ana, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  const auto = () =>
    db
      .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind!='customer' ORDER BY seq")
      .all(conv.id)
      .map(m => m.text);
  for (const text of ['Hola', '¿Cuánto cuesta?', '¿Cuáles son las formas de pago?', 'Quiero inscribirme']) {
    const n = auto().length;
    await call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie: ana,
      body: { text, clientRef: randomUUID() },
      expected: 201,
    });
    await until(() => auto().length > n, 'respuesta a «' + text + '»', { logs: server.logs });
  }
  for (const m of auto()) clean(m, 'mensaje del sistema en la conversación real');
  const order = db.prepare('SELECT * FROM orders WHERE conversation_id=?').get(conv.id);
  assert.equal(order.status, 'pending');
  // en una marca real el cobro habla de depósito y comprobante, no de «Paga aquí» (docs/PLAN_COBRAR_DESDE_EL_CHAT.md)
  assert.match(
    auto().at(-1),
    /Deposita o transfiere con los datos de pago de la marca[\s\S]*Detalle de tu pedido: .*\/\?pay=/,
  );
  assert.doesNotMatch(auto().at(-1), /Paga aquí|Cómo pagar:|tarjeta/i);

  // ---- página de pago: sin métodos simulados; sin instrucciones dice que un asesor dará los datos
  let view = (await call(origin, '/api/payments/orders/' + order.id + '/customer', { cookie: ana })).order;
  assert.equal(view.realMode, true);
  assert.deepEqual(view.methods, []);
  assert.equal(view.paymentInstructions, null);
  await patch(admin, { paymentInstructions: 'Transferencia a la cuenta 0000 de la marca.', expectedRevision: 1 });
  view = (await call(origin, '/api/payments/orders/' + order.id + '/customer', { cookie: ana })).order;
  assert.equal(view.paymentInstructions, 'Transferencia a la cuenta 0000 de la marca.');

  // ---- imagen «Datos de pago» (docs/PLAN_MODO_REAL.md): un archivo de imagen de la biblioteca de ESTA marca; el
  // asistente la adjunta cuando preguntan cómo pagar. Sólo viaja el id: ningún dato de cuenta pasa por el sistema.
  const png = await readFile('public/flyers/globalvet-aves-v1.png');
  const upload = brandId =>
    call(origin, '/api/catalogue/files', {
      cookie: admin,
      body: { brandId, file: { name: 'datos-de-pago.png', type: 'image/png', base64: png.toString('base64') } },
      expected: 201,
    });
  const img = await upload('globalvet'),
    other = await upload('odonteck');
  await patch(admin, { paymentImageFileId: other.id, expectedRevision: 2 }, 400); // de otra marca
  await patch(admin, { paymentImageFileId: 'no-existe', expectedRevision: 2 }, 400);
  await patch(admin, { paymentImageFileId: 123, expectedRevision: 2 }, 400);
  const withImg = (await patch(admin, { paymentImageFileId: img.id, expectedRevision: 2 })).brand;
  assert.equal(withImg.paymentImageFileId, img.id);
  assert.equal(withImg.paymentImageUrl, '/api/library/files/' + img.id);
  assert.ok(
    withImg.paymentImages.some(f => f.id === img.id),
    'la lista para elegir trae la imagen de la marca',
  );
  assert.ok(!withImg.paymentImages.some(f => f.id === other.id), 'y no las de otra marca');
  assert.equal(withImg.revision, 3);
  view = (await call(origin, '/api/payments/orders/' + order.id + '/customer', { cookie: ana })).order;
  assert.equal(view.paymentImageUrl, '/api/library/files/' + img.id, 'la página de pago muestra la imagen');
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit WHERE action='real_mode.payment_image' AND entity_id='globalvet'").get().n,
    1,
  );
  assert.equal(
    (await patch(admin, { paymentImageFileId: img.id, expectedRevision: 3 })).brand.revision,
    3,
    'la misma imagen no cuenta como cambio',
  );
  const simPay = (
    await call(origin, '/api/replies/test', {
      cookie: admin,
      body: { brandId: 'globalvet', text: '¿Cuáles son las formas de pago?' },
    })
  ).result;
  assert.equal(simPay.paymentImageFileId, img.id, 'la simulación anuncia la imagen que acompañará la respuesta');
  {
    const n = auto().length;
    await call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie: ana,
      body: { text: '¿Cuáles son las formas de pago?', clientRef: randomUUID() },
      expected: 201,
    });
    await until(() => auto().length > n, 'respuesta de formas de pago con imagen', { logs: server.logs });
    const last = db
      .prepare(
        "SELECT flyer_course_id,flyer_snapshot FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq DESC LIMIT 1",
      )
      .get(conv.id);
    assert.deepEqual(
      JSON.parse(last.flyer_snapshot),
      { libraryFileId: img.id, file: true },
      'la respuesta lleva la imagen',
    );
    assert.equal(last.flyer_course_id, 'aves');
    for (const m of auto()) clean(m, 'respuesta de pago con imagen en modo real');
  }
  // Una respuesta aprobada del tema pagos también la lleva aunque la pregunta no se reconozca como «cómo pago»
  // («¿aceptan PayPal?» salía sólo con el texto que anuncia la imagen).
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'approved',?,?)",
  ).run(
    randomUUID(),
    'globalvet',
    'payment',
    '¿Aceptan PayPal?',
    '["¿Acepta pagos por paypal?"]',
    'Sí, aceptamos PayPal: te mando la imagen con los datos de pago.',
    Date.now(),
    Date.now(),
  );
  const simPaypal = (
    await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text: 'Aceptan Paypal??' } })
  ).result;
  assert.match(simPaypal.reply, /aceptamos PayPal/, 'contesta con la respuesta aprobada de pagos');
  assert.equal(simPaypal.paymentImageFileId, img.id, 'y la acompaña con la imagen «Datos de pago»');
  // ---- «Cobrar» desde el chat (docs/PLAN_COBRAR_DESDE_EL_CHAT.md): la vista previa trae la imagen y el texto exacto; al
  // reenviar con la imagen, el mensaje la lleva adjunta por su id (como el asistente) y el texto remite a ella; la tarjeta
  // del pedido en el chat trae lo que antes sólo se veía en Pagos, con los permisos de quien mira.
  {
    const pv = await call(origin, '/api/conversations/' + conv.id + '/orders/preview', { cookie: admin });
    assert.equal(pv.realMode, true);
    assert.equal(pv.paymentImage.url, '/api/library/files/' + img.id, 'la ventana sabe que hay imagen «Datos de pago»');
    assert.equal(pv.existing.reference, order.reference, 'con pedido vivo, se reenvía el mismo');
    assert.equal(pv.contactName, 'Ana');
    assert.match(pv.message, /Deposita o transfiere con los datos de la imagen/, 'texto con la imagen');
    assert.match(pv.messageWithoutImage, /datos de pago de la marca/, 'texto sin la imagen');
    assert.match(pv.message, new RegExp('Pedido ' + order.reference), 'el texto es el del pedido vivo');
    clean(pv.message, 'vista previa del cobro en modo real');
    const n = db.prepare('SELECT count(*) n FROM messages WHERE conversation_id=?').get(conv.id).n;
    const resent = await call(origin, '/api/conversations/' + conv.id + '/orders', {
      cookie: admin,
      body: { resend: true, attachImage: true },
    });
    assert.equal(resent.created, false);
    assert.equal(db.prepare('SELECT count(*) n FROM messages WHERE conversation_id=?').get(conv.id).n, n + 1);
    const sent = db
      .prepare(
        "SELECT text,flyer_course_id,flyer_snapshot FROM messages WHERE conversation_id=? AND sender_kind='agent' ORDER BY seq DESC LIMIT 1",
      )
      .get(conv.id);
    assert.deepEqual(
      JSON.parse(sent.flyer_snapshot),
      { libraryFileId: img.id, file: true },
      'el cobro lleva la imagen',
    );
    assert.equal(sent.flyer_course_id, 'aves');
    assert.match(sent.text, /datos de la imagen/);
    assert.doesNotMatch(sent.text, /0000/, 'ningún dato de cuenta pasa al texto');
    clean(sent.text, 'cobro enviado en modo real');
    const card = (await call(origin, '/api/course-access/conversations/' + conv.id, { cookie: admin })).order;
    assert.equal(card.reference, order.reference);
    assert.equal(card.status, 'pending');
    assert.equal(card.planLabel, 'Curso completo');
    assert.equal(card.source, 'bot');
    assert.ok(card.expiresAt > Date.now(), 'la tarjeta dice hasta cuándo vence');
    assert.equal(card.link, '/?pay=' + order.id);
    assert.equal(card.canMarkPaid, true, 'administración puede registrar el pago desde el chat');
    assert.equal(card.canCancel, true);
    const agentCard = (await call(origin, '/api/course-access/conversations/' + conv.id, { cookie: agent })).order;
    assert.equal(agentCard.canMarkPaid, false, 'una persona asesora no registra pagos');
    // sin la imagen (aunque la marca la tenga) el texto no remite a ella
    await call(origin, '/api/conversations/' + conv.id + '/orders', {
      cookie: admin,
      body: { resend: true, attachImage: false },
    });
    const plain = db
      .prepare(
        "SELECT text,flyer_snapshot FROM messages WHERE conversation_id=? AND sender_kind='agent' ORDER BY seq DESC LIMIT 1",
      )
      .get(conv.id);
    assert.equal(plain.flyer_snapshot, 'null');
    assert.match(plain.text, /datos de pago de la marca/);
  }
  assert.equal((await patch(admin, { paymentImageFileId: null, expectedRevision: 3 })).brand.paymentImageFileId, null);
  assert.equal(
    (
      await call(origin, '/api/replies/test', {
        cookie: admin,
        body: { brandId: 'globalvet', text: '¿Cuáles son las formas de pago?' },
      })
    ).result.paymentImageFileId,
    null,
    'sin imagen, la respuesta va sólo en texto',
  );

  // ---- forzar un método simulado: error claro y el pedido sigue pendiente (también por el webhook de ensayo)
  for (const body of [{ method: 'card' }, { method: 'oxxo' }, { method: 'card', outcome: 'approved' }]) {
    const r = await call(origin, '/api/payments/orders/' + order.id + '/pay', { cookie: ana, body, expected: 409 });
    assert.equal(r.code, 'real_mode');
    assert.match(r.error, /no acepta pagos simulados/);
  }
  const hook = await call(origin, '/api/connectors/test', {
    cookie: admin,
    body: { kind: 'payment', order: order.reference, type: 'payment.succeeded', method: 'card' },
  });
  assert.match(hook.response.results[0].result, /^rechazado: la marca atiende clientes reales/);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'pending');
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(order.id).n, 0);

  // ---- materiales del catálogo enviados por el equipo: ni «precio de ejemplo» ni «laboratorio»
  for (const kind of ['price', 'flyer', 'syllabus'])
    await call(origin, '/api/conversations/' + conv.id + '/template', {
      cookie: admin,
      body: { kind, clientRef: randomUUID() },
    });
  // las plantillas aprobadas de la marca (las de demostración dicen «Precio de ejemplo» y «En este laboratorio…»)
  const templates = db
    .prepare(
      "SELECT id FROM content_templates WHERE brand_id='globalvet' AND status='approved' AND (course_id IS NULL OR course_id='aves') AND channel IN ('all','whatsapp') AND edition_id IS NULL",
    )
    .all();
  assert.ok(templates.length >= 5);
  for (const tpl of templates)
    await call(origin, '/api/conversations/' + conv.id + '/template', {
      cookie: admin,
      body: { kind: 'price', templateId: tpl.id, clientRef: randomUUID() },
    });
  for (const m of auto()) clean(m, 'material del catálogo en modo real');
  assert.ok(
    (await call(origin, '/api/real-mode', { cookie: admin })).brands
      .find(b => b.brandId === 'globalvet')
      .labTexts.some(x => x.kind === 'Plantilla'),
    'Preparar marca señala las plantillas propias que todavía avisan de la prueba',
  );
  assert.ok(
    auto().some(m => /El precio de \*.+\* es de \$379\.00 MXN\./.test(m)),
    'el material de precio lleva el precio del catálogo, con el texto del asistente',
  );

  // ---- marcar pagado: sólo con permiso, con cómo y referencia, una sola vez
  const paid = (cookie, body, expected = 200) =>
    call(origin, '/api/real-mode/orders/' + order.id + '/paid', { cookie, body, expected });
  const submitProof = () =>
    call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie: ana,
      expected: 201,
      body: {
        clientRef: randomUUID(),
        text: 'Ya pagué',
        attachment: {
          name: 'deposito.pdf',
          type: 'application/pdf',
          base64: Buffer.from('%PDF-1.4 comprobante de ensayo').toString('base64'),
        },
      },
    });
  const accountant = await register('contabilidad', 'Contabilidad');
  const accountantId = db.prepare("SELECT id FROM users WHERE username='contabilidad'").get().id;
  db.prepare(
    "INSERT INTO roles(id,name,permissions,created_at,updated_at) VALUES('fin-prueba','Contabilidad',?,1,1)",
  ).run(JSON.stringify(['sales.payments.confirm']));
  db.prepare("UPDATE users SET role='agent',team_role_id='fin-prueba' WHERE id=?").run(accountantId);
  db.prepare("INSERT INTO brand_members(user_id,brand_id) VALUES(?,'globalvet')").run(accountantId);
  db.prepare('INSERT INTO finance_access(user_id,can_mark_paid,granted_by,created_at) VALUES(?,0,?,1)').run(
    accountantId,
    adminId,
  );
  await submitProof();
  await submitProof();
  assert.deepEqual(
    db
      .prepare("SELECT user_id FROM notifications WHERE conversation_id=? AND kind='receipt'")
      .all(conv.id)
      .map(r => r.user_id),
    [accountantId],
  );
  assert.equal(
    (await call(origin, '/api/course-access/conversations/' + conv.id, { cookie: accountant })).order.canMarkPaid,
    true,
  );
  const proofs = db.prepare('SELECT * FROM receipts WHERE order_id=?').all(order.id);
  assert.equal(proofs.length, 1);
  const { revision, amount_cents: fullAmount } = db
    .prepare('SELECT revision,amount_cents FROM orders WHERE id=?')
    .get(order.id);
  await call(origin, '/api/payments/receipts/' + proofs[0].id + '/accept', { cookie: agent, body: {}, expected: 403 });
  await call(origin, '/api/payments/receipts/' + proofs[0].id + '/accept', { cookie: admin, body: {}, expected: 409 });
  await paid(
    admin,
    { how: 'deposit', reference: 'OP-PARCIAL', receivedCents: fullAmount - 1, expectedRevision: revision },
    409,
  );
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(order.id).n, 0);
  await paid(ana, { how: 'transfer', reference: 'OP-1234', expectedRevision: revision }, 403);
  await paid(agent, { how: 'transfer', reference: 'OP-1234', expectedRevision: revision }, 403);
  await paid(admin, { how: 'bitcoin', reference: 'OP-1234', expectedRevision: revision }, 400);
  await paid(admin, { how: 'deposit', reference: '', expectedRevision: revision }, 400);
  await paid(admin, { how: 'deposit', reference: 'OP-1234', expectedRevision: revision + 7 }, 409);
  await call(origin, '/api/course-access/editions/' + order.edition_id, {
    cookie: admin,
    method: 'PUT',
    body: {
      enabled: true,
      expectedRevision: 0,
      body: 'Hola {{nombre}}, tu acceso a {{curso}} está en https://clases.example.test/sala',
    },
  });
  const deliveries = () =>
    db
      .prepare(
        "SELECT d.id FROM course_access_deliveries d JOIN enrollments n ON n.id=d.enrollment_id WHERE n.order_id=? AND d.status='sent'",
      )
      .all(order.id);
  assert.equal(deliveries().length, 0);
  const payRef = randomUUID();
  const done = (
    await paid(accountant, {
      how: 'deposit',
      reference: 'OP-1234',
      receivedCents: fullAmount,
      note: 'Sucursal centro',
      expectedRevision: revision,
      clientRef: payRef,
    })
  ).order;
  assert.equal(done.status, 'paid');
  assert.equal(done.confirmed_by, accountantId);
  assert.equal(done.method, 'transfer');
  assert.equal(
    (await paid(accountant, { how: 'deposit', reference: 'OP-1234', expectedRevision: revision, clientRef: payRef }))
      .order.id,
    order.id,
    'un reintento no registra dos veces',
  );
  await paid(admin, { how: 'deposit', reference: 'OP-1234', expectedRevision: done.revision }, 409);
  const manual = db
    .prepare("SELECT details,actor_id FROM payment_events WHERE order_id=? AND kind='manual.recorded'")
    .all(order.id);
  assert.equal(manual.length, 1);
  assert.equal(manual[0].actor_id, accountantId);
  assert.deepEqual((({ how, reference, comment }) => ({ how, reference, comment }))(JSON.parse(manual[0].details)), {
    how: 'deposit',
    reference: 'OP-1234',
    comment: 'Sucursal centro',
  });
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(order.id).n, 1);
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit WHERE action='payment.order.mark_paid' AND entity_id=?").get(order.id).n,
    1,
  );
  for (const m of auto()) clean(m, 'confirmación del pago en modo real');
  await until(() => deliveries().length === 1, 'acceso de la edición tras conciliar', { logs: server.logs });
  assert.match(auto().join('\n'), /Pago confirmado/);
  view = (await call(origin, '/api/payments/orders/' + order.id + '/customer', { cookie: ana })).order;
  assert.equal(view.status, 'paid');

  // Una referencia ya conciliada no cubre otro pedido de la misma marca.
  const another = (
    await call(origin, '/api/conversations', { cookie: luis, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  const second = (
    await call(origin, '/api/conversations/' + another.id + '/orders', { cookie: admin, body: {}, expected: 201 })
  ).order;
  const clash = await call(origin, '/api/real-mode/orders/' + second.id + '/paid', {
    cookie: accountant,
    body: {
      how: 'transfer',
      reference: 'op-1234',
      receivedCents: second.amount_cents,
      expectedRevision: second.revision,
    },
    expected: 409,
  });
  assert.match(clash.error, /referencia ya se utilizó/);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(second.id).status, 'pending');
  // ---- la otra marca sigue en laboratorio y no se mezcla
  const lab = (
    await call(origin, '/api/conversations', { cookie: luis, body: { courseId: 'odontologia', channel: 'whatsapp' } })
  ).conversation;
  const labOrder = (
    await call(origin, '/api/conversations/' + lab.id + '/orders', { cookie: admin, body: {}, expected: 201 })
  ).order;
  const labLink = db
    .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind='agent' ORDER BY seq DESC")
    .get(lab.id).text;
  assert.match(labLink, /Pago de prueba: no se cobra nada real\./);
  const labView = (await call(origin, '/api/payments/orders/' + labOrder.id + '/customer', { cookie: luis })).order;
  assert.equal(labView.realMode, false);
  assert.deepEqual(
    labView.methods.map(m => m.id),
    ['card', 'oxxo', 'transfer'],
  );
  assert.equal(
    (
      await call(origin, '/api/real-mode/orders/' + labOrder.id + '/paid', {
        cookie: admin,
        body: { how: 'transfer', reference: 'OP-9', expectedRevision: labOrder.revision },
        expected: 409,
      })
    ).code,
    'not_real_mode',
  );
  assert.equal(
    (await call(origin, '/api/payments/orders/' + labOrder.id + '/pay', { cookie: luis, body: { method: 'card' } }))
      .order.status,
    'paid',
    'en el laboratorio el pago simulado funciona como siempre',
  );

  // ---- Preparar marca muestra el estado y lo que falta
  const steps = async brand =>
    (await call(origin, '/api/readiness', { cookie: admin })).brands.find(b => b.id === brand).steps;
  const gvStep = (await steps('globalvet')).find(s => s.id === 'real-mode');
  assert.equal(gvStep.done, false);
  assert.match(gvStep.detail, /^Encendido, pero falta: .*WhatsApp real/);
  assert.doesNotMatch(gvStep.detail, /instrucciones de pago/);
  assert.match((await steps('odonteck')).find(s => s.id === 'real-mode').detail, /^Apagado \(laboratorio\)/);

  // ---- apagar exige confirmación y devuelve la marca al laboratorio (con la revisión vigente, no un número fijo)
  const rev = (await call(origin, '/api/real-mode', { cookie: admin })).brands.find(
    b => b.brandId === 'globalvet',
  ).revision;
  await patch(admin, { enabled: false, expectedRevision: rev }, 400);
  assert.equal((await patch(admin, { enabled: false, expectedRevision: rev, confirm: true })).brand.enabled, false);
  assert.match(await sim('globalvet', '¿Cuánto cuesta?'), /Precio de ejemplo: este es un chat de prueba/);
  assertSchemaCurrent(db);
});

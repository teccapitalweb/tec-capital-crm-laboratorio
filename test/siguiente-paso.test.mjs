// «Siguiente paso de venta» (docs/PLAN_SIGUIENTE_PASO.md): la ficha de datos ciertos, el sistema con sus reglas de
// seguridad y el turno del usuario son funciones puras; en un servidor real una conversación con precio pedido y sin
// pedido es «apta», redactar cuesta IA (con el motor simulado no hay texto y lo dice), se puede descartar, y el alcance
// por marca lo impone que-toca. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  factsBlock,
  buildSystem,
  buildUser,
  KINDS,
  looksLikeJson,
  upcomingDate,
} from '../server/modules/siguiente-paso/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const FACTS = {
  curso: 'Nutrición en perros y gatos',
  edicion: 'Edición general',
  precio: '$1,200.00 MXN',
  precio_regular: '$1,450.00 MXN',
  promocion: 'Inscripción anticipada',
  vigencia: 'viernes 5 de diciembre',
  fecha: '3 de diciembre, 7:00 p.m.',
  modalidad: 'En línea',
  docente: 'Dra. Ruiz',
  cupo: '8',
};

test('ficha, sistema y turno de la IA (funciones puras)', () => {
  const fb = factsBlock(FACTS);
  assert.match(fb, /Curso: Nutrición en perros y gatos/);
  assert.match(fb, /Precio regular: \$1,450\.00 MXN/);
  assert.match(
    fb,
    /Precio con la promoción «Inscripción anticipada»: \$1,200\.00 MXN \(vigente hasta viernes 5 de diciembre\)/,
  );
  assert.match(fb, /Fechas: 3 de diciembre/);
  // sin promoción vigente: no se menciona ninguna promoción ni el «antes»
  const noPromo = factsBlock({
    ...FACTS,
    precio: '$1,450.00 MXN',
    promocion: 'Sin promoción vigente',
    vigencia: 'No aplica',
  });
  assert.match(noPromo, /Precio: \$1,450\.00 MXN/);
  assert.doesNotMatch(noPromo, /promoción|regular/i);
  // «Por confirmar» no se cuela como dato
  const pc = factsBlock({ ...FACTS, fecha: 'Por confirmar', docente: 'Por confirmar', cupo: 'Por confirmar' });
  assert.doesNotMatch(pc, /Por confirmar/);

  const sys = buildSystem({ brandName: 'GlobalVet', tone: 'vendedor', facts: FACTS });
  assert.match(sys, /GlobalVet/);
  assert.match(sys, /NUNCA confirmes un pago/);
  assert.match(sys, /no inventes/i);
  assert.match(sys, /vendedor/i);
  assert.match(sys, /Nutrición en perros y gatos/);
  assert.match(buildSystem({ brandName: 'GlobalVet', tone: 'sereno', facts: FACTS }), /sereno/i);

  const user = buildUser({
    history: [
      { role: 'customer', text: '¿Cuánto cuesta?' },
      { role: 'team', text: 'Cuesta $1,200' },
    ],
    customerName: 'Paola Méndez',
    kind: 'price',
  });
  assert.match(user, /Paola: ¿Cuánto cuesta\?/);
  assert.match(user, /Nosotros: Cuesta \$1,200/);
  assert.match(user, /Paola pidió el precio y no ha vuelto a escribir/);

  assert.ok(KINDS.has('price') && KINDS.has('think') && KINDS.has('wait'));
  assert.ok(!KINDS.has('pay') && !KINDS.has('access'));

  // un mensaje de WhatsApp no es un JSON: eso se rechaza antes de mostrarlo
  assert.ok(looksLikeJson('{"answer":null,"used_ids":[],"confidence":0}'));
  assert.ok(!looksLikeJson('Hola Paola 👋 ¿Pudiste ver la info del curso?'));
  assert.ok(!looksLikeJson('Te espero el {viernes} con gusto')); // llaves sueltas, no JSON

  // no citar una fecha de inicio que ya pasó (ni inventar): sólo si está en el futuro
  const t = Date.UTC(2026, 10, 30, 18, 0);
  assert.equal(upcomingDate('3 de diciembre', Date.UTC(2026, 11, 3, 1, 0), t), '3 de diciembre');
  assert.equal(upcomingDate('19 de noviembre', Date.UTC(2026, 10, 19, 1, 0), t), '', 'ya pasó → se oculta');
  assert.equal(upcomingDate('por confirmar', null, t), '', 'sin fecha → se oculta');
  // la ficha omite el renglón de fechas cuando viene vacío
  assert.doesNotMatch(factsBlock({ ...FACTS, fecha: '' }), /Fechas:/);
});

test('en el servidor: apta por precio, redactar con el motor simulado, descartar y alcance', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-sigpaso-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  assertSchemaCurrent(db);
  const admin = await registerAdmin(origin, code);
  const cliente = (
    await call(origin, '/api/auth/register', { body: { username: 'paola', name: 'Paola Méndez', password: PASSWORD } })
  ).cookie;

  // una conversación que pidió el precio y no tiene pedido → «Qué toca ahora» la marca «price» → apta
  const conv = (
    await call(origin, '/api/conversations', { cookie: cliente, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: cliente,
    body: { text: '¿Cuánto cuesta el curso?', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () =>
      db
        .prepare("SELECT 1 FROM reply_log WHERE conversation_id=? AND intent='price' AND action='replied'")
        .get(conv.id),
    'la respuesta del precio',
    { logs: server.logs },
  );

  // sin sesión del equipo: 401
  await call(origin, '/api/siguiente-paso/conversations/' + conv.id, { expected: 401 });

  // apta, con el motivo y sin borrador todavía
  let v = await call(origin, '/api/siguiente-paso/conversations/' + conv.id, { cookie: admin });
  assert.equal(v.eligible, true);
  assert.equal(v.reason.kind, 'price');
  assert.equal(v.customerName, 'Paola Méndez');
  assert.equal(v.draft, null);
  assert.equal(v.dismissed, false);

  // redactar: con el motor simulado no hay IA, y lo dice (no truena)
  const d = await call(origin, '/api/siguiente-paso/conversations/' + conv.id + '/draft', {
    cookie: admin,
    body: {},
  });
  assert.equal(d.draft, null);
  assert.match(d.detail, /simulad|IA/i);

  // descartar: queda oculto para esta conversación
  assert.equal(
    (await call(origin, '/api/siguiente-paso/conversations/' + conv.id + '/dismiss', { cookie: admin, body: {} })).ok,
    true,
  );
  v = await call(origin, '/api/siguiente-paso/conversations/' + conv.id, { cookie: admin });
  assert.equal(v.dismissed, true);
  assert.equal(v.draft, null);

  // una conversación cerrada no es apta: «Qué toca ahora» no la mira, así que no hay siguiente paso
  const conv2 = (
    await call(origin, '/api/conversations', { cookie: cliente, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  db.prepare("UPDATE conversations SET status='resolved' WHERE id=?").run(conv2.id);
  assert.equal(
    (await call(origin, '/api/siguiente-paso/conversations/' + conv2.id, { cookie: admin })).eligible,
    false,
  );
});

// Conector de Claude: conexión de empresa (docs/PLAN_CONEXION_EMPRESA.md). Una llave sigue siendo de UNA marca; con el
// permiso `company_read` además consulta las otras marcas de quien la creó: «marca» en las herramientas de consulta de
// una lista cerrada, y dos consultas que recorren todas (qué cambió hoy, lanzamientos de la semana). Nada escribe, el
// permiso de cada herramienta se sigue exigiendo y deja de valer en cuanto quien creó la llave ya no administra la
// empresa. Las cifras esperadas salen de lo que se siembra aquí.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS, invalid } from '../server/mcp.mjs';
import { COMPANY_SCOPE, COMPANY_TOOLS, CROSS_BRAND, addDays, dayRange, validDate } from '../server/lib/mcp-company.mjs';
import { CONSULTORA_TOOLS } from '../server/lib/mcp-consultoras.mjs';
import { SCOPES, SCOPE_KINDS } from '../server/integrations.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const ZONE = 'America/Mexico_City';
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

test('conexión de empresa: permiso propio de lectura, lista cerrada de consultas y fechas validadas', () => {
  assert.equal(COMPANY_SCOPE, 'company_read');
  assert.match(SCOPES[COMPANY_SCOPE], /TODAS mis marcas/);
  assert.equal(SCOPE_KINDS[COMPANY_SCOPE], 'read', 'no cuenta como permiso de escritura');
  assert.deepEqual(
    COMPANY_TOOLS.map(t => [t.name, t.scope]),
    [
      ['marcas_de_la_empresa', COMPANY_SCOPE],
      ['que_cambio_hoy', 'insights'],
      ['lanzamientos_de_la_semana', 'editions'],
    ],
  );
  for (const t of COMPANY_TOOLS) {
    assert.ok(TOOLS.includes(t), t.name);
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
  }
  // la lista cerrada: todas existen, todas son de consulta y todas admiten «marca»
  for (const name of CROSS_BRAND) {
    const t = TOOLS.find(x => x.name === name);
    assert.ok(t, name + ' existe');
    assert.equal(t.annotations.readOnlyHint, true, name + ' sólo lee');
    assert.equal(t.inputSchema.properties.marca?.type, 'string', name + ' admite «marca»');
    assert.ok(!(t.inputSchema.required ?? []).includes('marca'), name + ': «marca» es opcional');
  }
  // fuera de la lista, «marca» sólo existe en las herramientas de consultoras (que ya lo traían) y en las de empresa
  const own = new Set([...CONSULTORA_TOOLS, ...COMPANY_TOOLS].map(t => t.name));
  for (const t of TOOLS)
    if (t.inputSchema.properties.marca && !CROSS_BRAND.includes(t.name)) assert.ok(own.has(t.name), t.name);
  // ninguna herramienta que modifica, propone, prueba o aprueba cruza marcas
  for (const t of TOOLS)
    if (!t.annotations.readOnlyHint && !own.has(t.name))
      assert.equal(t.inputSchema.properties.marca, undefined, t.name + ' no acepta «marca»');
  for (const name of ['actualizar_curso', 'proponer_accion', 'ejecutar_propuesta', 'moderar_conocimiento'])
    assert.match(
      invalid(TOOLS.find(t => t.name === name).inputSchema, { marca: 'odonteck' }),
      /Dato no reconocido: marca/,
    );
  for (const name of [
    'probar_recorrido',
    'probar_respuesta_asistente',
    'listar_propuestas',
    'pendientes_de_visto_bueno',
    'listar_audiencias', // al abrirse crea los segmentos de fábrica de la marca
    'listar_cursos_borrador', // los borradores son de cada conexión
  ])
    assert.ok(!CROSS_BRAND.includes(name), name + ' queda en la marca de la conexión');
  // fechas
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(validDate('fecha', '2026-02-28'), '2026-02-28');
  for (const bad of ['2026-02-30', '2026-13-01', '07/12/2026', '2019-12-31', 20261207, ''])
    assert.throws(() => validDate('fecha', bad), /fecha/, String(bad));
  const r = dayRange('2026-12-07', '2026-12-07', ZONE);
  assert.equal(r.to - r.from, 24 * 3600_000, 'un día completo en la zona');
  assert.equal(new Date(r.from).toISOString(), '2026-12-07T06:00:00.000Z');
  assert.deepEqual(dayRange(undefined, undefined, ZONE), { from: null, to: null });
  assert.throws(() => dayRange('2026-12-08', '2026-12-07', ZONE), /posterior/);
});

test('conexión de empresa de punta a punta: marcas, «marca» en consultas, qué cambió hoy y lanzamientos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-mcp-empresa-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  let db = null;
  t.after(async () => {
    try {
      db?.close();
    } catch {}
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origin = server.origin;
  const admin = await registerAdmin(origin, code);
  db = openDb(dir);
  const api = (path, options = {}) => call(origin, path, { cookie: admin, ...options });
  let keys = 0;
  const keyFor = async (brandId, scopes) =>
    (
      await api('/api/integrations/keys', {
        body: { brandId, name: 'Empresa ' + ++keys, scopes },
        expected: 201,
      })
    ).token;
  let rid = 0;
  const tool = async (token, name, args = {}) => {
    const r = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }),
    });
    const out = (await r.json()).result;
    return out.isError ? { error: out.content[0].text } : JSON.parse(out.content[0].text);
  };

  // ---- siembra: una persona escribe a GlobalVet y otra a OdonTeck, con datos personales en el mensaje
  const PRIVATE = ['Lucía Privada Ortega', '5598765432', 'lucia.privada@example.com', 'REF-EMPRESA-PRIV'];
  const convs = {};
  for (const [i, [brand, courseId]] of [
    ['globalvet', 'aves'],
    ['odonteck', 'odontologia'],
  ].entries()) {
    const who = await call(origin, '/api/auth/register', {
      body: { username: 'empresa' + i, name: PRIVATE[0] + ' ' + i, password: PASSWORD },
    });
    const conv = (
      await call(origin, '/api/conversations', { cookie: who.cookie, body: { courseId, channel: 'whatsapp' } })
    ).conversation.id;
    await call(origin, '/api/conversations/' + conv + '/messages', {
      cookie: who.cookie,
      body: { text: `Hola, soy ${PRIVATE[0]}, tel ${PRIVATE[1]}, correo ${PRIVATE[2]}`, clientRef: randomUUID() },
      expected: 201,
    });
    await until(
      () => db.prepare("SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind='automation'").get(conv),
      'respuesta del asistente',
    );
    convs[brand] = conv;
  }
  const now = Date.now(),
    D = 24 * 3600_000;
  // el conocimiento de fábrica nace vigente al crear la base: aquí es de hace un mes, para que no cuente como de hoy
  db.prepare("UPDATE knowledge_entries SET approved_at=?,created_at=? WHERE status='approved'").run(
    now - 30 * D,
    now - 30 * D,
  );
  // un pago confirmado hoy en OdonTeck, con su inscripción
  const opp = db
    .prepare(
      'SELECT o.id,o.contact_id FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=?',
    )
    .get(convs.odonteck);
  const orderId = randomUUID();
  db.prepare(
    "INSERT INTO orders(id,reference,brand_id,contact_id,opportunity_id,conversation_id,course_id,edition_id,amount_cents,currency,status,method,source,expires_at,paid_at,created_at,updated_at) VALUES(?,?,'odonteck',?,?,?,'odontologia','edition-odontologia',?,'MXN','paid','transfer','agent',?,?,?,?)",
  ).run(orderId, PRIVATE[3], opp.contact_id, opp.id, convs.odonteck, 123_400, now + D, now, now, now);
  db.prepare(
    "INSERT INTO enrollments(id,order_id,brand_id,contact_id,opportunity_id,course_id,edition_id,status,created_at) VALUES(?,?,'odonteck',?,?,'odontologia','edition-odontologia','enrolled',?)",
  ).run(randomUUID(), orderId, opp.contact_id, opp.id, now);
  // sucesos del día: un cambio de precio en OdonTeck y uno viejo (de hace diez días) que no debe contarse
  const event = (type, brand, at) =>
    db
      .prepare(
        "INSERT INTO domain_events(id,type,brand_id,entity_kind,entity_id,payload,source,dedupe_key,created_at) VALUES(?,?,?,'edition','edition-odontologia','{}','test',?,?)",
      )
      .run(randomUUID(), type, brand, randomUUID(), at);
  event('catalogo.precio_cambiado', 'odonteck', now - 10 * D);
  event('catalogo.precio_cambiado', 'odonteck', now);
  event('sesion.programada', 'odonteck', now);
  event('tipo.que.no.se.muestra', 'odonteck', now);
  // catálogo: la misma ficha tocada dos veces sale una, con su último cambio
  const touched = (kind, id, action, snapshot) =>
    db
      .prepare(
        "INSERT INTO catalogue_events(brand_id,entity_kind,entity_id,revision,action,snapshot,created_at) VALUES('odonteck',?,?,1,?,?,?)",
      )
      .run(kind, id, action, JSON.stringify(snapshot), now);
  touched('course', 'odontologia', 'created', { title: 'Actualización en odontología' });
  touched('course', 'odontologia', 'updated', { title: 'Actualización en odontología 2027' });
  touched('edition', 'edition-odontologia', 'updated', { name: 'Grupo de enero' });
  // conocimiento: un borrador nuevo hoy en OdonTeck
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,answer,status,created_at,updated_at) VALUES(?,'odonteck','general','¿Dan factura?','Por completar por el equipo.','draft',?,?)",
  ).run(randomUUID(), now, now);
  // lanzamientos: aves (GlobalVet) en 2 días con sesión, enlace y mínimo; odontología (OdonTeck) en 3 días; piel
  // (Dermalysse) en 4 días pero en borrador; nutrición (GlobalVet) en 40 días, fuera de la semana
  db.prepare(
    "UPDATE editions SET starts_at=?,name='Grupo de diciembre',instructor='MVZ Docente Demo',min_students=5,group_url='https://chat.example/grupo',capacity=30,available_seats=30 WHERE id='edition-aves'",
  ).run(now + 2 * D);
  db.prepare(
    "INSERT INTO edition_sessions(id,edition_id,brand_id,number,title,starts_at,status,created_at,updated_at) VALUES(?,'edition-aves','globalvet',1,'Sesión 1',?,'scheduled',?,?)",
  ).run(randomUUID(), now + 2 * D, now, now);
  db.prepare("UPDATE editions SET starts_at=? WHERE id='edition-odontologia'").run(now + 3 * D);
  db.prepare("UPDATE flyers SET status='archived' WHERE edition_id='edition-odontologia'").run(); // se queda sin imagen
  db.prepare("UPDATE editions SET starts_at=?,status='draft' WHERE id='edition-piel'").run(now + 4 * D);
  db.prepare("UPDATE editions SET starts_at=? WHERE id='edition-nutricion'").run(now + 40 * D);

  const READ = ['editions', 'conversations', 'insights'];
  const company = await keyFor('globalvet', [...READ, COMPANY_SCOPE]);
  const single = await keyFor('globalvet', READ);
  const narrow = await keyFor('globalvet', ['editions', COMPANY_SCOPE]);
  const writer = await keyFor('globalvet', ['editions', 'catalog_write', COMPANY_SCOPE]);

  // ---- 1) sin el permiso: la llave sólo ve su marca
  assert.match((await tool(single, 'marcas_de_la_empresa')).error, /no tiene el permiso/);
  for (const [name, args] of [
    ['listar_cursos', { marca: 'OdonTeck' }],
    ['listar_conversaciones', { marca: 'odonteck' }],
    ['que_cambio_hoy', { marca: 'OdonTeck' }],
    ['lanzamientos_de_la_semana', { marca: 'OdonTeck' }],
  ])
    assert.match((await tool(single, name, args)).error, /sólo ve su marca/, name);
  // …pero las dos consultas le sirven para su marca
  const mine = await tool(single, 'que_cambio_hoy');
  assert.equal(mine.alcance, 'marca de la conexión');
  assert.deepEqual(
    [...mine.marcasConCambios.map(m => m.marca.id), ...mine.marcasSinCambios],
    ['globalvet'],
    'sólo la marca de la llave',
  );
  assert.equal(mine.total.conversacionesNuevas, 1);
  const myWeek = await tool(single, 'lanzamientos_de_la_semana');
  assert.equal(myWeek.alcance, 'marca de la conexión');
  assert.deepEqual(
    myWeek.dias.flatMap(d => d.grupos.map(g => g.aperturaId)),
    ['edition-aves'],
  );

  // ---- 2) con el permiso: las marcas de quien creó la llave
  const brands = await tool(company, 'marcas_de_la_empresa');
  assert.equal(brands.marcaDeLaConexion, 'globalvet');
  assert.deepEqual(brands.marcas.map(b => b.id).sort(), ['dermalysse', 'globalvet', 'odonteck']);
  assert.match((await tool(company, 'resumen')).empresa, /marcas_de_la_empresa/);

  // ---- 3) «marca» en una consulta: por nombre (sin acentos ni mayúsculas) o por id
  const ownCourses = (await tool(company, 'listar_cursos')).cursos.map(c => c.cursoId);
  assert.ok(ownCourses.includes('aves') && !ownCourses.includes('odontologia'), 'sin «marca», la de la llave');
  for (const marca of ['OdonTeck', 'odonteck', '  ODONTECK ', 'odon']) {
    const theirs = (await tool(company, 'listar_cursos', { marca })).cursos.map(c => c.cursoId);
    assert.ok(theirs.includes('odontologia') && !theirs.includes('aves'), marca);
  }
  assert.equal(
    (await tool(company, 'ver_curso', { cursoId: 'odontologia', marca: 'OdonTeck' })).cursoId,
    'odontologia',
  );
  assert.match((await tool(company, 'ver_curso', { cursoId: 'odontologia' })).error, /no existe|no está|marca/i);
  assert.deepEqual((await tool(company, 'listar_cursos', { marca: 'odon' })).marcaConsultada, {
    id: 'odonteck',
    nombre: 'OdonTeck',
  });
  assert.equal((await tool(company, 'listar_cursos')).marcaConsultada, undefined);
  assert.equal((await tool(company, 'listar_cursos', { marca: 'GlobalVet' })).marcaConsultada.id, 'globalvet');
  const theirSummary = await tool(writer, 'resumen', { marca: 'OdonTeck' });
  assert.equal(theirSummary.marca.id, 'odonteck');
  assert.match(theirSummary.puedeModificar, /^nada en esta marca/);
  assert.match((await tool(writer, 'resumen')).puedeModificar, /cursos, aperturas y sesiones/);
  // un id de la marca de la conexión no existe para la marca pedida
  for (const [name, args] of [
    ['ver_curso', { cursoId: 'aves', marca: 'OdonTeck' }],
    ['ver_conversacion', { conversacionId: convs.globalvet, marca: 'OdonTeck' }],
    ['listar_sesiones', { aperturaId: 'edition-aves', marca: 'OdonTeck' }],
  ])
    assert.ok((await tool(company, name, args)).error, name + ': lo de una marca no se ve con el nombre de otra');
  const theirConvs = await tool(company, 'listar_conversaciones', { marca: 'OdonTeck' });
  assert.deepEqual(
    theirConvs.conversaciones.map(c => c.conversacionId),
    [convs.odonteck],
  );
  assert.match((await tool(company, 'listar_cursos', { marca: 'No existe' })).error, /No encuentro esa marca/);
  assert.match(
    (await tool(company, 'listar_cursos', { marca: 'e' })).error,
    /No encuentro esa marca/,
    'una parte del nombre de menos de tres letras no elige marca',
  );
  assert.match((await tool(company, 'listar_cursos', { marca: '   ' })).error, /Indica en «marca»/);
  // el permiso de cada herramienta se sigue exigiendo, también con «marca»
  assert.match(
    (await tool(narrow, 'listar_conversaciones', { marca: 'OdonTeck' })).error,
    /no tiene el permiso/,
    'sin `conversations` no hay conversaciones de ninguna marca',
  );
  for (const name of [
    'listar_pedidos',
    'buscar_contactos',
    'listar_conocimiento',
    'cifras_ventas',
    'listar_recorridos',
  ])
    assert.match((await tool(narrow, name, { marca: 'OdonTeck' })).error, /no tiene el permiso/, name);
  assert.match((await tool(narrow, 'que_cambio_hoy')).error, /no tiene el permiso/);
  assert.equal((await tool(narrow, 'lanzamientos_de_la_semana')).alcance, 'empresa');
  // nada que modifique cruza marcas: «marca» no es un dato de esas herramientas y el curso ajeno no existe para la llave
  const theirCourse = await tool(writer, 'ver_curso', { cursoId: 'odontologia', marca: 'OdonTeck' });
  const blocked = await tool(writer, 'actualizar_curso', {
    cursoId: 'odontologia',
    version: theirCourse.version,
    titulo: 'No debe pasar',
    marca: 'OdonTeck',
  });
  assert.match(blocked.error, /Dato no reconocido: marca/);
  const blocked2 = await tool(writer, 'actualizar_curso', {
    cursoId: 'odontologia',
    version: theirCourse.version,
    titulo: 'No debe pasar',
  });
  assert.ok(blocked2.error, 'un curso de otra marca no se modifica');
  assert.equal(
    db.prepare("SELECT title FROM courses WHERE id='odontologia'").get().title,
    'Actualización en odontología',
  );

  // ---- 4) conversaciones por fecha y por página
  const day = today();
  const todayConvs = await tool(company, 'listar_conversaciones', { desde: day, hasta: day });
  assert.equal(todayConvs.total, 1);
  assert.equal(todayConvs.periodo.zona, ZONE);
  assert.equal(todayConvs.hayMas, false);
  assert.ok(todayConvs.conversaciones[0].creada, 'trae cuándo nació');
  assert.equal((await tool(company, 'listar_conversaciones', { hasta: addDays(day, -1) })).total, 0);
  assert.equal((await tool(company, 'listar_conversaciones', { desde: addDays(day, 1) })).total, 0);
  const page2 = await tool(company, 'listar_conversaciones', { pagina: 2, limite: 1 });
  assert.deepEqual([page2.total, page2.pagina, page2.conversaciones.length, page2.hayMas], [1, 2, 0, false]);
  assert.match((await tool(company, 'listar_conversaciones', { desde: '07/12/2026' })).error, /AAAA-MM-DD/);
  assert.match(
    (await tool(company, 'listar_conversaciones', { desde: day, hasta: addDays(day, -1) })).error,
    /posterior/,
  );

  // ---- 5) qué cambió hoy, en toda la empresa
  const changed = await tool(company, 'que_cambio_hoy');
  assert.equal(changed.fecha, day);
  assert.equal(changed.alcance, 'empresa');
  assert.deepEqual(changed.marcasConCambios.map(m => m.marca.id).sort(), ['globalvet', 'odonteck']);
  assert.deepEqual(changed.marcasSinCambios, ['Dermalysse']);
  const odon = changed.marcasConCambios.find(m => m.marca.id === 'odonteck');
  assert.equal(odon.zona, ZONE);
  assert.deepEqual(odon.conversaciones, { nuevas: 1, conMovimiento: 1 });
  assert.equal(odon.ventas.pedidosCreados, 1);
  assert.equal(odon.ventas.pagosConfirmados, 1);
  assert.deepEqual(odon.ventas.importe, [{ moneda: 'MXN', importe: 1234 }]);
  assert.equal(odon.ventas.inscripciones, 1);
  assert.equal(odon.catalogo.cambiosDePrecio, 1, 'el cambio de hace diez días no cuenta');
  assert.equal(odon.clases.sesionesProgramadas, 1);
  assert.equal(odon.catalogo.fichasTocadas, 2);
  assert.deepEqual(odon.catalogo.cambios, [
    { tipo: 'Apertura', nombre: 'Grupo de enero', cambio: 'modificado' },
    { tipo: 'Curso', nombre: 'Actualización en odontología 2027', cambio: 'modificado' },
  ]);
  assert.equal(odon.conocimiento.borradoresNuevos, 1);
  assert.deepEqual(changed.total, {
    conversacionesNuevas: 2,
    pedidosCreados: 1,
    pagosConfirmados: 1,
    inscripciones: 1,
    importe: [{ moneda: 'MXN', importe: 1234 }],
  });
  assert.ok(changed.definiciones.ventas && changed.definiciones.limites);
  // una sola marca, y otro día
  const oneBrand = await tool(company, 'que_cambio_hoy', { marca: 'OdonTeck' });
  assert.deepEqual(
    oneBrand.marcasConCambios.map(m => m.marca.id),
    ['odonteck'],
  );
  assert.deepEqual(oneBrand.marcasSinCambios, []);
  const tenDaysAgo = await tool(company, 'que_cambio_hoy', { fecha: addDays(day, -10) });
  const old = tenDaysAgo.marcasConCambios.find(m => m.marca.id === 'odonteck');
  assert.deepEqual(old && { ...old, marca: undefined, zona: undefined }, {
    marca: undefined,
    zona: undefined,
    catalogo: { cambiosDePrecio: 1 },
  });
  assert.match((await tool(company, 'que_cambio_hoy', { fecha: addDays(day, 2) })).error, /futura/);
  assert.match((await tool(company, 'que_cambio_hoy', { fecha: '2026-02-30' })).error, /AAAA-MM-DD/);
  assert.match((await tool(company, 'que_cambio_hoy', { fecha: addDays(day, -91) })).error, /hasta 90 días atrás/);
  assert.ok((await tool(company, 'que_cambio_hoy', { fecha: addDays(day, -90) })).fecha);
  // nada de personas ni de mensajes
  const flat = JSON.stringify([changed, oneBrand, tenDaysAgo]);
  for (const secret of [...PRIVATE, 'Privada', 'Hola, soy'])
    assert.ok(!flat.includes(secret), 'que_cambio_hoy no trae ' + secret);

  // ---- 6) lanzamientos de la semana, cruzando marcas
  const week = await tool(company, 'lanzamientos_de_la_semana');
  assert.deepEqual(week.periodo, { desde: day, hasta: addDays(day, 6), dias: 7 });
  assert.equal(week.alcance, 'empresa');
  const groups = week.dias.flatMap(d => d.grupos);
  assert.deepEqual(
    groups.map(g => g.aperturaId),
    ['edition-aves', 'edition-odontologia'],
    'en orden de arranque; ni el borrador ni el de dentro de 40 días',
  );
  assert.deepEqual(week.total, { grupos: 2, marcas: 2, conPendientes: 2 });
  assert.deepEqual(week.marcasSinLanzamientos, ['Dermalysse']);
  assert.ok(week.dias.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d.fecha)));
  const aves = groups[0];
  assert.equal(aves.marca, 'GlobalVet');
  assert.equal(aves.curso, 'Plan sanitario para aves');
  assert.equal(aves.apertura, 'Grupo de diciembre');
  assert.equal(aves.docente, 'MVZ Docente Demo');
  assert.equal(aves.estado, 'published');
  assert.deepEqual([aves.cupo, aves.inscritos, aves.minimo, aves.sesiones], [30, 0, 5, 1]);
  assert.match(aves.inicio, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(aves.primeraSesion, aves.inicio);
  assert.deepEqual(aves.falta, ['encender la entrega de accesos', 'llegar al mínimo (0 de 5)']);
  const odo = groups[1];
  assert.equal(odo.inscritos, 'menos de 3', 'la regla de «menos de 3» de las demás cifras');
  assert.deepEqual(odo.falta, [
    'cargar las sesiones (el horario)',
    'una imagen vigente',
    'el enlace del grupo',
    'encender la entrega de accesos',
  ]);
  // con borradores, aparece el de Dermalysse y dice que falta publicarlo
  const drafts = await tool(company, 'lanzamientos_de_la_semana', { incluirBorradores: true });
  const piel = drafts.dias.flatMap(d => d.grupos).find(g => g.aperturaId === 'edition-piel');
  assert.equal(piel.estado, 'draft');
  assert.equal(piel.falta[0], 'publicar la apertura');
  assert.deepEqual(drafts.marcasSinLanzamientos, []);
  // otro rango: el de dentro de 40 días; y el tope de 62 días
  const later = await tool(company, 'lanzamientos_de_la_semana', { desde: addDays(day, 35), hasta: addDays(day, 45) });
  assert.deepEqual(
    later.dias.flatMap(d => d.grupos.map(g => g.aperturaId)),
    ['edition-nutricion'],
  );
  assert.equal(
    (await tool(company, 'lanzamientos_de_la_semana', { marca: 'Dermalysse' })).total.grupos,
    0,
    'una marca sin lanzamientos',
  );
  assert.match(
    (await tool(company, 'lanzamientos_de_la_semana', { desde: day, hasta: addDays(day, 62) })).error,
    /hasta 62 días/,
  );
  assert.match(
    (await tool(company, 'lanzamientos_de_la_semana', { desde: day, hasta: addDays(day, -1) })).error,
    /posterior/,
  );
  assert.ok(!JSON.stringify([week, drafts, later]).includes('Privada'), 'sin personas');

  // ---- 7) toda la lista cerrada, pedida para otra marca, sólo lee: ninguna tabla cambia de tamaño
  const allRead = [
    ...new Set(CROSS_BRAND.map(name => TOOLS.find(x => x.name === name).scope).filter(Boolean)),
    'contacts',
    'orders',
    'conversations',
    'knowledge',
    COMPANY_SCOPE,
  ];
  const everything = await keyFor('globalvet', allRead);
  const warmUp = await keyFor('globalvet', allRead); // otra llave: cada una tiene su tope de llamadas por minuto
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='mcp_activity'")
    .all()
    .map(r => r.name);
  const sizes = () => Object.fromEntries(tables.map(n => [n, db.prepare(`SELECT count(*) n FROM "${n}"`).get().n]));
  const ids = {
    ver_curso: { cursoId: 'odontologia' },
    listar_sesiones: { aperturaId: 'edition-odontologia' },
    ver_conversacion: { conversacionId: convs.odonteck },
    ver_recorrido: { recorridoId: 'no-existe' },
    ver_secuencia: { secuenciaId: 'no-existe' },
    ver_plantilla_whatsapp: { plantillaId: 'no-existe' },
  };
  // lo que es de toda la empresa y nace la primera vez que alguien lo consulta (la fila de la cuenta de WhatsApp) se
  // crea antes, pidiendo lo mismo para la marca de la conexión: lo que cambie después sería de la otra marca
  for (const name of CROSS_BRAND) await tool(warmUp, name, name.startsWith('ver_') ? { ...ids[name] } : {});
  const before = sizes();
  for (const name of CROSS_BRAND) {
    const out = await tool(everything, name, { ...ids[name], marca: 'OdonTeck' });
    if (out.error) assert.ok(name in ids && /no-existe/.test(JSON.stringify(ids[name])), name + ': ' + out.error);
    else assert.equal(out.marcaConsultada.id, 'odonteck', name);
  }
  assert.deepEqual(sizes(), before, 'consultar otra marca no crea ni borra nada');
  // …y la API de lectura (/api/v1) de esa misma llave sigue en su marca
  const v1 = await (
    await fetch(origin + '/api/v1/editions', { headers: { Authorization: 'Bearer ' + everything } })
  ).json();
  const v1Ids = JSON.stringify(v1);
  assert.ok(v1Ids.includes('edition-aves') && !v1Ids.includes('edition-odontologia'), 'la API v1 no cruza marcas');
  // una llave con el permiso de empresa siempre caduca; una de sólo lectura de su marca, no
  const expiry = async scopes =>
    (
      await api('/api/integrations/keys', {
        body: { brandId: 'globalvet', name: 'Caduca ' + ++keys, scopes },
        expected: 201,
      })
    ).key.expiresAt;
  assert.equal(await expiry(['editions']), null);
  assert.ok((await expiry(['editions', COMPANY_SCOPE])) > Date.now() + 170 * D);

  // ---- 7b) la actividad queda en la marca que de verdad se consultó (también las consultas de empresa con «marca»)
  const loggedIn = name =>
    db
      .prepare('SELECT DISTINCT brand_id FROM mcp_activity WHERE tool=? AND outcome=? ORDER BY brand_id')
      .all(name, 'ok')
      .map(r => r.brand_id);
  assert.deepEqual(loggedIn('listar_cursos'), ['globalvet', 'odonteck']);
  assert.deepEqual(loggedIn('que_cambio_hoy'), ['globalvet', 'odonteck'], 'sin «marca», en la de la conexión');
  assert.deepEqual(loggedIn('lanzamientos_de_la_semana'), ['dermalysse', 'globalvet']);
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT brand_id FROM mcp_activity WHERE tool='listar_cursos' AND outcome!='ok'")
      .all()
      .map(r => r.brand_id),
    ['globalvet'],
    'lo rechazado se anota en la marca de la conexión',
  );
  // dos marcas que se parecen: una parte del nombre no elige; el nombre completo sí
  db.prepare("INSERT INTO brands VALUES('odonteck-norte','OdonTeck Norte','Marca de prueba',?)").run(now);
  assert.match((await tool(company, 'listar_cursos', { marca: 'odont' })).error, /Hay varias marcas/);
  assert.equal((await tool(company, 'listar_cursos', { marca: 'OdonTeck' })).marcaConsultada.id, 'odonteck');
  db.prepare("DELETE FROM brands WHERE id='odonteck-norte'").run();

  // ---- 8) el permiso sólo vale mientras quien creó la llave administre la empresa
  const adminId = db.prepare("SELECT id FROM users WHERE username='admin'").get().id;
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(adminId, 'globalvet');
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(adminId, 'odonteck');
  db.prepare("UPDATE users SET role='agent' WHERE id=?").run(adminId);
  for (const [name, args] of [
    ['marcas_de_la_empresa', {}],
    ['listar_cursos', { marca: 'OdonTeck' }],
    ['que_cambio_hoy', {}],
    ['que_cambio_hoy', { marca: 'OdonTeck' }],
    ['lanzamientos_de_la_semana', {}],
  ])
    assert.match((await tool(company, name, args)).error, /administre la empresa/, name);
  assert.ok((await tool(company, 'listar_cursos')).cursos.length >= 2, 'su marca la sigue consultando');
  // las cifras del día piden lo mismo que las demás cifras: que quien creó la llave siga administrando la marca
  assert.match((await tool(single, 'que_cambio_hoy')).error, /ya no administra la marca/);
  assert.equal((await tool(single, 'lanzamientos_de_la_semana')).alcance, 'marca de la conexión');
  db.prepare("UPDATE users SET role='admin',disabled=1 WHERE id=?").run(adminId);
  assert.match((await tool(company, 'marcas_de_la_empresa')).error, /ya no tiene acceso|administre la empresa/);
  db.prepare('UPDATE users SET disabled=0 WHERE id=?').run(adminId);
  assert.equal((await tool(company, 'marcas_de_la_empresa')).marcas.length, 3, 'de vuelta en administración');
});

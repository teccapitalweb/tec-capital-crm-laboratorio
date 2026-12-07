// «Empezar en limpio» (docs/PLAN_EMPEZAR_EN_LIMPIO.md). Se comprueba: el candado (toda llave foránea hacia algo borrable
// está clasificada en server/lib/purge.mjs); y, en un servidor real con personas inventadas, que sólo administración
// entra, que la vista previa no cambia nada, que borrar exige el nombre de la marca y el sello vigente, que lo que se
// conserva queda intacto, que lo de otra marca no se toca, que los lugares vuelven, que el archivo sale de uploads/, que
// queda la copia de seguridad y que no queda ninguna llave foránea rota. Con el modo real encendido hace falta la casilla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/database.mjs';
import { migrate } from '../server/migrations/index.mjs';
import { CASCADE, NULLIFY, purgeGraph } from '../server/lib/purge.mjs';
import { sameName } from '../server/modules/limpieza/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
]).toString('base64');

test('candado: toda tabla que apunta a algo borrable está clasificada', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-limpieza-mapa-'));
  const db = openDatabase(dir);
  migrate(db, { backup: false });
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const graph = purgeGraph(db);
  assert.deepEqual(
    graph.unclassified,
    [],
    'Hay una llave foránea nueva hacia una tabla que la limpieza borra. Añádela a CASCADE (se borra con su padre) o a ' +
      'NULLIFY (sólo pierde el vínculo) en server/lib/purge.mjs.',
  );
  assert.deepEqual(graph.stale, [], 'Hay aristas en server/lib/purge.mjs que la base ya no tiene: quítalas.');
  assert.equal(new Set([...CASCADE, ...NULLIFY]).size, CASCADE.length + NULLIFY.length, 'sin aristas repetidas');
  for (const table of ['contacts', 'conversations', 'messages', 'orders', 'enrollments', 'opportunities'])
    assert.ok(graph.reachable.includes(table), table);
  // Lo que nunca se borra por esta vía: catálogo, conocimiento, equipo, plantillas.
  for (const table of ['users', 'brands', 'courses', 'editions', 'knowledge_entries', 'chatflows', 'wa_templates'])
    assert.ok(!graph.reachable.includes(table), table + ' no es borrable');
});

test('el nombre escrito se compara sin mayúsculas ni acentos', () => {
  assert.ok(sameName('  globalvet   méxico ', 'GlobalVet Mexico'));
  assert.ok(!sameName('', ''));
  assert.ok(!sameName('Global', 'GlobalVet'));
});

test('en el servidor: vista previa, confirmación, lo que se conserva y lo que no se toca', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-limpieza-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  assertSchemaCurrent(db);
  const admin = await registerAdmin(origin, code);
  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  const brandName = db.prepare("SELECT name FROM brands WHERE id='globalvet'").get().name;
  const other = db.prepare("SELECT id,brand_id FROM courses WHERE brand_id<>'globalvet' ORDER BY id LIMIT 1").get();
  assert.ok(other, 'la base de demostración trae cursos de otra marca');

  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const open = async (cookie, courseId) =>
    (await call(origin, '/api/conversations', { cookie, body: { courseId, channel: 'whatsapp' } })).conversation;
  const person = async (username, name, courseId = 'aves') => {
    const cookie = await register(username, name);
    const conv = await open(cookie, courseId);
    const say = (text, extra = {}) =>
      call(origin, '/api/conversations/' + conv.id + '/messages', {
        cookie,
        body: { text, clientRef: randomUUID(), ...extra },
        expected: 201,
      });
    return { cookie, conv, say };
  };
  const answered = conv =>
    until(
      () => count("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind!='customer'", conv.id) > 0,
      'la respuesta del asistente',
      { logs: server.logs },
    );
  const ps = (await call(origin, '/api/payments/settings', { cookie: admin })).settings.find(
    s => s.brand_id === 'globalvet',
  );
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, linkHours: 48, expectedRevision: ps.revision },
  });
  const pay = async who => {
    const order = (
      await call(origin, '/api/conversations/' + who.conv.id + '/orders', { cookie: admin, body: {}, expected: 201 })
    ).order;
    await call(origin, '/api/payments/orders/' + order.id + '/pay', { cookie: who.cookie, body: { method: 'card' } });
    await until(
      () => count("SELECT count(*) n FROM enrollments WHERE order_id=? AND status='enrolled'", order.id) > 0,
      'la inscripción',
      { logs: server.logs },
    );
    return order;
  };

  // ---- Personas inventadas ------------------------------------------------------------------------------------------
  const luis = await person('luis', 'Luis Ramos'); // preguntó precio; además escribe a otra marca
  await luis.say('Hola, ¿cuánto cuesta el curso?');
  await answered(luis.conv);
  const luisOther = await open(luis.cookie, other.id);
  await call(origin, '/api/conversations/' + luisOther.id + '/messages', {
    cookie: luis.cookie,
    body: { text: 'Hola, quiero información', clientRef: randomUUID() },
    expected: 201,
  });

  const bea = await person('bea', 'Bea Soto'); // pagó: pedido, inscripción y un archivo
  await bea.say('Hola, buenas tardes');
  await answered(bea.conv);
  db.prepare('UPDATE editions SET capacity=40,available_seats=40 WHERE id=?').run(bea.conv.edition_id);
  const seatsStart = 40;
  await bea.say('', { attachment: { name: 'foto.png', type: 'image/png', base64: PNG } });
  const beaOrder = await pay(bea);
  const beaFile = db.prepare('SELECT storage_name FROM attachments WHERE conversation_id=?').get(bea.conv.id);
  assert.ok(existsSync(join(dir, 'uploads', beaFile.storage_name)));

  const cris = await person('cris', 'Cris Vega'); // pedido sin pagar (se lo abre el asistente)
  await cris.say('Quiero inscribirme');
  await answered(cris.conv);

  const dora = await person('dora', 'Dora Luna'); // la que se conserva: también pagó
  await dora.say('Hola, ¿entregan certificado?');
  await answered(dora.conv);
  const doraOrder = await pay(dora);
  const doraContact = db
    .prepare(
      "SELECT c.id FROM contacts c JOIN users u ON u.id=c.source_user_id WHERE u.username='dora' AND c.brand_id='globalvet'",
    )
    .get().id;
  const doraMessages = count('SELECT count(*) n FROM messages WHERE conversation_id=?', dora.conv.id);
  assert.equal(
    db.prepare('SELECT available_seats s FROM editions WHERE id=?').get(bea.conv.edition_id).s,
    seatsStart - 2,
    'dos inscripciones ocuparon dos lugares',
  );

  // Cris llegó por un WhatsApp de verdad pero sin teléfono conocido (sólo su identificador): cuenta como WhatsApp real.
  const contactOf = username =>
    db
      .prepare(
        "SELECT c.id,c.source_user_id FROM contacts c JOIN users u ON u.id=c.source_user_id WHERE u.username=? AND c.brand_id='globalvet'",
      )
      .get(username);
  db.prepare(
    "INSERT INTO identity_keys(kind,scope,value,user_id,source,first_seen,last_seen) VALUES('wa_bsuid','','MX.prueba-cris',?,'test',?,?)",
  ).run(contactOf('cris').source_user_id, Date.now(), Date.now());
  // Una lista con Bea y Dora: su cuenta guardada tiene que quedar al día cuando Bea se va.
  const listId = randomUUID();
  db.prepare(
    "INSERT INTO audiences(id,brand_id,kind,name,name_key,member_count,created_at,updated_at) VALUES(?,'globalvet','list','Prueba','prueba',2,?,?)",
  ).run(listId, Date.now(), Date.now());
  for (const username of ['bea', 'dora'])
    db.prepare('INSERT INTO audience_members(audience_id,contact_id,added_at) VALUES(?,?,?)').run(
      listId,
      contactOf(username).id,
      Date.now(),
    );
  // Copias viejas de limpiezas anteriores: pasado el plazo sólo quedan las tres más recientes.
  for (const n of [1, 2, 3, 4]) {
    const old = join(dir, 'backups', 'limpieza-2025010' + n + 'T000000Z');
    mkdirSync(old, { recursive: true });
    writeFileSync(
      join(old, 'manifest.json'),
      JSON.stringify({
        createdAt: Date.UTC(2025, 0, n),
        brandId: 'otra',
        brandName: 'Otra',
        state: 'done',
        summary: {},
      }),
    );
  }

  // ---- Sólo administración ------------------------------------------------------------------------------------------
  await call(origin, '/api/limpieza?brand=globalvet', { cookie: luis.cookie, expected: 403 });
  await call(origin, '/api/limpieza/preview', {
    cookie: luis.cookie,
    body: { brandId: 'globalvet', keep: [] },
    expected: 403,
  });
  await call(origin, '/api/limpieza', { expected: 401 });

  // ---- Lo que hay ---------------------------------------------------------------------------------------------------
  let view = await call(origin, '/api/limpieza?brand=globalvet', { cookie: admin });
  assert.equal(view.brand.id, 'globalvet');
  assert.equal(view.blocked, null);
  assert.equal(view.totals.contacts, 4);
  assert.equal(view.totals.conversations, 4);
  assert.equal(view.contacts.length, 4);
  const row = view.contacts.find(c => c.id === doraContact);
  assert.equal(row.name, 'Dora Luna');
  assert.equal(row.kind, 'lab');
  assert.equal(
    view.contacts.find(c => c.id === contactOf('cris').id).kind,
    'whatsapp',
    'WhatsApp real aunque no haya teléfono',
  );
  assert.equal(view.contacts[0].id, contactOf('cris').id, 'los de WhatsApp real van primero');
  assert.equal(view.brand.realMode, false);
  assert.equal(row.conversations, 1);
  assert.equal(row.orders, 1);
  assert.ok(!('phone' in row) && !('email' in row), 'la lista no trae teléfonos ni correos completos');
  assert.deepEqual(view.history, []);

  // ---- Vista previa: dice lo que pasaría y no cambia nada -----------------------------------------------------------
  const before = {
    contacts: count('SELECT count(*) n FROM contacts'),
    conversations: count('SELECT count(*) n FROM conversations'),
    messages: count('SELECT count(*) n FROM messages'),
    users: count('SELECT count(*) n FROM users'),
    events: count('SELECT count(*) n FROM domain_events'),
  };
  let plan = await call(origin, '/api/limpieza/preview', {
    cookie: admin,
    body: { brandId: 'globalvet', keep: [doraContact] },
  });
  assert.equal(plan.kept, 1);
  assert.equal(plan.summary.contacts, 3);
  assert.equal(plan.summary.conversations, 3);
  assert.equal(plan.summary.orders, 2, 'el pedido pagado de Bea y el que el asistente le abrió a Cris');
  assert.equal(plan.summary.enrollments, 1);
  assert.equal(plan.summary.files, 1);
  assert.equal(plan.summary.profiles, 2, 'Bea y Cris; Luis sigue teniendo un chat en otra marca');
  assert.ok(plan.summary.messages >= 6);
  assert.equal(plan.files, 1);
  assert.match(plan.previewToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    plan.removed.map(c => c.name).sort(),
    ['Bea Soto', 'Cris Vega', 'Luis Ramos'],
    'con nombre, quién se va',
  );
  assert.ok(plan.removed.every(c => !('phone' in c)));
  assert.deepEqual(
    {
      contacts: count('SELECT count(*) n FROM contacts'),
      conversations: count('SELECT count(*) n FROM conversations'),
      messages: count('SELECT count(*) n FROM messages'),
      users: count('SELECT count(*) n FROM users'),
      events: count('SELECT count(*) n FROM domain_events'),
    },
    before,
    'la vista previa no borra nada',
  );
  assert.equal(readdirSync(join(dir, 'backups')).length, 4, 'la vista previa no guarda copias');
  // un contacto que no es de la marca no se puede «conservar»
  await call(origin, '/api/limpieza/preview', {
    cookie: admin,
    body: { brandId: 'globalvet', keep: [randomUUID()] },
    expected: 409,
  });

  // ---- Borrar exige el nombre y el sello vigente --------------------------------------------------------------------
  const wrong = await call(origin, '/api/limpieza/apply', {
    cookie: admin,
    body: { brandId: 'globalvet', keep: [doraContact], previewToken: plan.previewToken, confirm: 'otra cosa' },
    expected: 400,
  });
  assert.equal(wrong.code, 'confirm_mismatch');
  await cris.say('¿Sigue disponible?'); // algo cambió después de la vista previa
  const stale = await call(origin, '/api/limpieza/apply', {
    cookie: admin,
    body: { brandId: 'globalvet', keep: [doraContact], previewToken: plan.previewToken, confirm: brandName },
    expected: 409,
  });
  assert.equal(stale.code, 'stale_preview');
  assert.equal(count("SELECT count(*) n FROM contacts WHERE brand_id='globalvet'"), 4, 'nada se borró');
  await until(
    () => count("SELECT count(*) n FROM jobs WHERE status IN ('pending','running')") === 0,
    'que el asistente termine de contestar',
    { logs: server.logs },
  ).catch(() => {});

  let done = null;
  for (let attempt = 0; attempt < 5 && !done; attempt++) {
    plan = await call(origin, '/api/limpieza/preview', {
      cookie: admin,
      body: { brandId: 'globalvet', keep: [doraContact] },
    });
    const response = await fetch(origin + '/api/limpieza/apply', {
      method: 'POST',
      headers: { Cookie: admin, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brandId: 'globalvet',
        keep: [doraContact],
        previewToken: plan.previewToken,
        confirm: brandName.toUpperCase(),
      }),
    });
    const result = await response.json();
    if (response.status === 200) done = result;
    else assert.equal(result.code, 'stale_preview', JSON.stringify(result)); // el asistente contestó entre medias
  }
  assert.ok(done, 'la limpieza se aplicó');
  assert.equal(done.summary.contacts, 3);
  assert.equal(done.summary.conversations, 3);
  assert.equal(done.files, 1);
  assert.match(done.backup, /^backups\/limpieza-\d{8}T\d{6}Z\/$/);
  assert.equal(done.seats.length, 1);

  // ---- Después ------------------------------------------------------------------------------------------------------
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [], 'ninguna llave foránea rota');
  assert.equal(count("SELECT count(*) n FROM contacts WHERE brand_id='globalvet'"), 1);
  assert.equal(count("SELECT count(*) n FROM conversations WHERE brand_id='globalvet'"), 1);
  assert.equal(count('SELECT count(*) n FROM messages WHERE conversation_id=?', dora.conv.id), doraMessages);
  assert.equal(count("SELECT count(*) n FROM orders WHERE id=? AND status='paid'", doraOrder.id), 1);
  assert.equal(count("SELECT count(*) n FROM enrollments WHERE order_id=? AND status='enrolled'", doraOrder.id), 1);
  assert.equal(count('SELECT count(*) n FROM orders WHERE id=?', beaOrder.id), 0);
  assert.equal(count("SELECT count(*) n FROM orders WHERE brand_id='globalvet'"), 1);
  assert.equal(count("SELECT count(*) n FROM opportunities WHERE brand_id='globalvet'"), 1);
  assert.equal(
    count("SELECT count(*) n FROM reply_log WHERE brand_id='globalvet' AND conversation_id<>?", dora.conv.id),
    0,
  );
  // perfiles: Bea y Cris se fueron; Luis se queda porque tiene un chat en otra marca; Dora y el equipo, intactos
  assert.deepEqual(
    db
      .prepare("SELECT username FROM users WHERE username IN ('luis','bea','cris','dora','admin') ORDER BY username")
      .all()
      .map(u => u.username),
    ['admin', 'dora', 'luis'],
  );
  assert.equal(count('SELECT count(*) n FROM conversations WHERE id=?', luisOther.id), 1, 'la otra marca no se tocó');
  assert.equal(count('SELECT count(*) n FROM contacts WHERE brand_id=?', other.brand_id), 1);
  assert.ok(count('SELECT count(*) n FROM messages WHERE conversation_id=?', luisOther.id) >= 1);
  // el lugar de Bea volvió; el de Dora sigue ocupado
  assert.equal(
    db.prepare('SELECT available_seats s FROM editions WHERE id=?').get(bea.conv.edition_id).s,
    seatsStart - 1,
  );
  assert.equal(
    count("SELECT count(*) n FROM domain_events WHERE type='edicion.cupo_cambiado' AND source='limpieza'"),
    1,
    'el lugar devuelto queda en el historial de cupo',
  );
  // la lista quedó con su cuenta al día
  assert.equal(db.prepare('SELECT member_count n FROM audiences WHERE id=?').get(listId).n, 1);
  assert.equal(count('SELECT count(*) n FROM audience_members WHERE audience_id=?', listId), 1);
  // de las copias viejas quedan las más recientes: tres carpetas en total, contando la de hoy
  assert.deepEqual(
    readdirSync(join(dir, 'backups'))
      .filter(name => name.startsWith('limpieza-2025'))
      .sort(),
    ['limpieza-20250103T000000Z', 'limpieza-20250104T000000Z'],
  );
  // el archivo salió de uploads/ y quedó junto a la copia
  assert.ok(!existsSync(join(dir, 'uploads', beaFile.storage_name)));
  const folder = join(dir, done.backup);
  assert.ok(existsSync(join(folder, 'laboratorio.sqlite')));
  assert.ok(existsSync(join(folder, 'manifest.json')));
  assert.ok(existsSync(join(folder, 'uploads', beaFile.storage_name)));
  // el catálogo y el conocimiento siguen ahí; lo que se borró ya no se puede abrir; quien se conserva sigue entrando
  assert.ok(count("SELECT count(*) n FROM courses WHERE brand_id='globalvet'") > 0);
  await call(origin, '/api/auth/login', { body: { username: 'bea', password: PASSWORD }, expected: 401 });
  await call(origin, '/api/auth/login', { body: { username: 'dora', password: PASSWORD } });
  await dora.say('Sigo aquí');
  await call(origin, '/api/crm?brand=globalvet', { cookie: admin });

  view = await call(origin, '/api/limpieza?brand=globalvet', { cookie: admin });
  assert.equal(view.totals.contacts, 1);
  assert.equal(view.history.length, 1);
  assert.equal(view.history[0].summary.contacts, 3);
  assert.equal(count("SELECT count(*) n FROM audit WHERE action='limpieza.apply'"), 1);

  // ---- Con el modo real encendido se puede, pero hay que decir expresamente que se sabe ------------------------------
  db.prepare(
    "INSERT INTO brand_real_mode(brand_id,enabled,payment_instructions,revision,updated_at) VALUES('globalvet',1,'',1,?) " +
      'ON CONFLICT(brand_id) DO UPDATE SET enabled=1',
  ).run(Date.now());
  view = await call(origin, '/api/limpieza?brand=globalvet', { cookie: admin });
  assert.equal(view.blocked, null);
  assert.equal(view.brand.realMode, true);
  await until(
    () => count("SELECT count(*) n FROM jobs WHERE status IN ('pending','running')") === 0,
    'que el asistente termine de contestar',
    { logs: server.logs },
  ).catch(() => {});
  plan = await call(origin, '/api/limpieza/preview', { cookie: admin, body: { brandId: 'globalvet', keep: [] } });
  assert.equal(plan.realMode, true);
  assert.equal(plan.summary.contacts, 1);
  const unsure = await call(origin, '/api/limpieza/apply', {
    cookie: admin,
    body: { brandId: 'globalvet', keep: [], previewToken: plan.previewToken, confirm: brandName },
    expected: 400,
  });
  assert.equal(unsure.code, 'real_ack_required');
  assert.equal(
    count("SELECT count(*) n FROM contacts WHERE brand_id='globalvet'"),
    1,
    'sin la casilla no se borra nada',
  );
  let last = null;
  for (let attempt = 0; attempt < 3 && !last; attempt++) {
    plan = await call(origin, '/api/limpieza/preview', { cookie: admin, body: { brandId: 'globalvet', keep: [] } });
    const response = await fetch(origin + '/api/limpieza/apply', {
      method: 'POST',
      headers: { Cookie: admin, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brandId: 'globalvet',
        keep: [],
        previewToken: plan.previewToken,
        confirm: brandName,
        acknowledgeReal: true,
      }),
    });
    const result = await response.json();
    if (response.status === 200) last = result;
    else assert.equal(result.code, 'stale_preview', JSON.stringify(result));
  }
  assert.ok(last, 'con la casilla, la limpieza se aplicó');
  assert.equal(count("SELECT count(*) n FROM contacts WHERE brand_id='globalvet'"), 0);
  assert.equal(count("SELECT count(*) n FROM conversations WHERE brand_id='globalvet'"), 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [], 'ninguna llave foránea rota');
  await call(origin, '/api/auth/login', { body: { username: 'dora', password: PASSWORD }, expected: 401 });
});

// Membresía por marca (docs/PLAN_MEMBRESIA.md): la ficha del club de cada consultora y cuándo la menciona el asistente.
// Lo que se comprueba: nace apagada y vacía; sólo administración la guarda y sólo de sus marcas; nada se inventa (un
// dato vacío no se dice); el asistente la menciona UNA vez por conversación, sólo en los momentos previstos, nunca al
// pasar a una persona ni después de una pregunta, y nunca en otra marca. Datos inventados (un club que no existe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as copy from '../server/reply-copy.mjs';
import {
  cleanMembership,
  endsAsking,
  isFieldError,
  membershipMentioned,
  membershipMoment,
  membershipReady,
} from '../server/lib/membership.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const CLUB = {
  enabled: true,
  name: 'Club Ejemplo Vet',
  url: 'https://club.ejemplo-vet.test/inicio',
  summary: 'Nuestra plataforma con cursos grabados para estudiar a tu ritmo.',
  monthly: 199,
  annual: 1899,
  includes: 'Más de 40 cursos grabados\n- Constancia digital\n',
  liveDiscountPct: 20,
  trial: 'Registro gratis con un curso para empezar',
};
const MENTION = /también tenemos \*?Club Ejemplo Vet/;

test('ficha y texto (funciones puras): se limpia lo que escribe una persona y nada se inventa', () => {
  const m = cleanMembership(CLUB);
  assert.deepEqual(m, {
    enabled: 1,
    name: 'Club Ejemplo Vet',
    url: 'https://club.ejemplo-vet.test/inicio',
    summary: 'Nuestra plataforma con cursos grabados para estudiar a tu ritmo',
    monthly_cents: 19900,
    annual_cents: 189900,
    currency: 'MXN',
    includes: 'Más de 40 cursos grabados\nConstancia digital',
    live_discount_pct: 20,
    trial: 'Registro gratis con un curso para empezar',
  });
  assert.ok(membershipReady(m));
  // el enlace: sin protocolo se completa; sólo https, sin usuario, sin direcciones internas
  assert.equal(cleanMembership({ url: 'club.ejemplo-vet.test' }).url, 'https://club.ejemplo-vet.test');
  const bad = (input, field) => {
    try {
      cleanMembership(input);
    } catch (e) {
      assert.ok(isFieldError(e), String(e));
      assert.equal(e.field, field, e.message);
      return;
    }
    assert.fail('debió rechazarse: ' + JSON.stringify(input));
  };
  bad({ url: 'http://club.ejemplo-vet.test' }, 'url');
  bad({ url: 'https://usuario:clave@club.ejemplo-vet.test' }, 'url');
  bad({ url: 'https://localhost/club' }, 'url');
  bad({ url: 'https://10.0.0.8/club' }, 'url');
  bad({ url: 'javascript:alert(1)' }, 'url');
  bad({ name: 'x'.repeat(61) }, 'name');
  bad({ monthly: 'gratis' }, 'monthly');
  bad({ annual: -5 }, 'annual');
  bad({ liveDiscountPct: 95 }, 'liveDiscountPct');
  bad({ liveDiscountPct: 12.5 }, 'liveDiscountPct');
  bad({ includes: Array(7).fill('Algo').join('\n') }, 'includes');
  bad({ summary: 'Es un chat de prueba' }, 'summary');
  bad({ enabled: 'sí' }, 'enabled');
  // precio vacío o cero = no se dice
  assert.equal(cleanMembership({ monthly: '', annual: 0 }).monthly_cents, null);
  assert.equal(cleanMembership({ monthly: '', annual: 0 }).annual_cents, null);
  assert.equal(cleanMembership({ monthly: '$1,899.50' }).monthly_cents, 189950);

  // el texto: con todo
  const ctx = { style: { emojis: true, tone: 'vendedor' } };
  const full = copy.membership(ctx, m, 'price');
  assert.match(
    full,
    /^💡 Otra opción, por si te acomoda más: también tenemos \*Club Ejemplo Vet\*, nuestra plataforma/,
  );
  assert.match(full, /💳 \$199\.00 MXN al mes o \$1,899\.00 MXN al año/);
  assert.match(full, /✅ Más de 40 cursos grabados\n✅ Constancia digital/);
  assert.match(full, /🎟️ Con la membresía tienes 20 % de descuento en los cursos en vivo/);
  assert.match(full, /🎁 Registro gratis con un curso para empezar/);
  assert.match(full, /👉 Conócela aquí: https:\/\/club\.ejemplo-vet\.test\/inicio$/);
  // sólo nombre y enlace: ni precio, ni descuento, ni renglones que nadie escribió
  const bare = copy.membership(
    { style: { emojis: false } },
    cleanMembership({ name: 'Club', url: 'club.ejemplo-vet.test' }),
    'bought',
  );
  assert.equal(
    bare,
    'Por cierto, por si te interesa seguir aprendiendo: también tenemos Club.\n\nConócela aquí: https://club.ejemplo-vet.test',
  );
  assert.doesNotMatch(bare, /\$|descuento|%/);
  // sin nombre o sin enlace no hay nada que decir
  assert.equal(copy.membership(ctx, cleanMembership({ name: 'Club' }), 'later'), '');
  assert.equal(copy.membership(ctx, cleanMembership({ url: 'club.ejemplo-vet.test' }), 'later'), '');
  // una sigla no se pasa a minúsculas
  assert.match(
    copy.membership(ctx, { name: 'Club', url: 'https://c.test', summary: 'IPCIL en línea' }, 'later'),
    /, IPCIL en línea\./,
  );

  // ¿la respuesta termina preguntando? (se mira el último párrafo, sin contar una nota entre paréntesis)
  assert.equal(endsAsking('Con gusto.\n\n¿Qué tema te interesa? Así te digo cuál te conviene.'), true);
  assert.equal(
    endsAsking('El precio es X.\n\n¿Te cuento las fechas?\n\n(Precio de ejemplo: este es un chat de prueba.)'),
    true,
  );
  assert.equal(endsAsking('¿Lo pensaste?\n\nCuando quieras seguir, escribe Quiero inscribirme.'), false);
  assert.equal(endsAsking('Te entiendo.\n\n(Precio de ejemplo: este es un chat de prueba.)'), false);
  assert.equal(endsAsking(''), false);

  // los momentos
  assert.equal(membershipMoment({ intent: 'later' }), 'later');
  assert.equal(membershipMoment({ intent: 'objection' }), 'price');
  assert.equal(membershipMoment({ intent: 'objection', timeObjection: true }), 'time');
  assert.equal(membershipMoment({ intent: 'recording' }), 'recording');
  assert.equal(membershipMoment({ intent: 'courses' }), 'courses');
  assert.equal(membershipMoment({ intent: 'thanks', bought: true }), 'bought');
  assert.equal(membershipMoment({ intent: 'thanks' }), null, 'las gracias de quien no ha pagado no son un momento');
  for (const intent of ['price', 'schedule', 'enroll', 'greeting', 'human', 'unknown', 'payment', 'opt_out'])
    assert.equal(membershipMoment({ intent, bought: true }), null, intent);
});

test('en el servidor: apagada por omisión, sólo administración la guarda y el asistente la menciona una sola vez', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-membresia-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  assertSchemaCurrent(db);
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const staff = async (username, brand) => {
    const cookie = await register(username, 'Equipo ' + username);
    const id = db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
    db.prepare("UPDATE users SET role='agent' WHERE id=?").run(id);
    db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(id, brand);
    return cookie;
  };
  const chat = async (cookie, courseId = 'aves') => {
    const id = (await call(origin, '/api/conversations', { cookie, body: { courseId, channel: 'whatsapp' } }))
      .conversation.id;
    const say = async text => {
      const n = db.prepare('SELECT count(*) n FROM reply_log WHERE conversation_id=?').get(id).n;
      await call(origin, '/api/conversations/' + id + '/messages', {
        cookie,
        body: { text, clientRef: randomUUID() },
        expected: 201,
      });
      await until(
        () => db.prepare('SELECT count(*) n FROM reply_log WHERE conversation_id=?').get(id).n > n,
        'respuesta a «' + text + '»',
        { logs: server.logs },
      );
      const log = db
        .prepare('SELECT * FROM reply_log WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1')
        .get(id);
      const sent = db
        .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq")
        .all(id);
      return { log, text: sent.at(-1)?.text || '', sources: JSON.parse(log.sources || '[]') };
    };
    return { id, say };
  };
  const put = (cookie, brandId, body, expected = 200) =>
    call(origin, '/api/membresia/' + brandId, { cookie, method: 'PUT', body, expected });

  // 1) nace apagada y vacía en todas las marcas
  let v = await call(origin, '/api/membresia', { cookie: admin });
  assert.equal(v.canManage, true);
  assert.equal(v.brands.length, 3, 'las tres marcas de demostración');
  assert.deepEqual(
    v.moments.map(m => m.id),
    ['later', 'price', 'time', 'recording', 'courses', 'bought'],
  );
  for (const b of v.brands) {
    assert.equal(b.enabled, false, b.brandName);
    assert.equal(b.name, '');
    assert.equal(b.revision, 0);
    assert.equal(b.preview, '');
    assert.equal(b.ready, false);
  }

  // 2) sin ficha, el asistente no dice nada del club
  const before = await chat(await register('antes', 'Antes Ejemplo'));
  await before.say('Hola');
  const calm = await before.say('Lo voy a pensar, gracias');
  assert.equal(calm.log.intent, 'later', calm.log.reason);
  assert.doesNotMatch(calm.text, /también tenemos|Conócela aquí/);

  // 3) guardar: validación, revisión, permisos y alcance
  await put(admin, 'globalvet', { ...CLUB, name: '', expectedRevision: 0 }, 400); // encender sin nombre
  await put(admin, 'globalvet', { ...CLUB, url: 'http://club.ejemplo-vet.test', expectedRevision: 0 }, 400);
  await put(admin, 'globalvet', { ...CLUB, summary: 'Precios de ejemplo', expectedRevision: 0 }, 400);
  await put(admin, 'globalvet', { ...CLUB, expectedRevision: 7 }, 409);
  await put(admin, 'no-existe', { ...CLUB, expectedRevision: 0 }, 404);
  const agent = await staff('asesor-gv', 'globalvet');
  await put(agent, 'globalvet', { ...CLUB, expectedRevision: 0 }, 403);
  await call(origin, '/api/membresia/preview', {
    cookie: agent,
    body: { ...CLUB, brandId: 'globalvet' },
    expected: 403,
  });
  await call(origin, '/api/membresia', { expected: 401 });
  assert.equal(db.prepare('SELECT count(*) n FROM brand_memberships').get().n, 0, 'nada se guardó con los rechazos');

  // vista previa: no guarda nada
  const pre = await call(origin, '/api/membresia/preview', {
    cookie: admin,
    body: { ...CLUB, brandId: 'globalvet', moment: 'time' },
  });
  assert.match(
    pre.text,
    /Si los horarios en vivo no te acomodan, hay otra opción: también tenemos \*Club Ejemplo Vet\*/,
  );
  assert.equal(db.prepare('SELECT count(*) n FROM brand_memberships').get().n, 0);

  // se puede guardar apagada y a medias (sin enlace), para terminarla después
  let saved = (await put(admin, 'globalvet', { name: 'Club Ejemplo Vet', enabled: false, expectedRevision: 0 })).brand;
  assert.equal(saved.revision, 1);
  assert.equal(saved.enabled, false);
  assert.deepEqual(saved.missing, ['el enlace donde se ve']);
  saved = (await put(admin, 'globalvet', { ...CLUB, expectedRevision: 1 })).brand;
  assert.equal(saved.revision, 2);
  assert.equal(saved.enabled, true);
  assert.equal(saved.monthly, 199);
  assert.equal(saved.annual, 1899);
  assert.equal(saved.liveDiscountPct, 20);
  assert.equal(saved.updatedByName, 'Administración');
  assert.match(saved.preview, MENTION);
  assert.equal(saved.mentions30, 0);

  // el equipo de la marca la ve, sin poder cambiarla; y sólo la de su marca
  const seen = await call(origin, '/api/membresia', { cookie: agent });
  assert.equal(seen.canManage, false);
  assert.deepEqual(
    seen.brands.map(b => b.brandId),
    ['globalvet'],
  );
  assert.equal(seen.brands[0].name, 'Club Ejemplo Vet');

  // 4) el asistente: no en el saludo ni en el precio; sí cuando dice que está caro, y una sola vez
  const ana = await chat(await register('ana', 'Ana Ejemplo'));
  const hello = await ana.say('Hola');
  assert.doesNotMatch(hello.text, MENTION, 'el saludo no lleva la membresía');
  const price = await ana.say('¿Cuánto cuesta?');
  assert.equal(price.log.intent, 'price');
  assert.doesNotMatch(price.text, MENTION, 'el precio no lleva la membresía');
  const expensive = await ana.say('Está muy caro');
  assert.equal(expensive.log.intent, 'objection', expensive.log.reason);
  assert.match(expensive.text, /El precio vigente de/, 'primero la respuesta de siempre');
  assert.match(expensive.text, /💡 Otra opción, por si te acomoda más: también tenemos \*Club Ejemplo Vet\*/);
  assert.match(expensive.text, /💳 \$199\.00 MXN al mes o \$1,899\.00 MXN al año/);
  assert.match(expensive.text, /Conócela aquí: https:\/\/club\.ejemplo-vet\.test\/inicio$/);
  assert.deepEqual(
    expensive.sources.find(s => s.type === 'membership'),
    { type: 'membership', moment: 'price', revision: 2 },
  );
  assert.match(expensive.log.reason, /Se menciona la membresía de la marca/);
  const think = await ana.say('Lo voy a pensar');
  assert.equal(think.log.intent, 'later');
  assert.doesNotMatch(think.text, MENTION, 'ya se le mencionó en esta conversación: no se repite');
  assert.equal(
    think.sources.some(s => s.type === 'membership'),
    false,
  );

  // 5) «lo pienso» en otra conversación sí la lleva; pedir una persona, nunca
  const beto = await chat(await register('beto', 'Beto Ejemplo'));
  await beto.say('Hola');
  const later = await beto.say('Lo voy a pensar, gracias');
  assert.equal(later.log.intent, 'later');
  assert.match(later.text, /💡 Mientras lo decides, te cuento algo más: también tenemos \*Club Ejemplo Vet\*/);
  const carla = await chat(await register('carla', 'Carla Ejemplo'));
  await carla.say('Hola');
  const human = await carla.say('Quiero hablar con un asesor');
  assert.equal(human.log.action, 'escalated');
  assert.doesNotMatch(human.text, MENTION, 'al pasar a una persona no se menciona');

  // 6) otra marca (sin ficha) no la menciona aunque el momento sea el mismo
  const otherCourse = db.prepare("SELECT id FROM courses WHERE brand_id='odonteck' LIMIT 1").get().id;
  const otra = await chat(await register('otra', 'Otra Ejemplo'), otherCourse);
  await otra.say('Hola');
  const otherLater = await otra.say('Lo voy a pensar, gracias');
  assert.equal(otherLater.log.intent, 'later');
  assert.doesNotMatch(otherLater.text, /también tenemos|Conócela aquí/);

  // 6b) si una persona del equipo ya mandó el enlace (nivel «Sugerir», o por su cuenta), cuenta como mencionada
  const dora = await chat(await register('dora', 'Dora Ejemplo'));
  await dora.say('Hola');
  assert.equal(membershipMentioned(db, dora.id, CLUB.url), false);
  assert.equal(membershipMentioned(db, ana.id, CLUB.url), true, 'la que salió sola');
  await call(origin, '/api/conversations/' + dora.id + '/messages', {
    cookie: admin,
    body: { text: 'Te dejo también nuestro club: ' + CLUB.url, clientRef: randomUUID(), asAgent: true },
    expected: 201,
  });
  assert.equal(membershipMentioned(db, dora.id, CLUB.url), true, 'el enlace ya se le mandó');
  assert.equal(membershipMentioned(db, dora.id), false, 'sin enlace sólo cuenta lo que salió solo');

  // 7) el simulador de administración la enseña (así se puede probar antes de que llegue un cliente)
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', courseId: 'aves', text } }))
      .result;
  const busy = await sim('No puedo a esa hora, trabajo de noche');
  assert.match(busy.reply, /Si los horarios en vivo no te acomodan, hay otra opción: también tenemos/, busy.reason);
  const recorded = await sim('¿Queda grabado?');
  assert.equal(recorded.intent, 'recording');
  assert.match(recorded.reply, /Y si prefieres estudiar a tu ritmo: también tenemos/);
  const more = await sim('¿Tienen más cursos?');
  assert.equal(more.intent, 'courses');
  assert.match(more.reply, /Y si quieres ver más temas: también tenemos/);
  // una respuesta que termina preguntándole algo no la lleva: la pregunta es lo último que lee
  const which = await sim('¿cuál me recomiendas?');
  assert.equal(which.intent, 'courses');
  assert.match(which.reply, /¿Qué tema te interesa\?/);
  assert.doesNotMatch(which.reply, MENTION);
  // y fuera de los momentos previstos, nada
  for (const text of ['gracias', 'no gracias', '¿cuánto dura?', '¿qué temas ven?', '¿cuándo empieza?'])
    assert.doesNotMatch((await sim(text)).reply, MENTION, text);

  // 7b) las gracias de quien ya pagó (o tiene su pago en revisión) sí la llevan; al armar el pedido, no
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, linkHours: 48, expectedRevision: 0 },
  });
  const eva = await chat(await register('eva', 'Eva Ejemplo'));
  await eva.say('Hola');
  const order = await eva.say('Quiero inscribirme');
  assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE conversation_id=?').get(eva.id).n, 1);
  assert.doesNotMatch(order.text, MENTION, 'el mensaje del pedido no lleva la membresía');
  db.prepare("UPDATE orders SET status='review' WHERE conversation_id=?").run(eva.id);
  const grateful = await eva.say('Muchas gracias');
  assert.equal(grateful.log.intent, 'thanks', grateful.log.reason);
  assert.match(
    grateful.text,
    /Por cierto, por si te interesa seguir aprendiendo: también tenemos \*Club Ejemplo Vet\*/,
  );
  assert.equal(grateful.sources.find(s => s.type === 'membership').moment, 'bought');

  // 8) la cuenta de menciones y apagarla
  v = await call(origin, '/api/membresia', { cookie: admin });
  assert.equal(v.brands.find(b => b.brandId === 'globalvet').mentions30, 3, 'Ana, Beto y Eva');
  saved = (await put(admin, 'globalvet', { ...CLUB, enabled: false, expectedRevision: 2 })).brand;
  assert.equal(saved.enabled, false);
  assert.equal(saved.name, 'Club Ejemplo Vet', 'apagarla no borra la ficha');
  const dani = await chat(await register('dani', 'Dani Ejemplo'));
  await dani.say('Hola');
  const off = await dani.say('Lo voy a pensar, gracias');
  assert.doesNotMatch(off.text, MENTION, 'apagada, no se menciona');
});

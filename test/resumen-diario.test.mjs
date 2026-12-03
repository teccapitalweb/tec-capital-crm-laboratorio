// Resumen diario (docs/PLAN_RESUMEN_DIARIO.md): el texto y los datos de la plantilla son funciones puras; en un servidor
// real cada persona configura el suyo (hora, marcas, partes, canal), «Mandarme uno ahora» deja un aviso en la app con el
// texto completo, el reloj manda uno por persona, marca y día a la hora elegida y no lo repite, por WhatsApp sólo con la
// plantilla aprobada y el número real (si no, cae a aviso y dice por qué), y la persona cliente no entra. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  dayStart,
  digestText,
  digestTitle,
  localParts,
  templateParams,
  DEFAULT_PARTS,
} from '../server/modules/resumen-diario/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const D = {
  brandId: 'globalvet',
  brandName: 'GlobalVet',
  dayLabel: 'viernes, 28 de noviembre',
  conversations: 14,
  price: 6,
  enroll: 3,
  payments: 2,
  amountCents: 119800,
  currency: 'MXN',
  autoReplies: 9,
  handled: 14,
  prev: { conversations: 9 },
  waiting: 2,
  next: [
    { who: 'Rosa Lira', why: 'lleva 3 h esperando' },
    { who: 'Luis Ramos', why: 'pidió precio · sin pedido' },
  ],
};

test('texto del resumen, datos de la plantilla y título del aviso', () => {
  const t = digestText(D);
  assert.match(
    t,
    /^📋 \*Resumen de hoy · GlobalVet\*\nviernes, 28 de noviembre\n\n💬 \*14\* conversaciones nuevas \(ayer 9 ↑\)\n/,
  );
  assert.match(
    t,
    /💲 \*6\* pidieron precio · \*3\* quisieron inscribirse\n💳 \*2 pagos confirmados\* · \*\$1,198\.00 MXN\*\n🤖 El asistente contestó solo \*9 de 14\*\n⏱ Sin respuesta ahora: \*2\*\n\n\*Qué toca mañana\*\n1️⃣ Rosa Lira · lleva 3 h esperando\n2️⃣ Luis Ramos/,
  );
  const quiet = digestText({ ...D, payments: 0, amountCents: 0, handled: 0, next: [], prev: { conversations: 14 } });
  assert.match(quiet, /💳 Sin pagos hoy\n🤖 Sin conversaciones atendidas hoy/);
  assert.match(quiet, /\(ayer 14 =\)/);
  assert.match(quiet, /Nada urgente para mañana ✅$/);
  const less = digestText(D, { ...DEFAULT_PARTS, compare: false, next: false, payments: false });
  assert.doesNotMatch(less, /ayer|Qué toca|💳/);
  const p = templateParams(D);
  assert.equal(p.length, 8);
  assert.deepEqual(p.slice(0, 3), ['GlobalVet', 'viernes, 28 de noviembre', '14 conversaciones nuevas (ayer 9 ↑)']);
  assert.equal(p[4], '2 pagos confirmados, $1,198.00 MXN');
  assert.equal(p[7], '1. Rosa Lira (lleva 3 h esperando) · 2. Luis Ramos (pidió precio · sin pedido)');
  assert.ok(
    p.every(x => !/\n/.test(x)),
    'ningún dato de plantilla lleva saltos de línea',
  );
  assert.equal(
    digestTitle(D),
    'Resumen de hoy · GlobalVet: 14 conversaciones · 2 pagos ($1,198.00 MXN) · 2 sin respuesta',
  );
  // el día local y su inicio, en la zona de la marca
  const t0 = Date.UTC(2026, 10, 29, 3, 30); // 28 nov 21:30 en el centro de México (UTC−6)
  assert.equal(localParts(t0, 'America/Mexico_City').key, '2026-11-28');
  assert.equal(localParts(t0, 'America/Mexico_City').h, 21);
  assert.equal(dayStart(t0, 'America/Mexico_City'), Date.UTC(2026, 10, 28, 6, 0));
  assert.equal(localParts(t0, 'zona/invalida').key, '2026-11-28', 'una zona rara cae a la del centro de México');
});

test('en el servidor: ajustes propios, «mandarme uno ahora», el reloj a la hora elegida sin repetir, y WhatsApp sólo con plantilla aprobada', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-resumen-'));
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
  const ana = (
    await call(origin, '/api/auth/register', { body: { username: 'ana', name: 'Ana Ruiz', password: PASSWORD } })
  ).cookie;
  const conv = (
    await call(origin, '/api/conversations', { cookie: ana, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: ana,
    body: { text: '¿Cuánto cuesta el curso?', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () => db.prepare("SELECT count(*) n FROM reply_log WHERE conversation_id=? AND intent='price'").get(conv.id).n > 0,
    'la respuesta del precio',
    { logs: server.logs },
  );

  // la vista: ajustes apagados por omisión, marcas, plantilla pendiente y la vista previa con las cifras de hoy
  let v = await call(origin, '/api/resumen-diario', { cookie: admin });
  assert.equal(v.settings.enabled, false);
  assert.equal(v.settings.hour, 21);
  assert.equal(v.settings.channel, 'app');
  assert.equal(v.settings.phone, undefined, 'el teléfono nunca vuelve completo');
  assert.ok(v.brands.some(b => b.id === 'globalvet'));
  assert.equal(v.template.name, 'resumen_diario');
  assert.match(v.template.body, /\{\{8\}\}/);
  assert.equal(v.template.brands.find(b => b.brandId === 'globalvet').approved, false);
  assert.match(v.preview, /Resumen de hoy · GlobalVet/);
  assert.match(v.preview, /\*1\* conversaciones nuevas/);
  assert.match(v.preview, /\*1\* pidieron precio/);
  assert.match(v.preview, /Qué toca mañana\*\n1️⃣ Ana Ruiz · pidió precio · sin pedido/);
  assert.deepEqual(v.runs, []);
  await call(origin, '/api/resumen-diario', { cookie: ana, expected: 403 });
  // una persona asesora configura el suyo, pero el canal de WhatsApp (número real de la marca hacia un teléfono que el CRM no comprueba) es sólo de administración
  const asesora = (
    await call(origin, '/api/auth/register', { body: { username: 'asesora', name: 'Asesora', password: PASSWORD } })
  ).cookie;
  const asesoraId = db.prepare("SELECT id FROM users WHERE username='asesora'").get().id;
  db.prepare("UPDATE users SET role='agent' WHERE id=?").run(asesoraId);
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(asesoraId, 'globalvet');
  await call(origin, '/api/resumen-diario', {
    cookie: asesora,
    method: 'PUT',
    body: { enabled: true, hour: 21, channel: 'whatsapp', phone: '5215512345678', expectedRevision: 0 },
    expected: 403,
  });
  assert.equal(
    (
      await call(origin, '/api/resumen-diario', {
        cookie: asesora,
        method: 'PUT',
        body: { enabled: true, hour: 21, channel: 'app', expectedRevision: 0 },
      })
    ).settings.channel,
    'app',
  );

  // guardar: validación y revisión
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: { enabled: true, hour: 25, expectedRevision: 0 },
    expected: 400,
  });
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: { enabled: true, hour: 21, channel: 'whatsapp', phone: '12', expectedRevision: 0 },
    expected: 400,
  });
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: { enabled: true, hour: 21, expectedRevision: 7 },
    expected: 409,
  });
  let saved = (
    await call(origin, '/api/resumen-diario', {
      cookie: admin,
      method: 'PUT',
      body: {
        enabled: true,
        hour: 21,
        minute: 0,
        scope: 'per_brand',
        channel: 'app',
        parts: { compare: false },
        expectedRevision: 0,
      },
    })
  ).settings;
  assert.equal(saved.enabled, true);
  assert.equal(saved.revision, 1);
  assert.equal(saved.parts.compare, false);
  assert.equal(saved.parts.next, true);

  // «mandarme uno ahora»: un aviso en la app con el texto completo, y queda en los últimos envíos
  const now = await call(origin, '/api/resumen-diario/send-now', { cookie: admin, body: { clientRef: randomUUID() } });
  assert.equal(now.sent.length, 3, 'una por marca: administración ve las tres marcas de demostración');
  assert.equal(now.sent[0].channel, 'app');
  assert.equal(now.sent[0].status, 'sent');
  assert.match(now.sent[0].text, /Resumen de hoy/);
  assert.doesNotMatch(now.sent[0].text, /ayer/, 'sin comparar con ayer');
  const notice = db
    .prepare(
      "SELECT * FROM notifications WHERE user_id=(SELECT id FROM users WHERE username='admin') AND kind='digest'",
    )
    .all();
  assert.ok(notice.length >= 1);
  assert.match(notice[0].title, /^Resumen de hoy · /);
  await call(origin, '/api/resumen-diario/send-now', {
    cookie: admin,
    body: { clientRef: randomUUID() },
    expected: 429,
  });
  v = await call(origin, '/api/resumen-diario', { cookie: admin });
  assert.ok(v.runs.length >= 1);
  assert.equal(v.runs[0].channel, 'app');

  // el reloj: a la hora elegida (en la zona de la marca) sale uno por marca y día; no se repite
  const p = localParts(Date.now(), 'America/Mexico_City');
  const hour = p.h,
    minute = p.min;
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: { enabled: true, hour, minute, scope: 'brand', brandId: 'globalvet', channel: 'app', expectedRevision: 1 },
  });
  await until(
    () =>
      db
        .prepare(
          "SELECT count(*) n FROM digest_runs WHERE run_key LIKE '%:scheduled' AND brand_id='globalvet' AND user_id=(SELECT id FROM users WHERE username='admin')",
        )
        .get().n >= 1,
    'el envío del reloj',
    { logs: server.logs, ms: 10_000 },
  );
  const scheduled = db
    .prepare(
      "SELECT * FROM digest_runs WHERE run_key LIKE '%:scheduled' AND brand_id='globalvet' AND user_id=(SELECT id FROM users WHERE username='admin')",
    )
    .all();
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].brand_id, 'globalvet');
  assert.equal(scheduled[0].for_day, p.key);
  await new Promise(r => setTimeout(r, 700));
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM digest_runs WHERE run_key LIKE '%:scheduled' AND brand_id='globalvet' AND user_id=(SELECT id FROM users WHERE username='admin')",
      )
      .get().n,
    1,
    'no se repite el mismo día',
  );
  // apagado o antes de la hora, el reloj no manda nada
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: { enabled: false, hour, minute, scope: 'brand', brandId: 'globalvet', channel: 'app', expectedRevision: 2 },
  });

  // WhatsApp sin plantilla aprobada: cae a aviso en la app y lo dice
  await call(origin, '/api/resumen-diario', {
    cookie: admin,
    method: 'PUT',
    body: {
      enabled: true,
      hour: 21,
      scope: 'single',
      channel: 'whatsapp',
      phone: '52 1 55 1234 5678',
      expectedRevision: 3,
    },
  });
  v = await call(origin, '/api/resumen-diario', { cookie: admin });
  assert.equal(v.settings.phoneMasked, '+52 ••• ••• 5678');
  await new Promise(r => setTimeout(r, 10_100)); // el tope de unos segundos de «mandarme uno ahora»
  const wa = await until(
    async () => {
      try {
        return await call(origin, '/api/resumen-diario/send-now', { cookie: admin, body: { clientRef: randomUUID() } });
      } catch {
        return null;
      }
    },
    'un segundo «mandarme uno ahora» pasado el tope',
    { logs: server.logs, ms: 40_000 },
  );
  assert.equal(wa.sent.length, 1, 'un solo mensaje con todas las marcas');
  assert.equal(wa.sent[0].channel, 'app');
  assert.match(wa.sent[0].detail, /Sin plantilla «resumen_diario» aprobada/);
  assert.match(wa.sent[0].text, /Resumen de hoy · Todas las marcas/);
});

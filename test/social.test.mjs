// Instagram y Facebook (Messenger) reales con un Meta de mentira (docs/PLAN_INSTAGRAM_MESSENGER.md): el aviso de Meta
// se traduce, entra un mensaje, nace el cliente y la conversación con su canal, el asistente contesta por la Send API de
// la página, y la ventana de 24 horas (7 días para una persona del equipo, con HUMAN_AGENT) se respeta.
// Nada sale a internet y todos los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { hmacHex, metaSocialEvents } from '../server/connectors.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';

const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, 7)]);
const TOKEN = 'EAAprueba0000000000000000000000token',
  PAGE_TOKEN = 'EAApagina000000000000000000000token',
  SECRET = 'app-secret-prueba',
  NUMBER = '109000000000001',
  PAGE = '410000000000001',
  IG = '178400000000001',
  PSID = '7000000000000001',
  IGSID = '8000000000000001';

test('el aviso de Meta de Instagram y Messenger se traduce al entrante de siempre (sin ecos ni confirmaciones)', () => {
  const events = metaSocialEvents({
    object: 'page',
    entry: [
      {
        id: PAGE,
        messaging: [
          {
            sender: { id: PSID },
            recipient: { id: PAGE },
            timestamp: 1700000000000,
            message: { mid: 'm_1', text: 'Hola' },
          },
          { sender: { id: PAGE }, recipient: { id: PSID }, message: { mid: 'm_2', text: 'eco', is_echo: true } },
          { sender: { id: PSID }, recipient: { id: PAGE }, delivery: { mids: ['m_9'] } },
          { sender: { id: PSID }, recipient: { id: PAGE }, read: { watermark: 1 } },
          {
            sender: { id: PSID },
            recipient: { id: PAGE },
            message: {
              mid: 'm_3',
              text: 'Quiero info',
              referral: { source: 'ADS', ad_id: '123', ads_context_data: { ad_title: 'Curso de aves' } },
            },
          },
          {
            sender: { id: PSID },
            recipient: { id: PAGE },
            postback: { mid: 'm_4', title: 'Ver precio', payload: 'x' },
          },
        ],
      },
    ],
  });
  assert.equal(events.length, 3, 'el eco, la entrega y la lectura no son mensajes de la persona');
  assert.deepEqual(
    events.map(e => [e.id, e.data.channel, e.data.from, e.data.to, e.data.kind, e.data.text]),
    [
      ['facebook:m_1', 'facebook', PSID, PAGE, 'text', 'Hola'],
      ['facebook:m_3', 'facebook', PSID, PAGE, 'text', 'Quiero info'],
      ['facebook:m_4', 'facebook', PSID, PAGE, 'button', 'Ver precio'],
    ],
  );
  assert.equal(events[0].data.social, true);
  assert.equal(events[0].data.at, 1700000000000);
  assert.deepEqual(events[1].data.referral, {
    source: 'ad',
    ad: 'Curso de aves',
    adId: '123',
    campaign: null,
    headline: null,
  });
  const [ig] = metaSocialEvents({
    object: 'instagram',
    entry: [
      { id: IG, messaging: [{ sender: { id: IGSID }, recipient: { id: IG }, message: { mid: 'ig_1', text: 'hola' } }] },
    ],
  });
  assert.equal(ig.data.channel, 'instagram');
  assert.equal(ig.id, 'instagram:ig_1');
  assert.deepEqual(
    metaSocialEvents({ object: 'whatsapp_business_account', entry: [] }),
    [],
    'WhatsApp sigue su camino',
  );
});

test('Instagram y Messenger de punta a punta con un Meta de mentira', async t => {
  // ---- Meta de mentira: el token de la página, la Send API y una imagen en su «CDN»
  const sent = [];
  let n = 0;
  const stub = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks),
        u = new URL(req.url, 'http://x'),
        send = (status, data) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(data));
        };
      if (u.pathname === '/cdn/foto.png') {
        res.writeHead(200, { 'content-type': 'image/png' });
        return res.end(PNG);
      }
      if (u.pathname === '/v25.0/' + PAGE && req.method === 'GET') {
        if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(401, { error: { code: 190 } });
        return send(200, { access_token: PAGE_TOKEN, id: PAGE });
      }
      if (u.pathname === '/v25.0/' + PAGE + '/messages' && req.method === 'POST') {
        if (req.headers.authorization !== 'Bearer ' + PAGE_TOKEN) return send(401, { error: { code: 190 } });
        const body = JSON.parse(raw.toString());
        sent.push(body);
        return send(200, { recipient_id: body.recipient.id, message_id: 'm_out' + ++n });
      }
      send(404, { error: { code: 100, message: 'ruta desconocida' } });
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const fakeMeta = 'http://127.0.0.1:' + stub.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'crm-social-')),
    code = randomUUID(),
    password = 'Password-social-2026!';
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
      CHANNEL_CONNECTOR: 'meta',
      META_ACCESS_TOKEN: TOKEN,
      META_APP_SECRET: SECRET,
      META_VERIFY_TOKEN: 'verifica-123',
      META_PHONE_NUMBER_ID: NUMBER,
      META_GRAPH_URL: fakeMeta,
      META_GRAPH_VERSION: '',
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
    await new Promise(r => stub.close(r));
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
  const until = async (fn, what, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) assert.fail('no ocurrió: ' + what + '\n' + logs);
      await sleep(120);
    }
  };
  // aviso firmado como lo manda Meta
  let mid = 0;
  const hook = async (object, account, message, { from = object === 'instagram' ? IGSID : PSID, id, echo } = {}) => {
    const raw = JSON.stringify({
      object,
      entry: [
        {
          id: account,
          time: Date.now(),
          messaging: [
            {
              sender: { id: echo ? account : from },
              recipient: { id: echo ? from : account },
              timestamp: Date.now(),
              message: { mid: id || 'mid.' + ++mid, ...(echo ? { is_echo: true } : {}), ...message },
            },
          ],
        },
      ],
    });
    const r = await fetch(origin + '/api/webhooks/channel/meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + hmacHex(SECRET, raw) },
      body: raw,
    });
    return { status: r.status, body: await r.json() };
  };

  const admin = await call('/api/auth/register', '', {
    username: 'admin',
    name: 'Administración',
    password,
    inviteCode: code,
  });
  db = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  assertSchemaCurrent(db);

  // 1) estado: sin cuentas; nunca el token
  const st = await call('/api/social', admin.cookie);
  assert.equal(st.configured, true);
  assert.equal(st.canManage, true);
  assert.deepEqual(st.accounts, []);
  assert.equal(JSON.stringify(st).includes(TOKEN), false);

  // 2) un mensaje a una página sin marca se ignora y lo dice
  const lost = await hook('page', PAGE, { text: 'Hola' });
  assert.equal(lost.status, 200);
  assert.match(lost.body.results[0].result, /no tiene una marca asignada/);
  assert.equal(db.prepare('SELECT count(*) n FROM conversations WHERE social_account IS NOT NULL').get().n, 0);

  // 3) asignar la página y la cuenta de Instagram a GlobalVet: sólo administración
  const stranger = await call('/api/auth/register', '', { username: 'curiosa', name: 'Persona curiosa', password });
  await call(
    '/api/social/accounts/' + PAGE,
    stranger.cookie,
    { channel: 'facebook', brandId: 'globalvet' },
    'PUT',
    403,
  );
  await call(
    '/api/social/accounts/' + PAGE,
    admin.cookie,
    { channel: 'facebook', pageId: '999', brandId: 'globalvet' },
    'PUT',
    400,
  );
  const fb = await call(
    '/api/social/accounts/' + PAGE,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', courseId: 'aves' },
    'PUT',
  );
  assert.equal(fb.revision, 1);
  assert.equal(fb.pageId, PAGE);
  await call(
    '/api/social/accounts/' + IG,
    admin.cookie,
    { channel: 'instagram', pageId: PAGE, brandId: 'globalvet', courseId: 'aves' },
    'PUT',
  );
  await call(
    '/api/social/accounts/' + PAGE,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', expectedRevision: 7 },
    'PUT',
    409,
  );

  // 4) Messenger: nace el cliente (sin teléfono) y la conversación con su canal; el asistente contesta por la página
  const first = await hook('page', PAGE, { text: '¿Cuánto cuesta?' }, { id: 'mid.fb1' });
  assert.match(first.body.results[0].result, /conversación creada \(Messenger\)/);
  const conv = db.prepare('SELECT * FROM conversations WHERE social_account=?').get(PAGE);
  assert.equal(conv.channel, 'facebook');
  assert.equal(conv.social_peer, PSID);
  assert.equal(conv.wa_number, null);
  assert.equal(conv.brand_id, 'globalvet');
  const key = db.prepare("SELECT * FROM identity_keys WHERE kind='fb_psid'").get();
  assert.equal(key.value, PSID);
  assert.equal(key.scope, PAGE);
  assert.equal(key.user_id, conv.customer_id);
  await until(() => sent.length >= 1, 'la respuesta salió por la Send API');
  assert.equal(sent[0].recipient.id, PSID);
  assert.equal(sent[0].messaging_type, 'RESPONSE');
  assert.equal(sent[0].tag, undefined, 'una respuesta dentro de las 24 horas no lleva etiqueta');
  assert.ok(sent[0].message.text.length > 10);
  await until(
    () =>
      db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind='automation' AND provider_ref LIKE 'm_out%'",
        )
        .get(conv.id),
    'la referencia de Meta quedó en el mensaje',
  );

  // 5) el mismo aviso otra vez no duplica; el eco de la página no entra como mensaje de la persona
  const again = await hook('page', PAGE, { text: '¿Cuánto cuesta?' }, { id: 'mid.fb1' });
  assert.match(again.body.results[0].result, /duplicado/);
  await hook('page', PAGE, { text: 'Lo que mandó la página' }, { echo: true });
  assert.equal(
    db.prepare("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind='customer'").get(conv.id).n,
    1,
  );

  // 6) una imagen (posible comprobante) se baja de Meta y queda como archivo del chat
  const photo = await hook('page', PAGE, {
    attachments: [{ type: 'image', payload: { url: fakeMeta + '/cdn/foto.png' } }],
  });
  assert.match(photo.body.results[0].result, /mensaje agregado/);
  const att = db.prepare('SELECT * FROM attachments WHERE conversation_id=?').get(conv.id);
  assert.equal(att.mime, 'image/png');
  assert.ok(existsSync(join(dir, 'uploads', att.storage_name)));
  // una imagen que no viene de Meta no se baja
  const odd = await hook('page', PAGE, {
    text: 'mira',
    attachments: [{ type: 'image', payload: { url: 'https://example.com/x.png' } }],
  });
  assert.match(odd.body.results[0].result, /mensaje agregado/);
  assert.equal(db.prepare('SELECT count(*) n FROM attachments WHERE conversation_id=?').get(conv.id).n, 1);

  // 7) Instagram: otra conversación, con su canal
  const ig = await hook('instagram', IG, { text: 'Hola, ¿qué cursos tienen?' });
  assert.match(ig.body.results[0].result, /conversación creada \(Instagram\)/);
  const igConv = db.prepare('SELECT * FROM conversations WHERE social_account=?').get(IG);
  assert.equal(igConv.channel, 'instagram');
  assert.equal(igConv.social_peer, IGSID);
  await until(() => sent.some(s => s.recipient.id === IGSID), 'Instagram también contesta');

  // 8) ventana: pasadas las 24 horas, una persona del equipo todavía contesta (HUMAN_AGENT); pasados 7 días, ya no
  await until(
    () =>
      !db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind IN ('agent','automation') AND provider_ref IS NULL AND delivery_state='sent'",
        )
        .get(conv.id) && !db.prepare("SELECT 1 FROM jobs WHERE conversation_id=? AND state='pending'").get(conv.id),
    'el asistente terminó',
  );
  const hours = h => Date.now() - h * 3600000;
  db.prepare("UPDATE messages SET created_at=? WHERE conversation_id=? AND sender_kind='customer'").run(
    hours(30),
    conv.id,
  );
  const before = sent.length;
  await call(
    '/api/conversations/' + conv.id + '/messages',
    admin.cookie,
    { text: 'Hola, te escribe una persona del equipo.', clientRef: randomUUID() },
    'POST',
    201,
  );
  await until(() => sent.length > before, 'salió el mensaje de la persona');
  const human = sent.at(-1);
  assert.equal(human.messaging_type, 'MESSAGE_TAG');
  assert.equal(human.tag, 'HUMAN_AGENT');
  db.prepare("UPDATE messages SET created_at=? WHERE conversation_id=? AND sender_kind='customer'").run(
    hours(8 * 24),
    conv.id,
  );
  const closed = await call(
    '/api/conversations/' + conv.id + '/messages',
    admin.cookie,
    { text: 'Hola otra vez', clientRef: randomUUID() },
    'POST',
    409,
  );
  assert.match(closed.error, /7 días/);

  // 9) nada del Meta de mentira vio el token del usuario del sistema en un envío
  assert.equal(JSON.stringify(sent).includes(TOKEN), false);
});

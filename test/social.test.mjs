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

test('el aviso de Meta de Instagram y Messenger se traduce al entrante de siempre (sin ecos; entregado y leído aparte)', () => {
  const all = metaSocialEvents({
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
          { sender: { id: PSID }, recipient: { id: PAGE }, delivery: { mids: ['m_9'], watermark: 1700000000500 } },
          {
            sender: { id: PSID },
            recipient: { id: PAGE },
            timestamp: 1700000000900,
            read: { watermark: 1700000000800 },
          },
          { sender: { id: PSID }, recipient: { id: PAGE }, delivery: {} },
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
  const events = all.filter(e => e.type === 'message.inbound'),
    receipts = all.filter(e => e.type === 'social.receipt');
  assert.equal(events.length, 3, 'el eco, la entrega y la lectura no son mensajes de la persona');
  assert.deepEqual(
    receipts.map(e => [e.data.state, e.data.mids, e.data.watermark, e.data.from, e.data.to]),
    [
      ['delivered', ['m_9'], 1700000000500, PSID, PAGE],
      ['read', [], 1700000000800, PSID, PAGE],
    ],
    'un aviso de entrega sin mids ni marca de tiempo no sirve y se descarta',
  );
  assert.equal(receipts[1].data.at, 1700000000900);
  assert.ok(!receipts[0].id.includes(PSID), 'el id del aviso no lleva el identificador de la persona');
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
  const [seen] = metaSocialEvents({
    object: 'instagram',
    entry: [{ id: IG, messaging: [{ sender: { id: IGSID }, recipient: { id: IG }, read: { mid: 'ig_out_1' } }] }],
  });
  assert.equal(seen.type, 'social.receipt');
  assert.deepEqual([seen.data.channel, seen.data.state, seen.data.mids], ['instagram', 'read', ['ig_out_1']]);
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
        const url = body.message?.attachment?.payload?.url;
        if (!url) {
          sent.push(body);
          return send(200, { recipient_id: body.recipient.id, message_id: 'm_out' + ++n });
        }
        // como Meta: baja la imagen de la dirección antes de aceptar el mensaje
        return void fetch(url).then(
          async r => {
            const bytes = Buffer.from(await r.arrayBuffer());
            sent.push({ ...body, fetched: { status: r.status, type: r.headers.get('content-type'), bytes } });
            if (!r.ok) return send(400, { error: { code: 100, message: 'No se pudo bajar la imagen' } });
            send(200, { recipient_id: body.recipient.id, message_id: 'm_out' + ++n });
          },
          () => send(400, { error: { code: 100, message: 'No se pudo bajar la imagen' } }),
        );
      }
      send(404, { error: { code: 100, message: 'ruta desconocida' } });
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const fakeMeta = 'http://127.0.0.1:' + stub.address().port;
  // un puerto fijo para el CRM: Meta baja las imágenes de su dirección pública (APP_ORIGIN)
  const port = await new Promise(r => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const p = probe.address().port;
      probe.close(() => r(p));
    });
  });
  const dir = await mkdtemp(join(tmpdir(), 'crm-social-')),
    code = randomUUID(),
    password = 'Password-social-2026!';
  let logs = '',
    db = null;
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dir,
      ADMIN_INVITE_CODE: code,
      APP_ORIGIN: 'http://127.0.0.1:' + port,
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
  // cualquier otro aviso de Meta (entregado, leído) para la persona de esa cuenta
  const notice = async (object, account, item) => {
    const raw = JSON.stringify({
      object,
      entry: [{ id: account, time: Date.now(), messaging: [{ timestamp: Date.now(), ...item }] }],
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
  // con flyer aprobado, la ficha sale como imagen y después el texto (Instagram y Messenger no llevan texto en la imagen)
  const reply = await until(() => sent.find(x => x.message.text), 'salió el texto de la respuesta');
  assert.ok(reply.message.text.length > 10);
  for (const x of sent.filter(x => x.message.attachment)) {
    assert.equal(x.fetched.status, 200, 'Meta pudo bajar el flyer');
    assert.ok(sent.indexOf(x) < sent.indexOf(reply), 'la imagen sale antes que su texto');
  }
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

  // 7b) imágenes: un archivo del chat sale primero como imagen por una dirección de 15 minutos del CRM, y luego el texto
  await until(
    () =>
      !db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id IN (?,?) AND sender_kind IN ('agent','automation') AND provider_ref IS NULL AND delivery_state='sent'",
        )
        .get(conv.id, igConv.id) &&
      !db.prepare("SELECT 1 FROM jobs WHERE conversation_id IN (?,?) AND state='pending'").get(conv.id, igConv.id),
    'el asistente terminó de contestar',
  );
  let mark = sent.length;
  await call(
    '/api/conversations/' + conv.id + '/messages',
    admin.cookie,
    {
      text: 'Te comparto el flyer del curso.',
      attachment: { name: 'flyer.png', type: 'image/png', base64: PNG.toString('base64') },
      clientRef: randomUUID(),
    },
    'POST',
    201,
  );
  await until(() => sent.length >= mark + 2, 'salieron la imagen y el texto');
  const [pic, caption] = sent.slice(mark, mark + 2);
  assert.equal(pic.message.attachment.type, 'image');
  assert.match(pic.message.attachment.payload.url, new RegExp('^' + origin + '/social-media/[A-Za-z0-9_-]{32}$'));
  assert.equal(pic.fetched.status, 200);
  assert.equal(pic.fetched.type, 'image/png');
  assert.ok(pic.fetched.bytes.equals(PNG), 'Meta bajó la misma imagen');
  assert.equal(pic.message.text, undefined, 'la imagen va sola');
  assert.equal(caption.message.text, 'Te comparto el flyer del curso.');
  const flyerMsg = await until(
    () =>
      db
        .prepare(
          "SELECT * FROM messages WHERE conversation_id=? AND attachment_id IS NOT NULL AND sender_kind='agent' AND provider_ref IS NOT NULL",
        )
        .get(conv.id),
    'el mensaje con imagen quedó enviado',
  );
  assert.equal(flyerMsg.delivery_state, 'sent');
  // la dirección sólo abre ese archivo; una ficha inventada no abre nada
  const fake = await fetch(origin + '/social-media/' + 'A'.repeat(32));
  assert.equal(fake.status, 404);
  assert.equal((await fetch(pic.message.attachment.payload.url + 'x')).status, 404, 'una ficha alterada no abre nada');
  assert.equal((await fetch(pic.message.attachment.payload.url, { method: 'POST' })).status, 404);
  // un PDF no sale por Instagram ni Messenger: queda «no entregado» con su motivo, sin mandar el texto solo
  mark = sent.length;
  await call(
    '/api/conversations/' + conv.id + '/messages',
    admin.cookie,
    {
      text: 'El temario en PDF.',
      attachment: {
        name: 'temario.pdf',
        type: 'application/pdf',
        base64: Buffer.from('%PDF-1.4\n%prueba\n').toString('base64'),
      },
      clientRef: randomUUID(),
    },
    'POST',
    201,
  );
  const pdf = await until(
    () =>
      db
        .prepare(
          "SELECT m.* FROM messages m JOIN attachments a ON a.id=m.attachment_id WHERE m.conversation_id=? AND a.mime='application/pdf' AND m.delivery_state='failed'",
        )
        .get(conv.id),
    'el PDF quedó no entregado',
  );
  assert.match(pdf.failed_reason, /PNG o JPG/);
  assert.equal(sent.length, mark, 'no salió nada a Meta');

  // 7c) avisos de Meta: entregado con el id del mensaje (ese y los anteriores) y leído con la marca de tiempo
  const outbound = db
    .prepare(
      "SELECT id,provider_ref,delivery_state FROM messages WHERE conversation_id=? AND sender_kind IN ('agent','automation') AND provider_ref IS NOT NULL ORDER BY seq",
    )
    .all(conv.id);
  assert.ok(outbound.length >= 2);
  assert.ok(outbound.every(x => x.delivery_state === 'sent'));
  const delivered = await notice('page', PAGE, {
    sender: { id: PSID },
    recipient: { id: PAGE },
    delivery: { mids: [outbound.at(-1).provider_ref], watermark: 1 },
  });
  assert.match(delivered.body.results[0].result, new RegExp('aplicado: ' + outbound.length + ' mensajes entregados'));
  assert.ok(
    db
      .prepare('SELECT delivery_state s FROM messages WHERE id IN (' + outbound.map(() => '?').join(',') + ')')
      .all(...outbound.map(x => x.id))
      .every(x => x.s === 'delivered'),
  );
  const again2 = await notice('page', PAGE, {
    sender: { id: PSID },
    recipient: { id: PAGE },
    delivery: { mids: [outbound.at(-1).provider_ref], watermark: 1 },
  });
  assert.match(again2.body.results[0].result, /duplicado/);
  const read = await notice('page', PAGE, {
    sender: { id: PSID },
    recipient: { id: PAGE },
    read: { watermark: Date.now() },
  });
  assert.match(read.body.results[0].result, /leídos?/);
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM messages WHERE conversation_id=? AND provider_ref IS NOT NULL AND sender_kind IN ('agent','automation') AND delivery_state!='read'",
      )
      .get(conv.id).n,
    0,
    'todo lo que mandó el negocio quedó leído',
  );
  // Instagram sólo avisa «leído», con el id del mensaje
  const igOut = db
    .prepare(
      "SELECT provider_ref FROM messages WHERE conversation_id=? AND sender_kind IN ('agent','automation') AND provider_ref IS NOT NULL ORDER BY seq DESC",
    )
    .get(igConv.id);
  const seen = await notice('instagram', IG, {
    sender: { id: IGSID },
    recipient: { id: IG },
    read: { mid: igOut.provider_ref },
  });
  assert.match(seen.body.results[0].result, /aplicado: \d+ mensajes? leídos?/);
  assert.equal(
    db.prepare('SELECT delivery_state s FROM messages WHERE provider_ref=?').get(igOut.provider_ref).s,
    'read',
  );
  // un aviso de una persona sin conversación no toca nada
  const nobody = await notice('page', PAGE, {
    sender: { id: '7000000000000099' },
    recipient: { id: PAGE },
    read: { watermark: Date.now() },
  });
  assert.match(nobody.body.results[0].result, /no hay conversación/);
  // en la bitácora de conectores no queda el identificador completo de la persona
  assert.equal(db.prepare('SELECT count(*) n FROM connector_events WHERE payload LIKE ?').get('%' + PSID + '%').n, 0);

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

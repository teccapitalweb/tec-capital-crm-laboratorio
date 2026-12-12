// Facebook e Instagram en una cuenta de Meta adicional (docs/PLAN_INSTAGRAM_MESSENGER.md, «Páginas de una cuenta
// adicional»): la página de Bioterra vive en el portafolio de Bioterra, con su propia app. Con un Meta de mentira de dos
// apps se comprueba lo que no puede fallar: un aviso de esa página sólo entra si lo firmó la app de Bioterra, y lo que
// sale usa el token de Bioterra, nunca el de la cuenta principal (y al revés). Nada sale a internet; datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { hmacHex } from '../server/connectors.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';

const TOKEN = 'EAAprincipal00000000000000000000token',
  SECRET = 'secreto-principal',
  TOKEN_B = 'EAAbioterra000000000000000000000token',
  SECRET_B = 'secreto-bioterra',
  NUMBER = '109000000000001',
  NUMBER_B = '109000000000002',
  PAGE = '410000000000001', // página de la cuenta principal
  PAGE_B = '420000000000002', // página de Bioterra
  IG_B = '178400000000002', // Instagram de Bioterra, ligado a su página
  PSID = '7000000000000001',
  IGSID = '8000000000000001';
const PAGE_TOKENS = { [PAGE]: 'EAApagina-principal0000000000token', [PAGE_B]: 'EAApagina-bioterra00000000000token' };
const OWNER = { [PAGE]: TOKEN, [PAGE_B]: TOKEN_B };

test('una página de Facebook y su Instagram en una cuenta de Meta adicional', async t => {
  // ---- Meta de mentira: cada página sólo entrega su token al token de SU app
  const sent = [],
    asked = [];
  let n = 0;
  const stub = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x'),
        send = (status, data) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(data));
        };
      const page = u.pathname.split('/')[2];
      if (req.method === 'GET' && OWNER[page] && u.pathname === '/v25.0/' + page) {
        asked.push({ page, token: req.headers.authorization });
        if (req.headers.authorization !== 'Bearer ' + OWNER[page])
          return send(400, { error: { code: 100, error_subcode: 33, message: 'Unsupported get request' } });
        return send(200, { access_token: PAGE_TOKENS[page], id: page });
      }
      if (req.method === 'POST' && OWNER[page] && u.pathname === '/v25.0/' + page + '/messages') {
        if (req.headers.authorization !== 'Bearer ' + PAGE_TOKENS[page]) return send(401, { error: { code: 190 } });
        const body = JSON.parse(Buffer.concat(chunks).toString());
        sent.push({ page, ...body });
        return send(200, { recipient_id: body.recipient.id, message_id: 'm_out' + ++n });
      }
      send(404, { error: { code: 100, message: 'ruta desconocida' } });
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const fakeMeta = 'http://127.0.0.1:' + stub.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'crm-social-b-')),
    code = randomUUID(),
    password = 'Password-social-b-2026!';
  let logs = '',
    db = null;
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dir,
      ADMIN_INVITE_CODE: code,
      NODE_ENV: 'test',
      AI_PROVIDER: '',
      CHANNEL_CONNECTOR: 'meta',
      META_ACCESS_TOKEN: TOKEN,
      META_APP_SECRET: SECRET,
      META_VERIFY_TOKEN: 'verifica-principal',
      META_PHONE_NUMBER_ID: NUMBER,
      META_ACCOUNTS: 'bioterra',
      META_BIOTERRA_ACCESS_TOKEN: TOKEN_B,
      META_BIOTERRA_APP_SECRET: SECRET_B,
      META_BIOTERRA_VERIFY_TOKEN: 'verifica-bioterra',
      META_BIOTERRA_PHONE_NUMBER_ID: NUMBER_B,
      META_BIOTERRA_LABEL: 'Bioterra 2213',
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
  // aviso de Meta firmado con el secreto de UNA app
  let mid = 0;
  const hook = async (secret, object, account, text, from = object === 'instagram' ? IGSID : PSID) => {
    const raw = JSON.stringify({
      object,
      entry: [
        {
          id: account,
          time: Date.now(),
          messaging: [
            {
              sender: { id: from },
              recipient: { id: account },
              timestamp: Date.now(),
              message: { mid: 'mid.' + ++mid, text },
            },
          ],
        },
      ],
    });
    const r = await fetch(origin + '/api/webhooks/channel/meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + hmacHex(secret, raw) },
      body: raw,
    });
    return { status: r.status, body: await r.json() };
  };
  const count = account => db.prepare('SELECT count(*) n FROM conversations WHERE social_account=?').get(account).n;

  const admin = await call('/api/auth/register', '', {
    username: 'admin',
    name: 'Administración',
    password,
    inviteCode: code,
  });
  db = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  assertSchemaCurrent(db);

  // 1) las cuentas de Meta con las que se puede dar de alta una página; nunca sus llaves
  const st = await call('/api/social', admin.cookie);
  assert.deepEqual(st.metaAccounts, [
    { key: 'principal', label: 'Principal', ready: true },
    { key: 'bioterra', label: 'Bioterra 2213', ready: true },
  ]);
  for (const secret of [TOKEN, SECRET, TOKEN_B, SECRET_B])
    assert.equal(JSON.stringify(st).includes(secret), false, 'ninguna llave sale en la respuesta');

  // 2) alta: la página y el Instagram de Bioterra con su cuenta; la de la principal sin decir nada (como antes)
  await call(
    '/api/social/accounts/' + PAGE_B,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', metaAccount: 'otra' },
    'PUT',
    400,
  );
  const fbB = await call(
    '/api/social/accounts/' + PAGE_B,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', courseId: 'aves', metaAccount: 'bioterra', label: 'Página Bioterra' },
    'PUT',
  );
  assert.equal(fbB.metaAccount, 'bioterra');
  assert.equal(fbB.metaAccountLabel, 'Bioterra 2213');
  await call(
    '/api/social/accounts/' + IG_B,
    admin.cookie,
    { channel: 'instagram', pageId: PAGE_B, brandId: 'globalvet', courseId: 'aves', metaAccount: 'bioterra' },
    'PUT',
  );
  const fbA = await call(
    '/api/social/accounts/' + PAGE,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', courseId: 'aves' },
    'PUT',
  );
  assert.equal(fbA.metaAccount, 'principal', 'sin elegir, la principal: lo de antes no cambia');
  // editar sin mandar la cuenta la conserva
  const kept = await call(
    '/api/social/accounts/' + PAGE_B,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', courseId: 'aves', label: 'Bioterra', expectedRevision: 1 },
    'PUT',
  );
  assert.equal(kept.metaAccount, 'bioterra');

  // 3) un aviso de la página de Bioterra firmado por la app principal no entra (una app no habla por la página de otra)
  const forged = await hook(SECRET, 'page', PAGE_B, 'Hola');
  assert.equal(forged.status, 200);
  assert.equal(count(PAGE_B), 0);
  assert.match(logs, /descartado\(s\) por no pertenecer a la cuenta que firmó/);

  // 4) firmado por la app de Bioterra: entra, y la respuesta sale con el token de Bioterra
  const real = await hook(SECRET_B, 'page', PAGE_B, '¿Cuánto cuesta?');
  assert.match(real.body.results[0].result, /conversación creada \(Messenger\)/);
  assert.equal(count(PAGE_B), 1);
  await until(() => sent.some(x => x.page === PAGE_B), 'la respuesta salió por la página de Bioterra');
  assert.ok(
    asked.filter(x => x.page === PAGE_B).every(x => x.token === 'Bearer ' + TOKEN_B),
    'el permiso de la página se pidió con el token de Bioterra',
  );
  assert.equal(sent.find(x => x.page === PAGE_B).recipient.id, PSID);

  // 5) su Instagram, igual
  const ig = await hook(SECRET_B, 'instagram', IG_B, 'Hola, ¿tienen fechas?');
  assert.match(ig.body.results[0].result, /conversación creada \(Instagram\)/);
  assert.equal((await hook(SECRET, 'instagram', IG_B, 'otra vez')).body.results.length, 0, 'la principal no lo firma');

  // 6) y al revés: la página de la principal no la firma Bioterra, y sale con el token de la principal
  assert.equal((await hook(SECRET_B, 'page', PAGE, 'Hola')).body.results.length, 0);
  assert.equal(count(PAGE), 0);
  await hook(SECRET, 'page', PAGE, '¿Cuánto cuesta?');
  assert.equal(count(PAGE), 1);
  await until(() => sent.some(x => x.page === PAGE), 'la respuesta salió por la página principal');
  assert.ok(asked.filter(x => x.page === PAGE).every(x => x.token === 'Bearer ' + TOKEN));

  // 7) pasar la página de Bioterra a la principal: desde ahí sólo entra lo que firme la principal
  await call(
    '/api/social/accounts/' + PAGE_B,
    admin.cookie,
    { channel: 'facebook', brandId: 'globalvet', metaAccount: 'principal', expectedRevision: 2 },
    'PUT',
  );
  assert.equal((await hook(SECRET_B, 'page', PAGE_B, 'sigo aquí', '7000000000000009')).body.results.length, 0);
});

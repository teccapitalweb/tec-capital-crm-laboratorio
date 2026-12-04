// Varias cuentas de Meta a la vez (docs/PLAN_VARIAS_CUENTAS_META.md): la cuenta de siempre y las adicionales que se
// declaran con META_ACCOUNTS. Lo que se comprueba aquí es lo que no puede fallar: cada número usa SÓLO las llaves de su
// cuenta (enviar, «escribiendo», probar, bajar un archivo), una cuenta incompleta no sale por la principal, cada app
// firma y verifica su propio webhook, y una app no puede meter novedades de los números de otra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { composeMeta, metaAccountSpecs, PRIMARY } from '../server/lib/meta-accounts.mjs';
import { hmacHex, metaChannel } from '../server/connectors.mjs';
import {
  NUMBER,
  SECRET,
  TOKEN,
  WABA_ID,
  WABA_ID_2,
  metaBody,
  metaHook,
  metaInboundValue,
  metaText,
  numberHealth,
} from './helpers/fake-meta.mjs';
import { call, until, whatsappLab } from './helpers/crm.mjs';

const NUMBER_B = '109000000000077';
const NUMBER_B2 = '109000000000078';
const TOKEN_B = 'EAAsegunda00000000000000000000token';
const SECRET_B = 'secreto-de-la-segunda-app';
const VERIFY_B = 'verifica-la-segunda';

const base = {
  NODE_ENV: 'test',
  META_ACCESS_TOKEN: TOKEN,
  META_APP_SECRET: SECRET,
  META_VERIFY_TOKEN: 'verifica-123',
  META_PHONE_NUMBER_ID: NUMBER,
  META_WABA_ID: WABA_ID,
  META_GRAPH_URL: 'http://meta.prueba',
};
const second = {
  META_ACCOUNTS: 'bioterra',
  META_BIOTERRA_ACCESS_TOKEN: TOKEN_B,
  META_BIOTERRA_APP_SECRET: SECRET_B,
  META_BIOTERRA_VERIFY_TOKEN: VERIFY_B,
  META_BIOTERRA_PHONE_NUMBER_ID: NUMBER_B + ', ' + NUMBER_B2,
  META_BIOTERRA_WABA_ID: WABA_ID_2,
  META_BIOTERRA_LABEL: 'Bioterra',
};

// El adaptador real de Meta con una red de mentira que anota cada petición y con qué token salió.
function lab(env) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const u = new URL(url);
    calls.push({ token: String(options.headers?.Authorization || '').replace('Bearer ', ''), path: u.pathname });
    const body = /\/messages$/.test(u.pathname)
      ? { messages: [{ id: 'wamid.salida.' + calls.length }], contacts: [{ wa_id: '5215500000000' }] }
      : /^\/v25\.0\/\d+$/.test(u.pathname) && u.searchParams.get('fields')
        ? { display_phone_number: '+1 555 010 00' + calls.length, verified_name: 'Prueba', quality_rating: 'GREEN' }
        : /^\/v25\.0\/\d+$/.test(u.pathname)
          ? { url: 'http://meta.prueba/descarga/1', mime_type: 'image/png', file_size: 4 }
          : null;
    if (u.pathname.startsWith('/descarga/'))
      return new Response(Buffer.from([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response(JSON.stringify(body ?? { error: { code: 100, message: 'ruta desconocida' } }), {
      status: body ? 200 : 404,
      headers: { 'content-type': 'application/json' },
    });
  };
  const meta = composeMeta({ env, make: e => metaChannel({ env: e, fetchImpl, peerHash: () => 'huella' }) });
  return { meta, calls };
}
const signed = (secret, body) => {
  const raw = Buffer.from(JSON.stringify(body));
  return { headers: { 'x-hub-signature-256': 'sha256=' + hmacHex(secret, raw) }, raw };
};
const inboundTo = (to, id = 'wamid.' + randomUUID()) =>
  metaBody(metaInboundValue('5215511111111', id, { type: 'text', text: { body: 'Hola' } }, { to }));

test('sin META_ACCOUNTS hay una sola cuenta y nada cambia', () => {
  const { accounts, invalid } = metaAccountSpecs(base);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].key, PRIMARY);
  assert.equal(accounts[0].env, base, 'la principal usa el entorno tal cual');
  assert.deepEqual(invalid, []);
  const { meta } = lab(base);
  assert.equal(meta.configured, true);
  assert.deepEqual(
    meta.accounts().map(a => a.key),
    [PRIMARY],
  );
  const body = inboundTo(NUMBER);
  const { headers, raw } = signed(SECRET, body);
  assert.equal(meta.scopeWebhook(headers, raw, body).body, body, 'con una cuenta el cuerpo pasa intacto');
});

test('las cuentas adicionales se leen del entorno y jamás heredan las llaves de la principal', () => {
  const env = {
    ...base,
    META_ACCOUNTS: 'bioterra, Otra, mala-clave, app, bioterra, x',
    META_BIOTERRA_ACCESS_TOKEN: TOKEN_B,
    META_BIOTERRA_PHONE_NUMBER_ID: [NUMBER_B, NUMBER, 'abc', NUMBER_B].join(','),
    META_OTRA_PHONE_NUMBER_ID: NUMBER_B, // ya es de bioterra
    META_OTRA_WABA_ID: WABA_ID, // es la de la principal
  };
  const { accounts, invalid, owner } = metaAccountSpecs(env);
  assert.deepEqual(
    accounts.map(a => a.key),
    [PRIMARY, 'bioterra', 'otra'],
  );
  assert.deepEqual(
    invalid.map(i => i.key),
    ['mala-clave', 'app', 'bioterra', 'x'],
    'clave con guion, palabra reservada, repetida y demasiado corta',
  );
  const bio = accounts[1];
  assert.deepEqual(bio.numberIds, [NUMBER_B], 'sólo el número propio y válido');
  assert.equal(bio.problems.length, 3, 'el de la principal, el que no es número y el repetido');
  assert.equal(bio.env.META_ACCESS_TOKEN, TOKEN_B);
  assert.equal(bio.env.META_APP_SECRET, '', 'sin secreto propio queda vacío: no hereda el de la principal');
  assert.equal(bio.env.META_VERIFY_TOKEN, '');
  assert.equal(bio.env.META_WABA_ID, '');
  assert.equal(bio.env.META_GRAPH_URL, base.META_GRAPH_URL, 'lo que no es una llave sí se comparte');
  const otra = accounts[2];
  assert.deepEqual(otra.numberIds, [], 'un número no puede estar en dos cuentas');
  assert.equal(otra.env.META_ACCESS_TOKEN, '');
  assert.equal(otra.problems.length, 2);
  assert.equal(owner.get(NUMBER_B), 'bioterra');
  assert.equal(owner.has(NUMBER), false);
});

test('enviar, «escribiendo», probar y bajar un archivo salen con las llaves de la cuenta dueña del número', async () => {
  const { meta, calls } = lab({ ...base, ...second });
  const last = () => calls.at(-1);
  await meta.send({ from: NUMBER_B, to: '5215511111111', text: 'Hola desde la segunda' });
  assert.deepEqual(last(), { token: TOKEN_B, path: '/v25.0/' + NUMBER_B + '/messages' });
  await meta.send({ from: NUMBER_B2, to: '5215511111111', text: 'Su otro número' });
  assert.deepEqual(last(), { token: TOKEN_B, path: '/v25.0/' + NUMBER_B2 + '/messages' });
  await meta.send({ from: NUMBER, to: '5215511111111', text: 'Hola desde la principal' });
  assert.deepEqual(last(), { token: TOKEN, path: '/v25.0/' + NUMBER + '/messages' });
  await meta.send({ to: '5215511111111', text: 'Sin número: el de la principal, como siempre' });
  assert.deepEqual(last(), { token: TOKEN, path: '/v25.0/' + NUMBER + '/messages' });
  await meta.send({ from: '109000000000999', to: '5215511111111', text: 'Un número que nadie declaró' });
  assert.equal(last().token, TOKEN, 'lo que no declara ninguna cuenta adicional es de la principal');

  await meta.typing({ from: NUMBER_B, messageId: 'wamid.entrante' });
  assert.deepEqual(last(), { token: TOKEN_B, path: '/v25.0/' + NUMBER_B + '/messages' });

  assert.equal((await meta.ping(NUMBER_B)).phoneNumberId, NUMBER_B);
  assert.equal(last().token, TOKEN_B);
  assert.equal((await meta.ping(null)).phoneNumberId, NUMBER, 'sin número se prueba el de la principal');
  assert.equal(last().token, TOKEN);

  const before = calls.length;
  await meta.forNumber(NUMBER_B).fetchMedia('880001');
  assert.deepEqual(
    calls.slice(before).map(c => c.token),
    [TOKEN_B, TOKEN_B],
    'los datos del archivo y su descarga, con el token de la cuenta que lo recibió',
  );
  await meta.fetchMedia('880002', { from: NUMBER_B });
  assert.equal(last().token, TOKEN_B);
  await meta.fetchMedia('880003');
  assert.equal(last().token, TOKEN);

  assert.equal(meta.accountOf(NUMBER_B), 'bioterra');
  assert.equal(meta.accountOf(NUMBER), PRIMARY);
  assert.equal(meta.accountOf(''), PRIMARY);
  assert.throws(() => meta.forAccount('nadie'), { status: 404 });
});

test('una cuenta adicional incompleta no sale por la principal: falla diciendo qué le falta', async () => {
  const env = { ...base, ...second, META_BIOTERRA_ACCESS_TOKEN: '' };
  const { meta, calls } = lab(env);
  await assert.rejects(
    async () => meta.send({ from: NUMBER_B, to: '5215511111111', text: 'No debe salir' }),
    error => error.status === 503 && /META_BIOTERRA_ACCESS_TOKEN/.test(error.message),
  );
  await assert.rejects(async () => meta.ping(NUMBER_B), { status: 503 });
  assert.throws(() => meta.forNumber(NUMBER_B), { status: 503 });
  assert.equal(calls.length, 0, 'ni una petición a Meta');
  const view = meta.accounts().find(a => a.key === 'bioterra');
  assert.equal(view.configured, false);
  assert.deepEqual(view.missing, ['META_BIOTERRA_ACCESS_TOKEN']);
  // y su webhook tampoco se acepta, aunque el secreto esté puesto
  const body = inboundTo(NUMBER_B);
  const { headers, raw } = signed(SECRET_B, body);
  assert.equal(meta.verifyWebhook(headers, raw), false);
  assert.equal(meta.challenge(new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_B })), null);
  // la principal sigue igual
  await meta.send({ from: NUMBER, to: '5215511111111', text: 'La principal sí' });
  assert.equal(calls.at(-1).token, TOKEN);
});

test('cada app verifica y firma su propio webhook, y el estado nunca enseña un secreto', () => {
  const { meta } = lab({ ...base, ...second });
  const challenge = token =>
    meta.challenge(
      new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '4711' }),
    );
  assert.equal(challenge('verifica-123'), '4711');
  assert.equal(challenge(VERIFY_B), '4711');
  assert.equal(challenge('otra-palabra'), null);
  const body = inboundTo(NUMBER_B);
  for (const secret of [SECRET, SECRET_B]) {
    const { headers, raw } = signed(secret, body);
    assert.equal(meta.verifyWebhook(headers, raw), true);
  }
  const bad = signed('secreto-de-nadie', body);
  assert.equal(meta.verifyWebhook(bad.headers, bad.raw), false);
  assert.equal(meta.webhooksEnabled(), true);
  const shown = JSON.stringify([meta.accounts(), meta.invalidAccounts()]);
  for (const secret of [TOKEN, TOKEN_B, SECRET, SECRET_B, VERIFY_B, 'verifica-123'])
    assert.equal(shown.includes(secret), false, 'el estado no lleva llaves');
  const bio = meta.accounts().find(a => a.key === 'bioterra');
  assert.deepEqual(
    { label: bio.label, configured: bio.configured, numberIds: bio.numberIds, wabaSet: bio.wabaSet },
    { label: 'Bioterra', configured: true, numberIds: [NUMBER_B, NUMBER_B2], wabaSet: true },
  );
});

test('un webhook sólo trae novedades de los números de la cuenta que lo firmó', () => {
  const { meta } = lab({ ...base, ...second });
  const scope = (secret, body) => {
    const { headers, raw } = signed(secret, body);
    return meta.scopeWebhook(headers, raw, body);
  };
  const changes = r => r.body.entry.flatMap(e => e.changes).length;
  // lo propio pasa
  assert.equal(changes(scope(SECRET_B, inboundTo(NUMBER_B))), 1);
  assert.equal(changes(scope(SECRET, inboundTo(NUMBER))), 1);
  assert.equal(changes(scope(SECRET, inboundTo('109000000000999'))), 1, 'un número sin declarar es de la principal');
  // lo ajeno se descarta, en los dos sentidos
  const foreign = scope(SECRET, inboundTo(NUMBER_B));
  assert.deepEqual([changes(foreign), foreign.dropped, foreign.accounts], [0, 1, [PRIMARY]]);
  assert.deepEqual([changes(scope(SECRET_B, inboundTo(NUMBER))), scope(SECRET_B, inboundTo(NUMBER)).dropped], [0, 1]);
  // una petición mezclada conserva sólo lo de quien firmó
  const mixed = {
    object: 'whatsapp_business_account',
    entry: [...inboundTo(NUMBER).entry, ...inboundTo(NUMBER_B).entry],
  };
  const kept = scope(SECRET_B, mixed);
  assert.equal(kept.dropped, 1);
  assert.deepEqual(
    kept.body.entry.flatMap(e => e.changes).map(c => c.value.metadata.phone_number_id),
    [NUMBER_B],
  );
  // avisos de cuenta y de plantilla (sin número): sólo los de la principal
  const notice = entryId => metaBody({ event: 'APPROVED' }, { field: 'message_template_status_update', entryId });
  assert.equal(changes(scope(SECRET, notice(WABA_ID))), 1);
  assert.equal(changes(scope(SECRET_B, notice(WABA_ID_2))), 0, 'las plantillas de una adicional aún no se llevan aquí');
  assert.equal(changes(scope(SECRET, notice(WABA_ID_2))), 0, 'ni aunque lo firme la principal');
});

test('dos cuentas de una misma app (mismo secreto) se atienden las dos', () => {
  const { meta } = lab({ ...base, ...second, META_BIOTERRA_APP_SECRET: SECRET });
  const body = inboundTo(NUMBER_B);
  const { headers, raw } = signed(SECRET, body);
  const scoped = meta.scopeWebhook(headers, raw, body);
  assert.equal(scoped.dropped, 0);
  assert.deepEqual(scoped.accounts, [PRIMARY, 'bioterra']);
});

// ---- De punta a punta: el servidor real contra un Meta de mentira con dos apps.
const ref = () => randomUUID();
const node = (id, type, data = {}) => ({ id, type, x: 0, y: 0, data });
async function greetingFlow(api, brandId, text) {
  const current = (await api('/api/automation')).brands.find(b => b.id === brandId);
  await api('/api/automation/brands/' + brandId, {
    method: 'PATCH',
    body: { enabled: true, expectedRevision: current.revision },
  });
  const graph = {
    v: 1,
    start: 'n1',
    variables: [],
    nodes: [node('n1', 'start'), node('m1', 'message', { parts: [{ kind: 'text', text }] })],
    edges: [{ from: 'n1', port: 'next', to: 'm1' }],
  };
  const flow = (
    await api('/api/chatflows', {
      body: { brandId, name: 'Saludo ' + ref().slice(0, 6), graph, start: { type: 'first_message' }, clientRef: ref() },
      expected: 201,
    })
  ).flow;
  const published = await api('/api/chatflows/' + flow.id + '/publish', { body: { expectedRevision: flow.revision } });
  await api('/api/chatflows/' + flow.id + '/activate', { body: { expectedRevision: published.flow.revision } });
}

test('de punta a punta: dos apps de Meta conviven, cada una con su número, su token y su webhook', async t => {
  const ANA = '5215511111111';
  const BETO = '5215522222222';
  const { META_BIOTERRA_PHONE_NUMBER_ID: _, ...rest } = second;
  const W = await whatsappLab(t, {
    AI_PROVIDER: '',
    WA_PING_COOLDOWN_MS: '0',
    META_WABA_ID: WABA_ID,
    ...rest,
    META_BIOTERRA_PHONE_NUMBER_ID: NUMBER_B,
  });
  const origin = W.origin();
  const api = (path, options = {}) => call(origin, path, { cookie: W.admin, ...options });
  // El Meta de mentira conoce la segunda app, y cada número (y el archivo de más abajo) sólo admite el token de su app.
  W.meta.tokens.add(TOKEN_B);
  W.meta.owners.set(NUMBER, TOKEN);
  W.meta.owners.set(NUMBER_B, TOKEN_B);
  W.meta.owners.set('880077', TOKEN_B);
  W.meta.health.numbers.set(NUMBER_B, numberHealth({ display_phone_number: '+1 555 010 0077', verified_name: 'Dos' }));
  await api('/api/whatsapp/numbers/' + NUMBER_B, {
    method: 'PUT',
    body: { brandId: 'odonteck', courseId: 'odontologia', label: 'Número de la segunda app', expectedRevision: 0 },
  });
  await greetingFlow(api, 'globalvet', 'Hola, somos GlobalVet.');
  await greetingFlow(api, 'odonteck', 'Hola, somos OdonTeck.');
  const sentFrom = from => W.meta.sent.filter(m => m.from === from && !m.refused);
  const stored = id => W.db.prepare('SELECT * FROM messages WHERE client_ref=?').get('meta:' + id);
  const toB = (from, id, message, options = {}) =>
    metaHook(origin, metaInboundValue(from, id, message, { to: NUMBER_B }), { secret: SECRET_B, ...options });

  // 1) la app de siempre: entra por su webhook y el saludo sale por su número con su token
  assert.equal((await metaText(origin, ANA, 'wamid.ana.1', 'Hola')).status, 200);
  await until(() => sentFrom(NUMBER).some(m => m.to === ANA), 'el saludo de la principal salió', {
    logs: W.state.server.logs,
  });
  // 2) la segunda app: firma con SU secreto y la respuesta sale por SU número con SU token
  assert.equal((await toB(BETO, 'wamid.beto.1', { type: 'text', text: { body: 'Hola' } })).status, 200);
  await until(() => sentFrom(NUMBER_B).some(m => m.to === BETO), 'el saludo de la segunda app salió', {
    logs: W.state.server.logs,
  });
  assert.equal(sentFrom(NUMBER_B).find(m => m.to === BETO).text.body, 'Hola, somos OdonTeck.');
  assert.equal(sentFrom(NUMBER).find(m => m.to === ANA).text.body, 'Hola, somos GlobalVet.');
  const sends = W.meta.calls.filter(c => c.method === 'POST' && c.path.endsWith('/messages'));
  assert.ok(sends.length >= 2);
  for (const c of sends)
    assert.equal(c.token, c.path.includes('/' + NUMBER_B + '/') ? TOKEN_B : TOKEN, 'cada envío con el token de su app');
  assert.equal(W.meta.sent.filter(m => m.refused).length, 0);
  assert.equal(stored('wamid.beto.1').text, 'Hola');
  const conv = W.db.prepare('SELECT * FROM conversations WHERE id=?').get(stored('wamid.beto.1').conversation_id);
  assert.deepEqual([conv.brand_id, conv.wa_number], ['odonteck', NUMBER_B]);

  // 3) un archivo que llega al número de la segunda app se baja con el token de la segunda app
  const image = await toB(BETO, 'wamid.beto.foto', { type: 'image', image: { id: '880077', mime_type: 'image/png' } });
  assert.equal(image.status, 200);
  await until(() => stored('wamid.beto.foto'), 'la imagen quedó en la conversación', { logs: W.state.server.logs });
  assert.ok(W.meta.downloads.includes('880077'));
  assert.deepEqual([...new Set(W.meta.calls.filter(c => c.path.includes('880077')).map(c => c.token))], [TOKEN_B]);

  // 4) una app no puede hablar por el número de la otra, en ningún sentido; y una firma de nadie se rechaza
  const crossed = await metaHook(
    origin,
    metaInboundValue(ANA, 'wamid.cruzado.1', { type: 'text', text: { body: 'Soy otra app' } }, { to: NUMBER_B }),
  );
  assert.equal(crossed.status, 200, 'se contesta 200 para que Meta no reintente, pero no se guarda nada');
  const crossedBack = await metaHook(
    origin,
    metaInboundValue(BETO, 'wamid.cruzado.2', { type: 'text', text: { body: 'Soy otra app' } }, { to: NUMBER }),
    { secret: SECRET_B },
  );
  assert.equal(crossedBack.status, 200);
  const nobody = await toB(BETO, 'wamid.nadie', { type: 'text', text: { body: 'x' } }, { secret: 'secreto-de-nadie' });
  assert.equal(nobody.status, 401);
  assert.equal((await metaText(origin, ANA, 'wamid.ana.2', 'Sigo aquí')).status, 200);
  await until(() => stored('wamid.ana.2'), 'un mensaje legítimo posterior ya se procesó');
  for (const id of ['wamid.cruzado.1', 'wamid.cruzado.2', 'wamid.nadie']) {
    assert.equal(stored(id), undefined, id + ' no entró a ninguna conversación');
    assert.equal(W.inboxRow(id), undefined, id + ' ni siquiera se guardó en la bandeja de webhooks');
  }

  // 5) la verificación del webhook acepta la palabra de cada app
  const verify = async token => {
    const r = await fetch(
      origin + '/api/webhooks/channel/meta?hub.mode=subscribe&hub.challenge=4711&hub.verify_token=' + token,
    );
    return [r.status, r.status === 200 ? await r.text() : ''];
  };
  assert.deepEqual(await verify(VERIFY_B), [200, '4711']);
  assert.deepEqual(await verify('verifica-123'), [200, '4711']);
  assert.equal((await verify('otra-palabra'))[0], 403);

  // 6) Conectores muestra las cuentas sin ningún secreto y prueba cada una con su token
  const status = await api('/api/whatsapp');
  assert.deepEqual(
    status.accounts.map(a => [a.key, a.configured]),
    [
      [PRIMARY, true],
      ['bioterra', true],
    ],
  );
  assert.equal(status.numbers.find(n => n.phoneNumberId === NUMBER_B).account, 'bioterra');
  assert.equal(status.numbers.find(n => n.phoneNumberId === NUMBER).account, PRIMARY);
  const shown = JSON.stringify(status);
  for (const secret of [TOKEN, TOKEN_B, SECRET, SECRET_B, VERIFY_B])
    assert.equal(shown.includes(secret), false, 'el estado no lleva llaves');
  const ping = await api('/api/whatsapp/ping', { body: { phoneNumberId: NUMBER_B } });
  assert.deepEqual([ping.ok, ping.account, ping.verifiedName], [true, 'bioterra', 'Dos']);
  assert.equal(W.meta.calls.findLast(c => c.method === 'GET' && c.path === '/v25.0/' + NUMBER_B).token, TOKEN_B);
  const pingMain = await api('/api/whatsapp/ping', { body: {} });
  assert.deepEqual([pingMain.ok, pingMain.account, pingMain.phoneNumberId], [true, PRIMARY, NUMBER]);
  // suscribir una cuenta que no existe no toca a Meta
  await api('/api/whatsapp/subscribe', { body: { account: 'nadie' }, expected: 404 });
});

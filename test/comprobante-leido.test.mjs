// Comprobante leído por la IA (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md): la comparación con el pedido es una función
// pura (monto igual, menor, mayor u otra moneda; fecha dentro o fuera del plazo; ilegible); con Claude de mentira, un
// comprobante del chat de prueba queda leído y el chat del equipo lo muestra con su veredicto y el motivo sugerido; la IA
// recibe la imagen y nunca decide: validar sigue siendo de una persona; sin IA, el comprobante se valida a mano; la
// lectura se puede reintentar. Todos los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseReceipt } from '../server/modules/receipt-reading/reader.mjs';
import { compare, money } from '../server/modules/receipt-reading/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
]).toString('base64');
const DAY = 24 * 3600_000;

test('comparación con el pedido: monto, moneda, fecha, forma y referencia; nunca decide por sí sola', () => {
  const now = Date.UTC(2026, 10, 28, 18);
  const order = { amount_cents: 59900, currency: 'MXN', created_at: now - 2 * DAY };
  const ok = compare(
    {
      operationState: 'completed',
      legible: true,
      amountCents: 59900,
      currency: 'MXN',
      date: '2026-11-28',
      method: 'transferencia',
      ref4: '4821',
    },
    order,
    now,
  );
  assert.equal(ok.verdict, 'match');
  assert.equal(ok.suggestedReason, '');
  assert.deepEqual(
    ok.checks.map(c => [c.key, c.ok, c.value]),
    [
      ['amount', true, money(59900)],
      ['date', true, '28 nov 2026'],
      ['method', true, 'Transferencia'],
      ['ref', null, '•••• 4821'],
      ['state', true, 'El documento indica operación realizada'],
    ],
  );
  const less = compare(
    { operationState: 'completed', legible: true, amountCents: 39900, currency: 'MXN', date: '2026-11-28' },
    order,
    now,
  );
  assert.equal(less.verdict, 'mismatch');
  assert.equal(less.checks[0].ok, false);
  assert.match(less.checks[0].detail, /faltan \$200\.00 MXN/);
  assert.match(less.suggestedReason, /muestra \$399\.00 MXN y el pedido es de \$599\.00 MXN: faltan \$200\.00 MXN/);
  const more = compare(
    { operationState: 'completed', legible: true, amountCents: 69900, currency: 'MXN', date: '2026-11-28' },
    order,
    now,
  );
  assert.equal(more.verdict, 'check', 'el exceso requiere conciliación');
  assert.match(more.checks[0].detail, /\$100\.00 MXN de más/);
  const usd = compare(
    { operationState: 'completed', legible: true, amountCents: 59900, currency: 'USD', date: '2026-11-28' },
    order,
    now,
  );
  assert.equal(usd.verdict, 'mismatch');
  assert.match(usd.suggestedReason, /está en USD/);
  const old = compare(
    { operationState: 'completed', legible: true, amountCents: 59900, currency: 'MXN', date: '2026-10-01' },
    order,
    now,
  );
  assert.equal(old.verdict, 'check', 'una fecha vieja pide revisar, no rechaza');
  assert.equal(old.checks[1].ok, false);
  assert.match(old.suggestedReason, /La fecha del comprobante \(1 oct 2026\) no corresponde/);
  const blank = compare(
    { operationState: 'completed', legible: true, amountCents: null, date: null, method: null, ref4: null },
    order,
    now,
  );
  assert.equal(blank.verdict, 'check', 'falta el importe');
  assert.equal(
    compare({ operationState: 'completed', legible: true, amountCents: 59900 }, order, now).verdict,
    'check',
  );
  assert.deepEqual(
    blank.checks.map(c => c.ok),
    [null, null, null, null, true],
  );
  const bad = compare({ legible: false }, order, now);
  assert.equal(bad.verdict, 'unreadable');
  assert.match(bad.suggestedReason, /foto más clara/);
  assert.equal(compare(null, order, now).verdict, 'unreadable');
});

test('un importe exacto no acredita estados pendientes, históricos sin estado ni fechas imposibles', () => {
  const order = { amount_cents: 25125, currency: 'MXN', created_at: Date.UTC(2026, 11, 1) };
  const base = { legible: true, amount_cents: 25125, currency: 'MXN', date: '2026-12-02' };
  for (const state of ['pending', 'failed', 'reversed', 'instructions', 'unknown', '', null, undefined]) {
    const read = parseReceipt({ ...base, operation_state: state });
    assert.equal(compare(read, order, Date.UTC(2026, 11, 2)).verdict, 'check');
  }
  const invalid = parseReceipt({
    ...base,
    operation_state: 'completed',
    date: '2026-02-31',
    reference_last4: '12345678',
    amount_cents: true,
  });
  assert.equal(invalid.date, null);
  assert.equal(invalid.ref4, null);
  assert.equal(invalid.amountCents, null);
});

// Claude de mentira (el SDK respeta ANTHROPIC_BASE_URL): devuelve lo que la prueba programe por comprobante, en orden.
async function fakeClaude(t) {
  const answers = [];
  const requests = [];
  const stub = createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      const next = answers.shift() || { legible: false, note: 'sin programar' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_' + requests.length,
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [{ type: 'text', text: JSON.stringify(next) }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1200, output_tokens: 80 },
        }),
      );
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => stub.close(r)));
  return {
    answers,
    requests,
    env: {
      AI_PROVIDER: 'claude',
      ANTHROPIC_API_KEY: 'sk-ant-prueba-local',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + stub.address().port,
      AI_MONTHLY_CALL_LIMIT: '50',
      AI_MONTHLY_TOKEN_LIMIT: '',
    },
  };
}

test('chat de prueba: el comprobante queda leído y comparado, la franja lo muestra, la IA nunca confirma y la lectura se reintenta', async t => {
  const claude = await fakeClaude(t);
  const dir = await mkdtemp(join(tmpdir(), 'crm-comprobante-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ...claude.env, ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  assertSchemaCurrent(db);
  const admin = await registerAdmin(origin, code);
  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const ana = await register('ana', 'Ana Ruiz');
  const ps = (await call(origin, '/api/payments/settings', { cookie: admin })).settings.find(
    s => s.brand_id === 'globalvet',
  );
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, linkHours: 48, expectedRevision: ps.revision },
  });
  const sale = async cookie => {
    const conv = (await call(origin, '/api/conversations', { cookie, body: { courseId: 'aves', channel: 'whatsapp' } }))
      .conversation;
    const order = (
      await call(origin, '/api/conversations/' + conv.id + '/orders', { cookie: admin, body: {}, expected: 201 })
    ).order;
    return { conv, order };
  };
  const sendReceipt = (cookie, conv, fileKey = conv.id) =>
    call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie,
      body: {
        text: '',
        clientRef: randomUUID(),
        attachment: {
          name: 'comprobante.png',
          type: 'image/png',
          base64: Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from(fileKey)]).toString('base64'),
        },
      },
      expected: 201,
    });
  const chat = id => call(origin, '/api/course-access/conversations/' + id, { cookie: admin });
  const readingOf = async id =>
    until(
      async () => {
        const s = await chat(id);
        return s.receipt?.reading && !['working', 'pending'].includes(s.receipt.reading.status) ? s : null;
      },
      'la lectura del comprobante',
      { logs: server.logs },
    );

  // 1) coincide: la IA recibe la imagen sin sugerirle el importe, y la franja trae monto, fecha, forma y referencia en verde
  const first = await sale(ana);
  const cents = first.order.amount_cents ?? Number(String(first.order.amountLabel || '').replace(/[^0-9]/g, ''));
  claude.answers.push({
    legible: true,
    operation_state: 'completed',
    amount_cents: cents,
    currency: 'MXN',
    date: new Date().toISOString().slice(0, 10),
    method: 'transferencia',
    reference_last4: '4821',
    note: '',
  });
  await sendReceipt(ana, first.conv);
  let state = await readingOf(first.conv.id);
  assert.equal(state.order.status, 'review', 'sigue por revisar: la IA no confirma');
  let r = state.receipt.reading;
  assert.equal(r.status, 'done');
  assert.equal(r.verdict, 'match');
  assert.equal(r.ref4, '4821');
  assert.deepEqual(
    r.checks.map(c => [c.key, c.ok]),
    [
      ['amount', true],
      ['date', true],
      ['method', true],
      ['ref', null],
      ['state', true],
    ],
  );
  assert.equal(r.model, 'claude-sonnet-5-5');
  const req = claude.requests[0];
  assert.equal(req.messages[0].content[0].type, 'image');
  assert.equal(req.messages[0].content[0].source.media_type, 'image/png');
  assert.doesNotMatch(req.messages[0].content[1].text, /[0-9$]|importe esperado/);
  assert.match(req.system, /NO transcribas nombres de personas/);
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit WHERE action='ai.call' AND entity_id LIKE '%receipt%'").get().n,
    1,
  );
  assert.equal(db.prepare('SELECT status FROM receipts').get().status, 'pending');
  // la misma lectura se puede pedir aparte; la persona cliente no la ve
  assert.equal(
    (await call(origin, '/api/receipt-reading/receipts/' + state.receipt.id, { cookie: admin })).reading.verdict,
    'match',
  );
  await call(origin, '/api/receipt-reading/receipts/' + state.receipt.id, { cookie: ana, expected: 403 });

  await sendReceipt(ana, first.conv);
  assert.equal(db.prepare('SELECT count(*) n FROM receipts WHERE order_id=?').get(first.order.id).n, 1);
  assert.equal(
    db.prepare("SELECT count(*) n FROM payment_events WHERE order_id=? AND kind='receipt.received'").get(first.order.id)
      .n,
    1,
  );

  // 2) no coincide: el monto en rojo, cuánto falta y el motivo listo para pedir el comprobante correcto
  const bea = await register('bea', 'Bea Soto');
  const second = await sale(bea);
  claude.answers.push({
    legible: true,
    operation_state: 'completed',
    amount_cents: 10000,
    currency: 'MXN',
    date: '2026-11-28',
    method: 'oxxo',
    reference_last4: 'ab12',
  });
  await sendReceipt(bea, second.conv);
  state = await readingOf(second.conv.id);
  r = state.receipt.reading;
  assert.equal(r.verdict, 'mismatch');
  assert.equal(r.checks[0].ok, false);
  assert.match(r.checks[0].detail, /faltan/);
  assert.match(r.suggestedReason, /muestra \$100\.00 MXN y el pedido es de/);
  await call(origin, '/api/payments/receipts/' + state.receipt.id + '/accept', {
    cookie: admin,
    body: {},
    expected: 409,
  });
  assert.equal(db.prepare('SELECT count(*) n FROM enrollments WHERE order_id=?').get(second.order.id).n, 0);
  // rechazar con ese motivo sigue siendo la ruta de pagos de siempre, y la persona lo recibe
  await call(origin, '/api/payments/receipts/' + state.receipt.id + '/reject', {
    cookie: admin,
    body: { reason: r.suggestedReason },
  });
  const said = db
    .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind!='customer' ORDER BY seq DESC LIMIT 1")
    .get(second.conv.id).text;
  assert.match(said, /No pudimos validar tu comprobante.*faltan/);

  // 3) ilegible → «no se alcanza a leer»; y el reintento vuelve a pedirle a la IA
  const cris = await register('cris', 'Cris Vega');
  const third = await sale(cris);
  claude.answers.push({ legible: false, note: 'Imagen borrosa' });
  await sendReceipt(cris, third.conv);
  state = await readingOf(third.conv.id);
  assert.equal(state.receipt.reading.verdict, 'unreadable');
  assert.equal(state.receipt.reading.note, 'Imagen borrosa');
  await call(origin, '/api/receipt-reading/receipts/' + state.receipt.id + '/retry', {
    cookie: ana,
    body: {},
    expected: 403,
  });
  claude.answers.push({
    legible: true,
    operation_state: 'completed',
    amount_cents: cents,
    currency: 'MXN',
    date: null,
    method: null,
    reference_last4: null,
  });
  await call(origin, '/api/receipt-reading/receipts/' + state.receipt.id + '/retry', { cookie: admin, body: {} });
  state = await until(
    async () => {
      const s = await chat(third.conv.id);
      return s.receipt?.reading?.status === 'done' && s.receipt.reading.verdict !== 'unreadable' ? s : null;
    },
    'la segunda lectura',
    { logs: server.logs },
  );
  assert.equal(state.receipt.reading.verdict, 'check');
  assert.equal(state.receipt.reading.checks[1].ok, null, 'fecha ausente requiere revisión');
  assert.equal(claude.requests.length, 4);
  await call(origin, '/api/payments/receipts/' + (await chat(first.conv.id)).receipt.id + '/accept', {
    cookie: admin,
    body: {},
  });
  await sendReceipt(bea, second.conv, first.conv.id);
  const duplicate = await chat(second.conv.id);
  assert.match(duplicate.receipt.hold, /mismo archivo/);
  await call(origin, '/api/payments/receipts/' + duplicate.receipt.id + '/accept', {
    cookie: admin,
    body: {},
    expected: 409,
  });
  assert.equal((await chat(second.conv.id)).enrollment, null);
});

test('sin IA activa: el comprobante se valida a mano, como siempre, y la franja no inventa una lectura', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-comprobante-off-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const admin = await registerAdmin(origin, code);
  const ana = (
    await call(origin, '/api/auth/register', { body: { username: 'ana', name: 'Ana Ruiz', password: PASSWORD } })
  ).cookie;
  const ps = (await call(origin, '/api/payments/settings', { cookie: admin })).settings.find(
    s => s.brand_id === 'globalvet',
  );
  await call(origin, '/api/payments/brands/globalvet', {
    cookie: admin,
    method: 'PATCH',
    body: { enabled: true, linkHours: 48, expectedRevision: ps.revision },
  });
  const conv = (
    await call(origin, '/api/conversations', { cookie: ana, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  await call(origin, '/api/conversations/' + conv.id + '/orders', { cookie: admin, body: {}, expected: 201 });
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: ana,
    body: { text: '', clientRef: randomUUID(), attachment: { name: 'c.png', type: 'image/png', base64: PNG } },
    expected: 201,
  });
  const state = await until(
    async () => {
      const s = await call(origin, '/api/course-access/conversations/' + conv.id, { cookie: admin });
      return s.receipt?.reading?.status === 'off' ? s : null;
    },
    'la lectura apagada',
    { logs: server.logs },
  );
  assert.equal(state.receipt.reading.status, 'off');
  assert.match(state.receipt.reading.reason, /simulado/);
  assert.equal(state.receipt.reading.verdict, undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='ai.call'").get().n, 0);
});

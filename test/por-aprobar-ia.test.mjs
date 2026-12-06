import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin } from './helpers/crm.mjs';
import { buildSystem, buildUser, cleanAnswer, problemOf } from '../server/modules/por-aprobar/ai-fix.mjs';

// «Corregir ahora con IA» (docs/PLAN_POR_APROBAR.md): desde la bandeja, la IA del CRM propone otra versión de una
// respuesta en borrador siguiendo lo que pide la persona. Se comprueba que proponer NO guarda nada, que la propuesta
// sólo la usa quien la pidió y una sola vez, que al usarla el borrador se corrige en su lugar (sigue en borrador) y
// queda la nota con su «antes», que lo que la IA devuelve mal no se enseña, que cada propuesta cuenta contra el tope
// de la IA y que sin IA la opción no existe. Anthropic de mentira (ANTHROPIC_BASE_URL): sin red ni gasto. Datos inventados.

const QUESTION = '¿Hay estacionamiento para bicicletas en la sede?';
const ANSWER =
  'Sí 🙌 La sede tiene un estacionamiento techado para bicicletas junto a la entrada principal. Sólo trae tu candado y avisa en recepción al llegar.';
const SHORT = 'Sí, hay estacionamiento techado para bicicletas junto a la entrada. Sólo trae tu candado.';

// Un servidor que imita la API de mensajes: contesta lo que diga `next()` y guarda lo que recibió.
async function fakeAnthropic() {
  const seen = [];
  const state = { reply: SHORT };
  const stub = createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      seen.push(raw ? JSON.parse(raw) : null);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_prueba',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [{ type: 'text', text: state.reply }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 120, output_tokens: 40 },
        }),
      );
    });
  });
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
  return { seen, state, url: 'http://127.0.0.1:' + stub.address().port, close: () => new Promise(r => stub.close(r)) };
}

async function setup(t, env) {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-ia-'));
  const code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '', APP_ORIGIN: '', ...env },
  });
  const box = { db: null };
  t.after(async () => {
    try {
      box.db?.close();
    } catch {
      // ya estaba cerrada
    }
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  const db = (box.db = openDb(dir));
  assertSchemaCurrent(db);
  const api = (path, options = {}) => call(origin, path, { cookie: admin, ...options });
  const key = (
    await api('/api/integrations/keys', {
      body: { brandId: 'globalvet', name: 'Claude de la prueba', scopes: ['knowledge'] },
      expected: 201,
    })
  ).token;
  let rid = 0;
  const tool = async (name, args = {}) => {
    const r = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }),
    });
    const out = (await r.json()).result;
    assert.equal(out.isError, false, out.content[0].text);
    return JSON.parse(out.content[0].text);
  };
  const draft = async (pregunta = QUESTION, respuesta = ANSWER) =>
    (await tool('proponer_conocimiento', { pregunta, respuesta, tema: 'general' })).entradaId;
  const fix = (id, body, options = {}) =>
    call(origin, `/api/por-aprobar/knowledge/${id}/fix`, { cookie: admin, body, ...options });
  const apply = (id, token, options = {}) =>
    call(origin, `/api/por-aprobar/knowledge/${id}/fix/apply`, { cookie: admin, body: { token }, ...options });
  const row = id => db.prepare('SELECT * FROM knowledge_entries WHERE id=?').get(id);
  const card = async (id, cookie = admin) =>
    (await call(origin, '/api/por-aprobar', { cookie })).items.find(i => i.key === 'knowledge:' + id);
  const aiCalls = () =>
    db
      .prepare("SELECT entity_id FROM audit WHERE action='ai.call'")
      .all()
      .map(r => JSON.parse(r.entity_id).kind);
  const notes = id => db.prepare("SELECT * FROM approval_notes WHERE kind='knowledge' AND entity_id=?").all(id);
  return { origin, admin, db, api, key, tool, draft, fix, apply, row, card, aiCalls, notes };
}

test('corregir con IA · piezas puras: qué se le dice a la IA y qué se acepta de vuelta', () => {
  const system = buildSystem({ brandName: 'GlobalVet' });
  assert.ok(system.includes('GlobalVet'));
  assert.ok(/Nunca escribas precios/.test(system));
  assert.ok(/Por completar/.test(system));
  const user = buildUser({ question: QUESTION, answer: ANSWER, note: 'Hazla más corta.' });
  assert.ok(user.includes(QUESTION) && user.includes(ANSWER) && user.includes('Hazla más corta.'));
  assert.ok(!user.includes('Ya propusiste'));
  assert.ok(buildUser({ question: QUESTION, answer: ANSWER, note: 'x', previous: SHORT }).includes(SHORT));

  assert.equal(cleanAnswer('  «Hola, sí hay.»  '), 'Hola, sí hay.');
  assert.equal(cleanAnswer('```\nHola, sí hay.\n```'), 'Hola, sí hay.');
  assert.equal(cleanAnswer('<<<\nHola, sí hay.\n>>>'), 'Hola, sí hay.');
  assert.equal(cleanAnswer('Sí hay. Dile «gracias» al equipo.'), 'Sí hay. Dile «gracias» al equipo.');

  assert.equal(problemOf(SHORT, ANSWER), null);
  assert.match(problemOf('', ANSWER), /no devolvió/);
  assert.match(problemOf('{"respuesta": "Sí hay estacionamiento."}', ANSWER), /no devolvió/);
  assert.match(problemOf('Sí.', ANSWER), /corta/);
  assert.match(problemOf('x'.repeat(1501), ANSWER), /larga/);
  assert.match(problemOf('Sí hay, y el curso cuesta $500.', ANSWER), /precio/);
  assert.match(problemOf('Sí hay, por 300 pesos al mes.', ANSWER), /precio/);
  assert.match(problemOf(ANSWER.replace(/ /g, '  '), ANSWER), /igual/);
});

test('corregir con IA · sin IA activa la opción no existe y nada se llama', async t => {
  const { draft, fix, row, card, aiCalls } = await setup(t, { AI_PROVIDER: '' });
  const id = await draft();
  const c = await card(id);
  assert.equal(c.fixable, false, 'con el motor simulado no se ofrece');
  assert.equal(c.tryable, true, 'probar sigue igual');
  const r = await fix(id, { note: 'Hazla más corta.', expectedRevision: 1 });
  assert.equal(r.suggestion, null);
  assert.match(r.detail, /no está activa/);
  assert.equal(row(id).revision, 1);
  assert.deepEqual(aiCalls(), []);
});

test('corregir con IA · propone sin guardar, se usa una sola vez y deja la nota con su «antes»', async t => {
  const ai = await fakeAnthropic();
  t.after(() => ai.close());
  const { origin, admin, db, api, key, draft, fix, apply, row, card, aiCalls, notes } = await setup(t, {
    AI_PROVIDER: 'claude',
    ANTHROPIC_API_KEY: 'clave-de-prueba-que-no-sale',
    ANTHROPIC_BASE_URL: ai.url,
    AI_MODEL: 'claude-sonnet-5-5',
  });
  const id = await draft();
  const all = (await api('/api/por-aprobar')).items;
  assert.equal(all.find(i => i.key === 'knowledge:' + id).fixable, true, 'una respuesta en borrador se puede corregir');
  assert.ok(
    all.filter(i => i.kind !== 'knowledge').every(i => i.fixable === false),
    'sólo las respuestas del conocimiento',
  );

  // ---- proponer: la IA recibe la pregunta, la respuesta y el pedido; nada queda escrito
  const first = await fix(id, { note: '  Hazla más corta.  ', expectedRevision: 1 });
  assert.ok(first.suggestion, JSON.stringify(first));
  assert.equal(first.suggestion.answer, SHORT);
  assert.equal(first.suggestion.note, 'Hazla más corta.');
  assert.equal(first.suggestion.revision, 1);
  assert.equal(typeof first.suggestion.token, 'string');
  assert.equal(ai.seen.length, 1);
  const sent = ai.seen[0];
  assert.ok(String(sent.system).includes('GlobalVet') || JSON.stringify(sent.system).includes('GlobalVet'));
  const said = JSON.stringify(sent.messages);
  assert.ok(said.includes('estacionamiento techado') && said.includes('Hazla más corta.'), said);
  assert.ok(!JSON.stringify(sent).includes('clave-de-prueba'), 'la clave no viaja en el cuerpo');
  assert.deepEqual([row(id).status, row(id).revision, row(id).answer], ['draft', 1, ANSWER], 'proponer no guarda nada');
  assert.equal(notes(id).length, 0, 'ni deja nota');
  assert.deepEqual(aiCalls(), ['por-aprobar-fix'], 'la llamada cuenta contra el tope, con su tipo');

  // ---- lo que la IA devuelve mal no se enseña
  ai.state.reply = SHORT + ' Cuesta $350 al mes.';
  const price = await fix(id, { note: 'Agrega el precio.', expectedRevision: 1 });
  assert.equal(price.suggestion, null);
  assert.match(price.detail, /precio/);
  ai.state.reply = ANSWER;
  assert.match((await fix(id, { note: 'Déjala igual.', expectedRevision: 1 })).detail, /igual/);
  ai.state.reply = '{"respuesta":"Sí hay estacionamiento para bicicletas."}';
  assert.match((await fix(id, { note: 'Otra.', expectedRevision: 1 })).detail, /no devolvió/);
  assert.equal(row(id).revision, 1);

  // ---- «Otra versión»: la IA sabe cuál ya propuso, y la propuesta anterior deja de valer
  const OTHER = 'Claro: junto a la entrada hay un estacionamiento techado para bicicletas. Trae tu candado.';
  ai.state.reply = OTHER;
  const second = await fix(id, { note: 'Hazla más corta.', expectedRevision: 1, again: first.suggestion.token });
  assert.equal(second.suggestion.answer, OTHER);
  const again = JSON.stringify(ai.seen.at(-1).messages);
  assert.ok(again.includes('Ya propusiste') && again.includes('Sólo trae tu candado'), again);
  await apply(id, first.suggestion.token, { expected: 404 });

  // ---- una propuesta es de quien la pidió, y de esa respuesta
  const register = async username =>
    (await call(origin, '/api/auth/register', { body: { username, name: 'Otra persona', password: PASSWORD } })).cookie;
  const idOf = username => db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
  const otherAdmin = await register('otra-admin');
  db.prepare("UPDATE users SET role='admin' WHERE username='otra-admin'").run();
  await apply(id, second.suggestion.token, { cookie: otherAdmin, expected: 404 });
  const otherId = await draft(
    '¿Tienen cafetería en la sede?',
    'Sí, la sede tiene una cafetería abierta en horario de clases.',
  );
  await apply(otherId, second.suggestion.token, { expected: 404 });
  await apply(id, 'no-existe', { expected: 404 });
  assert.equal(row(id).revision, 1);

  // ---- usarla: el MISMO borrador cambia, sigue en borrador, y queda la nota con lo que decía antes
  const used = await apply(id, second.suggestion.token);
  assert.deepEqual([used.ok, used.revision], [true, 2]);
  const after = row(id);
  assert.deepEqual([after.status, after.revision, after.answer, after.question], ['draft', 2, OTHER, QUESTION]);
  assert.equal(after.approved_at, null);
  const left = notes(id);
  assert.equal(left.length, 1);
  assert.equal(left[0].note, 'Hazla más corta.');
  assert.equal(left[0].stamp, '1', 'sellada con la revisión anterior');
  assert.equal(left[0].closed_at, null);
  assert.ok(String(left[0].before_preview).includes('avisa en recepción'), 'guarda cómo se veía antes');
  const c = await card(id);
  assert.equal(c.stamp, '2');
  assert.equal(c.note.changedAfter, true, 'la tarjeta enseña «Ya cambió» con su Antes / Ahora');
  assert.ok(c.note.before.blocks.some(b => b.text.includes('avisa en recepción')));
  assert.ok(c.preview.blocks.some(b => b.text === OTHER));
  await apply(id, second.suggestion.token, { expected: 404 }); // una sola vez
  assert.equal(row(id).revision, 2);

  // ---- si el borrador cambió mientras tanto, la propuesta ya no vale
  await fix(id, { note: 'Más cálida.', expectedRevision: 1 }, { expected: 409 });
  ai.state.reply = SHORT;
  const stale = await fix(id, { note: 'Más corta todavía.', expectedRevision: 2 });
  assert.ok(stale.suggestion);
  db.prepare('UPDATE knowledge_entries SET revision=revision+1 WHERE id=?').run(id);
  await apply(id, stale.suggestion.token, { expected: 409 });
  assert.equal(row(id).answer, OTHER);

  // ---- lo que no pasa
  const callsBefore = ai.seen.length;
  // (con la otra administradora: el límite de propuestas por minuto es por persona)
  await fix(id, { note: '   ', expectedRevision: 3 }, { cookie: otherAdmin, expected: 400 });
  await fix(id, { note: 'x'.repeat(601), expectedRevision: 3 }, { cookie: otherAdmin, expected: 400 });
  await fix(randomUUID(), { note: 'Más corta.', expectedRevision: 1 }, { cookie: otherAdmin, expected: 404 });
  const withKey = await fetch(`${origin}/api/por-aprobar/knowledge/${id}/fix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, Cookie: admin, Origin: origin },
    body: JSON.stringify({ note: 'Más corta.', expectedRevision: 3 }),
  });
  assert.equal(withKey.status, 403, 'una llave no usa la bandeja');
  const agent = await register('asesora-gv');
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-gv'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(idOf('asesora-gv'), 'globalvet');
  await fix(id, { note: 'Más corta.', expectedRevision: 3 }, { cookie: agent, expected: 404 });
  // ya aprobada deja de estar pendiente: no hay nada que corregir
  await api(`/api/replies/knowledge/${otherId}/approve`, { body: { expectedRevision: 1 } });
  await fix(otherId, { note: 'Más corta.', expectedRevision: 2 }, { cookie: otherAdmin, expected: 404 });
  assert.equal(ai.seen.length, callsBefore, 'nada de esto llama a la IA');
});

test('corregir con IA · respeta el tope mensual de la IA', async t => {
  const ai = await fakeAnthropic();
  t.after(() => ai.close());
  const { draft, fix, row } = await setup(t, {
    AI_PROVIDER: 'claude',
    ANTHROPIC_API_KEY: 'clave-de-prueba-que-no-sale',
    ANTHROPIC_BASE_URL: ai.url,
    AI_MODEL: 'claude-sonnet-5-5',
    AI_MONTHLY_CALL_LIMIT: '1',
  });
  const id = await draft();
  assert.ok((await fix(id, { note: 'Hazla más corta.', expectedRevision: 1 })).suggestion);
  const blocked = await fix(id, { note: 'Otra más corta.', expectedRevision: 1 });
  assert.equal(blocked.suggestion, null);
  assert.equal(blocked.budget, true);
  assert.match(blocked.detail, /tope mensual/);
  assert.equal(ai.seen.length, 1, 'al llegar al tope no se llama');
  assert.equal(row(id).revision, 1);
});

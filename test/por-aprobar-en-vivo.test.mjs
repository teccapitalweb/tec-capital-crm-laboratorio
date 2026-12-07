import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, sleep, until } from './helpers/crm.mjs';

// «Por aprobar» en vivo (docs/PLAN_POR_APROBAR.md, «La bandeja se pone al día sola»): las respuestas del conocimiento
// nacen y cambian en otros módulos, que no avisan en vivo. El vigía de la bandeja compara una firma por marca y avisa
// con «por_aprobar.changed» a quien puede ver esa marca: al proponer, al corregir y al aprobar; y calla si nada cambió.
// Datos inventados.

test('la bandeja avisa en vivo cuando el asistente deja, corrige o se aprueba una respuesta', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-vivo-'));
  const code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '', APP_ORIGIN: '' },
  });
  let db = null;
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    try {
      db?.close();
    } catch {
      // ya estaba cerrada
    }
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  db = openDb(dir);
  const api = (path, options = {}) => call(origin, path, { cookie: admin, ...options });

  // una asesora de OTRA marca: los avisos de GlobalVet no le llegan
  const other = (
    await call(origin, '/api/auth/register', { body: { username: 'asesora-od', name: 'Asesora', password: PASSWORD } })
  ).cookie;
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-od'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(
    db.prepare("SELECT id FROM users WHERE username='asesora-od'").get().id,
    'odonteck',
  );

  const listen = async cookie => {
    const seen = [];
    const ws = new WebSocket(origin.replace('http', 'ws') + '/realtime', {
      headers: { Cookie: cookie, Origin: origin },
    });
    sockets.push(ws);
    ws.on('message', raw => {
      try {
        const event = JSON.parse(String(raw));
        if (event?.v === 2 && event.type === 'por_aprobar.changed') seen.push(event);
      } catch {
        // un aviso de los de siempre, sin sobre
      }
    });
    await new Promise((done, fail) => {
      ws.once('open', done);
      ws.once('error', fail);
    });
    return seen;
  };
  const mine = await listen(admin);
  const theirs = await listen(other);
  const next = async (from, what) => {
    await until(() => mine.length > from, what);
    return mine.length;
  };

  const key = (
    await api('/api/integrations/keys', {
      body: { brandId: 'globalvet', name: 'Claude en vivo', scopes: ['knowledge'] },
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
    const out = await r.json();
    if (out.error) return { rpcError: out.error.message };
    return out.result.isError ? { error: out.result.content[0].text } : JSON.parse(out.result.content[0].text);
  };

  // la primera pasada del vigía sólo toma nota: sin cambios no hay aviso
  await sleep(1200);
  assert.equal(mine.length, 0, 'nada cambió: el vigía calla');

  // ---- el asistente deja una respuesta: la bandeja abierta se entera sola
  const entry = await tool('proponer_conocimiento', {
    pregunta: '¿Las clases quedan grabadas?',
    respuesta: 'Sí, cada sesión queda grabada y la puedes ver después.',
    tema: 'recording',
  });
  assert.ok(entry.entradaId, JSON.stringify(entry));
  let n = await next(0, 'el aviso de la respuesta nueva');
  assert.equal(mine[n - 1].brandId, 'globalvet');
  assert.deepEqual(mine[n - 1].data, { brandId: 'globalvet' }, 'el aviso no lleva el texto ni datos de nadie');
  assert.equal((await api('/api/por-aprobar/count')).total >= 1, true);

  // ---- la corrige en su lugar: mismo número de pendientes, pero la tarjeta cambió
  const fixed = await tool('corregir_conocimiento_borrador', {
    entradaId: entry.entradaId,
    revision: entry.revision ?? 1,
    respuesta: 'Sí: quedan grabadas.',
  });
  assert.ok(fixed.entradaId, JSON.stringify(fixed));
  n = await next(n, 'el aviso de la corrección');

  // ---- una persona la aprueba por la ruta de siempre (desde cualquier pantalla): también se avisa
  const card = (await api('/api/por-aprobar')).items.find(i => i.kind === 'knowledge' && i.id === entry.entradaId);
  assert.ok(card, 'la respuesta está en la bandeja');
  await api(card.actions[0].call.path, { body: card.actions[0].call.body });
  assert.equal(db.prepare('SELECT status FROM knowledge_entries WHERE id=?').get(entry.entradaId).status, 'approved');
  n = await next(n, 'el aviso de la aprobación');

  // ---- y después, silencio; a la otra marca no le llegó ninguno
  await sleep(1200);
  assert.equal(mine.length, n, 'sin cambios nuevos no hay más avisos');
  assert.equal(theirs.length, 0, 'quien no ve GlobalVet no recibe sus avisos');
});

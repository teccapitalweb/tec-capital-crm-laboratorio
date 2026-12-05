import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin } from './helpers/crm.mjs';

// «Probar antes de aprobar» (docs/PLAN_POR_APROBAR.md): desde la bandeja, una pregunta de cliente y lo que el asistente
// contesta hoy frente a lo que contestaría con ese borrador aprobado. Se comprueba que es sólo una simulación (el
// borrador sigue en borrador, sin revisión nueva ni versión nueva), que dice si lo usaría o no y por qué, y que sólo la
// usa quien ve esa tarjeta: administración de la marca, nunca una llave ni alguien de otra marca. Datos inventados.

test('probar antes de aprobar: simula con el borrador aprobado y no deja nada escrito', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-probar-'));
  const code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '', APP_ORIGIN: '' },
  });
  let db = null;
  t.after(async () => {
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
  const row = id => db.prepare('SELECT * FROM knowledge_entries WHERE id=?').get(id);
  const versions = id => db.prepare('SELECT count(*) n FROM knowledge_versions WHERE entry_id=?').get(id).n;
  const probar = (id, text, options = {}) =>
    call(origin, `/api/por-aprobar/knowledge/${id}/try`, { cookie: admin, body: { text }, ...options });

  // ---- un borrador sobre algo que nada más contesta
  const QUESTION = '¿Hay estacionamiento para bicicletas en la sede?';
  const ANSWER =
    'Sí. La sede tiene un estacionamiento techado para bicicletas junto a la entrada principal; sólo trae tu candado.';
  const draft = await tool('proponer_conocimiento', {
    pregunta: QUESTION,
    respuesta: ANSWER,
    tema: 'general',
    variantes: ['puedo llegar en bicicleta'],
  });
  const id = draft.entradaId;
  assert.ok(id, JSON.stringify(draft));
  const before = row(id);
  const card = (await api('/api/por-aprobar')).items;
  assert.equal(card.find(i => i.key === 'knowledge:' + id).tryable, true, 'la respuesta en borrador se puede probar');
  assert.ok(
    card.filter(i => i.kind !== 'knowledge').every(i => i.tryable === false),
    'sólo las respuestas se prueban',
  );

  // ---- la usaría: hoy no la conoce; con el borrador aprobado, contesta con él
  const used = await probar(id, '¿hay estacionamiento para bicicletas en la sede?');
  assert.equal(used.verdict.kind, 'uses', JSON.stringify(used));
  assert.equal(used.same, false);
  assert.ok(used.after.reply.includes('estacionamiento techado para bicicletas'), used.after.reply);
  assert.ok(!used.today.reply.includes('estacionamiento techado'), 'hoy todavía no contesta con el borrador');
  assert.equal(used.question, '¿hay estacionamiento para bicicletas en la sede?');
  assert.equal(used.today.ai, false, 'sin IA configurada no hay nada que consultar');

  // ---- no la usaría: el precio sale del catálogo, con o sin el borrador
  const price = await probar(id, '¿Cuánto cuesta el curso?');
  assert.notEqual(price.verdict.kind, 'uses', JSON.stringify(price.verdict));
  assert.equal(price.same, true);
  assert.equal(price.today.reply, price.after.reply);

  // ---- es sólo una simulación: el borrador quedó tal cual
  const after = row(id);
  assert.deepEqual(
    [after.status, after.revision, after.updated_at, after.approved_at, after.approved_by],
    [before.status, before.revision, before.updated_at, before.approved_at, before.approved_by],
  );
  assert.equal(after.status, 'draft');
  assert.equal(versions(id), 1, 'probar no crea versiones');
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM knowledge_entries WHERE brand_id='globalvet' AND status='approved' AND id=?")
      .get(id).n,
    0,
  );

  // ---- lo que no pasa
  await probar(id, '   ', { expected: 400 });
  await probar(id, 'x'.repeat(501), { expected: 400 });
  await probar(randomUUID(), QUESTION, { expected: 404 });
  const withKey = await fetch(`${origin}/api/por-aprobar/knowledge/${id}/try`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, Cookie: admin, Origin: origin },
    body: JSON.stringify({ text: QUESTION }),
  });
  assert.equal(withKey.status, 403, 'una llave no usa la bandeja');
  // una asesora de la marca no ve el conocimiento por aprobar: tampoco lo prueba; y la de otra marca, menos
  const register = async username =>
    (await call(origin, '/api/auth/register', { body: { username, name: 'Asesora', password: PASSWORD } })).cookie;
  const idOf = username => db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
  const agentGv = await register('asesora-gv');
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-gv'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(idOf('asesora-gv'), 'globalvet');
  const agentOd = await register('asesora-od');
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-od'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(idOf('asesora-od'), 'odonteck');
  await probar(id, QUESTION, { cookie: agentGv, expected: 404 });
  await probar(id, QUESTION, { cookie: agentOd, expected: 404 });

  // ---- una respuesta sin terminar: se puede probar, y se dice que así no se usaría
  const pending = await tool('proponer_conocimiento', {
    pregunta: '¿Tienen cafetería en la sede?',
    respuesta: 'Por completar por el equipo: confirmar si la sede tiene cafetería y su horario.',
    tema: 'general',
  });
  const unfinished = await probar(pending.entradaId, '¿tienen cafetería en la sede?');
  assert.equal(unfinished.verdict.kind, 'incomplete', JSON.stringify(unfinished));
  assert.ok(!unfinished.after.reply.includes('Por completar'), 'un «Por completar» nunca llega al cliente');

  // ---- al aprobar otra que contesta lo mismo, se dice a cuál sustituiría
  const twin = await tool('proponer_conocimiento', {
    pregunta: '¿Dónde dejo mi bicicleta?',
    respuesta: 'Puedes dejar tu bicicleta en el patio de la sede, junto a la recepción, durante las clases.',
    tema: 'general',
    variantes: ['hay estacionamiento para bicicletas en la sede'],
  });
  await api(`/api/replies/knowledge/${twin.entradaId}/approve`, { body: { expectedRevision: 1 } });
  const replaces = await probar(id, '¿hay estacionamiento para bicicletas en la sede?');
  assert.ok(replaces.today.reply.includes('patio de la sede'), replaces.today.reply);
  assert.equal(replaces.verdict.kind, 'uses', JSON.stringify(replaces.verdict));
  assert.equal(replaces.verdict.replaces, '¿Dónde dejo mi bicicleta?', 'dice a cuál aprobada sustituiría');
  assert.ok(replaces.after.reply.includes('estacionamiento techado'), replaces.after.reply);
  assert.equal(row(twin.entradaId).status, 'approved');
  assert.equal(row(id).status, 'draft');

  // ---- ya aprobada deja de estar pendiente: no hay nada que probar
  await api(`/api/replies/knowledge/${id}/approve`, { body: { expectedRevision: 1 } });
  await probar(id, QUESTION, { expected: 404 });
});

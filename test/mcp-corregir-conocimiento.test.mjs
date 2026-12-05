import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

// `corregir_conocimiento_borrador` (docs/PLAN_POR_APROBAR.md, «Corregir el mismo borrador»): el asistente conectado
// corrige EN SU LUGAR una respuesta del conocimiento que sigue en borrador, en vez de dejar otra con la misma pregunta.
// Se comprueba que la misma entrada cambia y sigue en borrador, que la bandeja avisa «cambió después de la nota», que
// quien aprueba no aprueba una versión que no leyó, y que nunca toca una respuesta aprobada ni la de otra marca.
// Datos inventados.

test('el conector corrige el mismo borrador de conocimiento y la bandeja lo refleja', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-corregir-conocimiento-'));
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
  const keyFor = async (brandId, scopes) =>
    (
      await api('/api/integrations/keys', {
        body: { brandId, name: 'Claude ' + scopes.join('+'), scopes },
        expected: 201,
      })
    ).token;
  const key = await keyFor('globalvet', ['knowledge', 'proposals']);
  const other = await keyFor('odonteck', ['knowledge']);
  const noScope = await keyFor('globalvet', ['proposals']);
  let rid = 0;
  const tool = async (name, args = {}, token = key) => {
    const r = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }),
    });
    const out = await r.json();
    if (out.error) return { rpcError: out.error.message };
    return out.result.isError ? { error: out.result.content[0].text } : JSON.parse(out.result.content[0].text);
  };
  const row = id => db.prepare('SELECT * FROM knowledge_entries WHERE id=?').get(id);
  const LONG =
    'Sí. Las sesiones son en vivo, pero si un día no puedes conectarte las ves después en su grabación y recibes tu constancia igual.';
  const SHORT = 'Sí. Si no puedes conectarte en vivo, ves la grabación y recibes tu constancia igual.';

  // ---- el asistente deja un borrador y una persona le pide un cambio desde la bandeja
  const draft = await tool('proponer_conocimiento', {
    pregunta: '¿Me dan constancia si veo la grabación?',
    respuesta: LONG,
    tema: 'certificate',
    variantes: ['si no entro en vivo me dan constancia'],
  });
  assert.ok(draft.entradaId, JSON.stringify(draft));
  const id = draft.entradaId;
  await api('/api/por-aprobar/notes', {
    body: { kind: 'knowledge', id, note: 'Hazla más corta.', clientRef: 'nota-' + randomUUID() },
    expected: 201,
  });
  const pending = (await tool('pendientes_de_visto_bueno')).pendientes.find(p => p.id === id);
  assert.equal(pending.revision, 1, 'la lista trae la revisión para corregir');
  assert.equal(pending.nota_del_equipo.texto, 'Hazla más corta.');
  assert.equal(pending.nota_del_equipo.ya_cambio_despues, false);

  // ---- lo que no pasa
  const fix = (args, token) => tool('corregir_conocimiento_borrador', { entradaId: id, revision: 1, ...args }, token);
  assert.match((await fix({})).error, /Indica qué cambia/);
  assert.match((await fix({ respuesta: SHORT, revision: 7 })).error, /cambió/);
  assert.match((await fix({ respuesta: LONG })).error, /no hay nada que corregir/);
  assert.match((await fix({ respuesta: 'Sí, y cuesta $500 pesos la constancia.' })).error, /precios/);
  assert.match((await fix({ respuesta: 'corta' })).error, /respuesta completa/);
  assert.match((await fix({ respuesta: SHORT }, other)).error, /no disponible en esta marca/);
  assert.ok((await fix({ respuesta: SHORT }, noScope)).error, 'sin el permiso de conocimiento no corrige');
  assert.match((await fix({ respuesta: SHORT, entradaId: randomUUID() })).error, /no disponible en esta marca/);
  assert.equal(row(id).answer, LONG);
  assert.equal(row(id).revision, 1);

  // ---- corrige: la MISMA entrada cambia, sigue en borrador y conserva lo que no se mandó
  const total = () => db.prepare("SELECT count(*) n FROM knowledge_entries WHERE brand_id='globalvet'").get().n;
  const before = total();
  const fixed = await fix({ respuesta: SHORT });
  assert.deepEqual([fixed.entradaId, fixed.estado, fixed.revision], [id, 'draft', 2], JSON.stringify(fixed));
  assert.equal(total(), before, 'no se crea otra entrada');
  const saved = row(id);
  assert.equal(saved.answer, SHORT);
  assert.equal(saved.question, '¿Me dan constancia si veo la grabación?');
  assert.equal(saved.topic, 'certificate');
  assert.deepEqual(JSON.parse(saved.variants), ['si no entro en vivo me dan constancia']);
  assert.equal(db.prepare('SELECT count(*) n FROM knowledge_versions WHERE entry_id=?').get(id).n, 2);
  const activity = db
    .prepare("SELECT kind,outcome,entity_type,entity_id FROM mcp_activity WHERE tool=? AND outcome='ok'")
    .all('corregir_conocimiento_borrador');
  assert.deepEqual(
    activity.map(a => ({ ...a })),
    [{ kind: 'write', outcome: 'ok', entity_type: 'knowledge', entity_id: id }],
  );

  // ---- la bandeja y el conector dicen que cambió después de la nota
  const card = (await api('/api/por-aprobar')).items.find(i => i.key === 'knowledge:' + id);
  assert.equal(card.note.changedAfter, true);
  assert.equal(card.preview.blocks[0].text, SHORT);
  // «Antes / Ahora»: la bandeja enseña la respuesta como estaba cuando la persona escribió su nota
  assert.deepEqual(card.note.before, { blocks: [{ label: card.preview.blocks[0].label, text: LONG }], buttons: [] });
  // una nota anterior a esa copia toma el «antes» del historial de la respuesta
  const noteRow = db.prepare('SELECT id,before_preview FROM approval_notes WHERE entity_id=?').get(id);
  db.prepare('UPDATE approval_notes SET before_preview=NULL WHERE id=?').run(noteRow.id);
  const fromHistory = (await api('/api/por-aprobar')).items.find(i => i.key === 'knowledge:' + id);
  assert.deepEqual(fromHistory.note.before, { blocks: [{ label: '', text: LONG }], buttons: [] });
  db.prepare('UPDATE approval_notes SET before_preview=? WHERE id=?').run(noteRow.before_preview, noteRow.id);
  const after = (await tool('pendientes_de_visto_bueno')).pendientes.find(p => p.id === id);
  assert.equal(after.revision, 2);
  assert.equal(after.nota_del_equipo.ya_cambio_despues, true);

  // ---- quien aprueba no aprueba la versión que ya no existe; con la vigente, sí
  await api(`/api/replies/knowledge/${id}/approve`, { body: { expectedRevision: 1 }, expected: 409 });
  const approve = card.actions.find(a => a.call?.path.endsWith('/approve'));
  assert.deepEqual(approve.call.body, { expectedRevision: 2 });
  await api(approve.call.path, { body: approve.call.body });
  assert.equal(row(id).status, 'approved');

  // ---- una respuesta aprobada no se corrige por aquí: seguiría contestando otra cosa sin que nadie lo decidiera
  const late = await tool('corregir_conocimiento_borrador', { entradaId: id, revision: 3, respuesta: LONG });
  assert.match(late.error, /Sólo se corrige un borrador/);
  assert.equal(row(id).status, 'approved');
  assert.equal(row(id).answer, SHORT);
});

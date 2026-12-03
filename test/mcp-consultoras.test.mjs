import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/database.mjs';
import { migrate } from '../server/migrations/index.mjs';
import { createConsultoraTools, CONSULTORA_TOOLS } from '../server/lib/mcp-consultoras.mjs';
import { TOOLS, invalid } from '../server/mcp.mjs';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers/server.mjs';
import { call, registerAdmin, openDb } from './helpers/crm.mjs';
const graph = {
  v: 1,
  start: 's',
  variables: [],
  nodes: [
    { id: 's', type: 'start', data: {} },
    { id: 'h', type: 'handoff', data: { to: 'queue', text: 'El equipo confirmará el precio.' } },
  ],
  edges: [{ from: 's', port: 'next', to: 'h' }],
};
function lab(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-consultoras-'));
  const db = openDatabase(dir);
  migrate(db, { backup: false });
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.prepare(
    'INSERT INTO users(id,username,name,password_hash,role,test_number,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?)',
  ).run('admin', 'admin-test', 'Prueba', 'unused', 'admin', 999991, 1, 1);
  const key = { created_by: 'admin', brand_id: 'globalvet', scopes: ['consultora_drafts'] };
  const actorOf = k => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(k.created_by);
    if (!u || u.disabled || u.role !== 'admin') throw Object.assign(Error('Acceso retirado'), { status: 403 });
    return u;
  };
  const tools = createConsultoraTools({
    db,
    crm: { canBrand: () => true },
    actorOf,
    audit: (u, action, id) =>
      db.prepare('INSERT INTO audit(user_id,action,entity_id,created_at) VALUES(?,?,?,?)').run(u.id, action, id, 1),
  }).run;
  return { db, key, tools };
}
const payload = (marca = 'Bioterra') => ({
  marca,
  recorridos: [
    { nombre: 'Orientación preparada', clientRef: 'contexto-orientacion-2026', grafo: structuredClone(graph) },
  ],
});

test('MCP HTTP: doce consultoras, sesenta borradores, reintento y cero efectos comerciales', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crm-consultoras-http-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const cookie = await registerAdmin(server.origin, code);
  const key = await call(server.origin, '/api/integrations/keys', {
    cookie,
    body: { brandId: 'globalvet', name: 'Importación administrativa de prueba', scopes: ['consultora_drafts'] },
    expected: 201,
  });
  const invoke = async (name, args) => {
    const response = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    assert.equal(response.status, 200);
    const result = (await response.json()).result;
    assert.ok(result && !result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  const snapshot = () =>
    Object.fromEntries(
      ['messages', 'orders', 'chatflow_sessions', 'chatflow_versions', 'course_access_deliveries'].map(table => [
        table,
        db.prepare('SELECT count(*) n FROM ' + table).get().n,
      ]),
    );
  const before = snapshot();
  const gvBefore = db.prepare("SELECT * FROM reply_settings WHERE brand_id='globalvet'").get();
  for (const name of [
    'Bioterra',
    'DERMALISEE',
    'DulceLab',
    'Ecovera',
    'FISIOTEC',
    'Hilonova',
    'IDCADEM',
    'IMDAC',
    'IMFRA Desarrollo',
    'OdonTeck',
    'Synova',
    'ZOOORIGEN',
  ]) {
    const a = payload(name);
    a.recorridos = Array.from({ length: 5 }, (_, i) => ({
      ...a.recorridos[0],
      nombre: 'Preparación ' + i,
      clientRef: 'importacion-prueba-' + i,
    }));
    const p = await invoke('previsualizar_consultora', a);
    await invoke('importar_consultora_borradores', { ...a, huella: p.huella });
    assert.equal((await invoke('importar_consultora_borradores', { ...a, huella: p.huella })).duplicado, true);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM brands').get().n, 13);
  assert.equal(db.prepare("SELECT count(*) n FROM chatflows WHERE status='draft'").get().n, 60);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(db.prepare("SELECT * FROM reply_settings WHERE brand_id='globalvet'").get(), gvBefore);
});
test('MCP anuncia permiso propio y rechaza parámetros de activación o número', () => {
  for (const tool of CONSULTORA_TOOLS) {
    assert.ok(TOOLS.includes(tool));
    assert.ok(invalid(tool.inputSchema, { ...payload(), numero: '4444' }));
  }
});
test('importación atómica, apagada, sin demo aprobada e idempotente; alias reutiliza', t => {
  const { db, key, tools } = lab(t);
  const a = payload();
  const before = db.prepare('SELECT count(*) n FROM brands').get().n;
  const preview = tools.previsualizar_consultora(key, a);
  assert.equal(db.prepare('SELECT count(*) n FROM brands').get().n, before);
  const made = tools.importar_consultora_borradores(key, { ...a, huella: preview.huella });
  assert.equal(db.prepare('SELECT enabled FROM automation_settings WHERE brand_id=?').get(made.marcaId).enabled, 0);
  assert.equal(db.prepare('SELECT mode FROM reply_settings WHERE brand_id=?').get(made.marcaId).mode, 'off');
  assert.equal(db.prepare('SELECT count(*) n FROM knowledge_entries WHERE brand_id=?').get(made.marcaId).n, 0);
  assert.equal(db.prepare('SELECT status FROM chatflows WHERE brand_id=?').get(made.marcaId).status, 'draft');
  assert.equal(db.prepare('SELECT count(*) n FROM chatflow_versions').get().n, 0);
  assert.equal(tools.importar_consultora_borradores(key, { ...a, huella: preview.huella }).duplicado, true);
  assert.equal(db.prepare('SELECT count(*) n FROM chatflows').get().n, 1);
  const alias = tools.previsualizar_consultora(key, payload('DERMALISEE'));
  assert.equal(alias.accion, 'reutilizar');
});
test('niega llave antigua, actor suspendido, GlobalVet, pasos de cobro y referencias externas', t => {
  const { db, key, tools } = lab(t);
  assert.throws(() => tools.previsualizar_consultora({ ...key, scopes: ['automation_drafts'] }, payload()), {
    status: 403,
  });
  assert.throws(() => tools.previsualizar_consultora(key, payload('Global Vet')), { status: 400 });
  db.prepare("UPDATE brands SET name='Bioterra' WHERE id='globalvet'").run();
  assert.throws(() => tools.previsualizar_consultora(key, payload()), { status: 400 });
  db.prepare("UPDATE brands SET name='GlobalVet' WHERE id='globalvet'").run();
  const bad = payload();
  bad.recorridos[0].grafo.nodes[1].type = 'enroll';
  assert.throws(() => tools.previsualizar_consultora(key, bad), { status: 400 });
  const foreign = payload();
  foreign.recorridos[0].grafo.nodes[1].data = { to: 'user', userId: 'other-brand-advisor', text: 'Atención' };
  assert.throws(() => tools.previsualizar_consultora(key, foreign), { status: 400 });
  db.prepare("UPDATE users SET role='agent' WHERE id=?").run('admin');
  assert.throws(() => tools.previsualizar_consultora(key, payload()), { status: 403 });
  db.prepare("UPDATE users SET role='admin' WHERE id=?").run('admin');
  db.prepare('UPDATE users SET disabled=1 WHERE id=?').run('admin');
  assert.throws(() => tools.previsualizar_consultora(key, payload()), { status: 403 });
});
test('conflicto no pisa contenido ni marca activa y huella obsoleta no crea nada', t => {
  const { db, key, tools } = lab(t);
  const a = payload();
  const p = tools.previsualizar_consultora(key, a);
  assert.throws(() => tools.importar_consultora_borradores(key, { ...a, huella: 'obsoleta' }), { status: 409 });
  assert.equal(db.prepare('SELECT count(*) n FROM chatflows').get().n, 0);
  const saved = tools.importar_consultora_borradores(key, { ...a, huella: p.huella });
  const changed = payload();
  changed.recorridos[0].nombre = 'Otro nombre';
  assert.throws(() => tools.previsualizar_consultora(key, changed), { status: 409 });
  db.prepare("UPDATE chatflows SET status='active' WHERE brand_id=?").run(saved.marcaId);
  assert.throws(() => tools.previsualizar_consultora(key, a), { status: 409 });
});
test('marca ambigua y lote con segundo grafo inválido no dejan altas parciales', t => {
  const { db, key, tools } = lab(t);
  const a = payload();
  a.recorridos.push({
    ...a.recorridos[0],
    nombre: 'Segundo',
    clientRef: 'contexto-segundo-2026',
    grafo: { nodes: [], edges: [] },
  });
  assert.throws(() => tools.importar_consultora_borradores(key, { ...a, huella: 'x' }));
  assert.equal(db.prepare("SELECT count(*) n FROM brands WHERE name='Bioterra'").get().n, 0);
  db.prepare('INSERT INTO brands(id,name,created_at) VALUES(?,?,?)').run('dup', 'DERMALISEE', 1);
  assert.throws(() => tools.previsualizar_consultora(key, payload('Dermalysse')), { status: 409 });
});

test('revisión, simulación y corrección administrativas conservan el permiso de empresa y protegen GlobalVet', async t => {
  const { db, key, tools } = lab(t);
  const args = { marca: 'Bioterra', clientRef: 'contexto-auditoria-local', revision: 1, grafo: graph };
  const names = ['ver_consultora_borradores', 'probar_consultora_recorrido', 'corregir_consultora_borrador'];
  for (const name of names) {
    await assert.rejects(async () => tools[name]({ ...key, scopes: ['automation_drafts'] }, args), { status: 403 });
    await assert.rejects(async () => tools[name](key, { ...args, marca: 'GlobalVet' }), { status: 400 });
  }
  db.prepare("UPDATE users SET role='agent' WHERE id='admin'").run();
  for (const name of names) await assert.rejects(async () => tools[name](key, args), { status: 403 });
  db.prepare("UPDATE users SET role='admin',disabled=1 WHERE id='admin'").run();
  for (const name of names) await assert.rejects(async () => tools[name](key, args), { status: 403 });
});

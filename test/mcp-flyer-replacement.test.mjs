import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { openDatabase } from '../server/database.mjs';
import { NAMED, migrate } from '../server/migrations/index.mjs';
import { defineRegistry } from '../server/migrations/named.mjs';
import { createRepo } from '../server/modules/mcp-uploads/repo.mjs';

const png = tag => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('test-' + tag)]);

test('migración de reemplazo conserva fichas de subida antiguas y se aplica una vez', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-replace-migration-'));
  const db = openDatabase(dir);
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  migrate(db, {
    backup: false,
    registry: defineRegistry(NAMED.filter(m => m.name !== 'mcp-uploads/0003-replace-flyer')),
  });
  const before = db.prepare('SELECT * FROM flyers ORDER BY id').all();
  const user = randomUUID();
  db.prepare(
    "INSERT INTO users(id,username,name,role,password_hash,test_number,created_at,last_seen) VALUES(?,?,?,'admin','x',999991,1,1)",
  ).run(user, 'old-upload-user', 'Firma anterior');
  const ed = db.prepare("SELECT id FROM editions WHERE brand_id='globalvet' LIMIT 1").get();
  db.prepare(
    "INSERT INTO mcp_upload_tokens(id,brand_id,edition_id,token_hash,source_kind,source_id,created_by,created_at,expires_at) VALUES('old','globalvet',?,'old-hash','key','old-key',?,1,2)",
  ).run(ed.id, user);
  assert.deepEqual(migrate(db, { backup: false }).applied, ['mcp-uploads/0003-replace-flyer']);
  assert.deepEqual(db.prepare('SELECT * FROM flyers ORDER BY id').all(), before);
  const token = db.prepare("SELECT * FROM mcp_upload_tokens WHERE id='old'").get();
  assert.equal(token.status, 'open');
  assert.equal(token.target_flyer_id, null);
  assert.equal(token.target_revision, null);
  assert.equal(token.target_binding, null);
  assert.deepEqual(migrate(db, { backup: false }).applied, []);
});

test('MCP reemplaza la misma ficha: historial, reintentos, concurrencia, marcas, revisiones y cero envíos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-replace-flyer-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  let db;
  t.after(async () => {
    db?.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const cookie = await registerAdmin(server.origin, code);
  db = openDb(dir);
  const api = (path, options = {}) => call(server.origin, path, { cookie, ...options });
  const makeKey = async (brandId, scopes) => {
    const name = 'test-replace-' + randomUUID();
    const { token } = await api('/api/integrations/keys', { body: { brandId, scopes, name }, expected: 201 });
    return { token, id: db.prepare('SELECT id FROM api_keys WHERE name=?').get(name).id };
  };
  const gv = await makeKey('globalvet', ['config_drafts']);
  const od = await makeKey('odonteck', ['config_drafts']);
  const readOnly = await makeKey('globalvet', ['editions']);
  let n = 0;
  const tool = async (key, name, args = {}) => {
    const res = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.token },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }),
    });
    const r = await res.json();
    assert(!r.error, JSON.stringify(r));
    return r.result.isError ? { error: r.result.content[0].text } : JSON.parse(r.result.content[0].text);
  };
  const ok = async (...args) => {
    const r = await tool(...args);
    assert(!r.error, r.error);
    return r;
  };
  const upload = async (url, bytes) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: bytes });
    return { status: r.status, body: await r.json() };
  };
  const ed = db.prepare("SELECT * FROM editions WHERE brand_id='globalvet' LIMIT 1").get();
  const original = png('original');
  const f = await api('/api/catalogue/files', {
    body: {
      brandId: 'globalvet',
      file: { name: 'original.png', type: 'image/png', base64: original.toString('base64') },
    },
    expected: 201,
  });
  const made = (
    await api('/api/catalogue/flyers', {
      body: {
        editionId: ed.id,
        fileId: f.id,
        title: 'Flyer existente',
        channel: 'whatsapp',
        expiresAt: Date.now() + 86400000,
      },
      expected: 201,
    })
  ).item;
  const approved = (
    await api(`/api/catalogue/flyers/${made.id}/approve`, { body: { expectedRevision: made.revision } })
  ).item;
  const flyer = () => db.prepare('SELECT * FROM flyers WHERE id=?').get(made.id);
  const counts = () => ({
    flyers: db.prepare('SELECT count(*) n FROM flyers').get().n,
    files: db.prepare('SELECT count(*) n FROM library_files').get().n,
  });
  const commercial = () =>
    ['messages', 'orders', 'wa_numbers', 'course_carousels', 'conversations'].map(table =>
      db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(),
    );
  const before = counts();
  const baseline = commercial();
  const listed = await ok(gv, 'listar_imagenes_catalogo', { aperturaId: ed.id });
  assert(
    listed.imagenes.some(x => x.imagenId === made.id && x.revision === approved.revision && x.estado === 'approved'),
  );
  assert.equal((await ok(od, 'listar_imagenes_catalogo', { aperturaId: ed.id })).imagenes.length, 0);
  const args = () => ({ imagenId: made.id, revision: flyer().revision });
  assert.match((await tool(od, 'preparar_reemplazo_imagen', args())).error, /no existe en esta marca/);
  assert.match((await tool(readOnly, 'preparar_reemplazo_imagen', args())).error, /permiso/);
  assert.match((await tool(gv, 'preparar_reemplazo_imagen', { ...args(), revision: 999 })).error, /cambió/);
  const a = await ok(gv, 'preparar_reemplazo_imagen', args());
  const b = await ok(gv, 'preparar_reemplazo_imagen', args());
  assert.equal(a.conservaFicha, true);
  const bytes = png('corregido');
  const raced = await Promise.all([upload(a.direccion, bytes), upload(b.direccion, png('otra correccion'))]);
  assert.deepEqual(raced.map(r => r.status).sort(), [201, 409]);
  const result = raced.find(r => r.status === 201).body;
  assert.equal(result.imagenId, made.id);
  assert.equal(result.estado, 'draft');
  assert.equal(result.revision, approved.revision + 1);
  assert.equal(result.reemplazoEnMismaFicha, true);
  assert.deepEqual(counts(), { flyers: before.flyers, files: before.files + 1 });
  for (const key of ['title', 'course_id', 'edition_id', 'promotion_id', 'channel', 'expires_at', 'created_at'])
    assert.equal(flyer()[key], approved[key]);
  assert.equal(flyer().approved_by, null);
  const savedFile = db.prepare('SELECT * FROM library_files WHERE id=?').get(result.archivoId);
  const savedBytes = await readFile(join(dir, 'library', savedFile.storage_name));
  const oldFile = db.prepare('SELECT * FROM library_files WHERE id=?').get(f.id);
  assert.deepEqual(await readFile(join(dir, 'library', oldFile.storage_name)), original);
  const snapshots = db
    .prepare("SELECT snapshot FROM catalogue_events WHERE entity_kind='flyer' AND entity_id=? ORDER BY seq")
    .all(made.id)
    .map(r => JSON.parse(r.snapshot));
  assert(snapshots.some(s => s.file_id === f.id && s.status === 'approved'));
  assert.equal(snapshots.at(-1).file_id, result.archivoId);
  assert.equal((await upload(a.direccion, bytes)).status, 404);
  // A new token with the same bytes does not add a file or a revision.
  const repeat = await upload((await ok(gv, 'preparar_reemplazo_imagen', args())).direccion, savedBytes);
  assert.equal(repeat.status, 201);
  assert.equal(repeat.body.sinCambios, true);
  assert.equal(repeat.body.revision, result.revision);
  assert(
    !createRepo(db)
      .connectorDrafts('globalvet', ed.id, 'key', gv.id)
      .some(x => x.id === made.id),
    'la subida antigua no puede archivar una ficha existente corregida con reemplazo',
  );
  assert.deepEqual(counts(), { flyers: before.flyers, files: before.files + 1 });
  // A stale edition or flyer is rejected before writing, even after issuing a token.
  const stale = await ok(gv, 'preparar_reemplazo_imagen', args());
  db.prepare('UPDATE editions SET revision=revision+1 WHERE id=?').run(ed.id);
  assert.equal((await upload(stale.direccion, png('stale'))).status, 409);
  const archive = await ok(gv, 'preparar_reemplazo_imagen', args());
  db.prepare("UPDATE flyers SET status='archived' WHERE id=?").run(made.id);
  assert.equal((await upload(archive.direccion, png('archived'))).status, 409);
  assert.match((await tool(gv, 'preparar_reemplazo_imagen', args())).error, /archivado/);
  db.prepare("UPDATE flyers SET status='draft' WHERE id=?").run(made.id);
  const badType = await ok(gv, 'preparar_reemplazo_imagen', args());
  assert.equal((await upload(badType.direccion, Buffer.from('<svg/>'))).status, 415);
  const revoked = await ok(gv, 'preparar_reemplazo_imagen', args());
  await api(`/api/integrations/keys/${gv.id}/revoke`, { body: {} });
  assert.equal((await upload(revoked.direccion, png('revoked'))).status, 403);
  assert.deepEqual(counts(), { flyers: before.flyers, files: before.files + 1 });
  assert.equal((await readdir(join(dir, 'library'))).length, 2, 'no archivos huérfanos por carreras/rechazos');
  assert.deepEqual(commercial(), baseline, 'no mensajes, cobros, números ni carruseles alterados');
});

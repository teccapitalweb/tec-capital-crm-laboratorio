import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalLink, approvalLinkField } from '../server/lib/approval-link.mjs';
import { openDatabase } from '../server/database.mjs';
import { NAMED, migrate } from '../server/migrations/index.mjs';
import { defineRegistry } from '../server/migrations/named.mjs';
import { KINDS, NOTEABLE } from '../server/modules/por-aprobar/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

// «Por aprobar» (docs/PLAN_POR_APROBAR.md): la bandeja única de lo que espera el visto bueno de una persona. Se
// comprueba que junta lo que deja el asistente conectado (propuesta, plantilla de WhatsApp, difusión y conocimiento),
// que cada tarjeta trae la ruta de siempre para decidir, el alcance por marca y por permiso, las notas «Pedir cambio a
// Claude» y que el conector las lee, el contador, el aviso de la campana y que nadie entra sin sesión. Datos inventados.

test('enlace de la bandeja: sale del origen público, sin datos, o no sale', () => {
  const env = { APP_ORIGIN: 'https://crm.example.test/' };
  assert.equal(approvalLink(null, null, env), 'https://crm.example.test/crm#por-aprobar');
  assert.equal(
    approvalLink('wa_template', '3f1c2a00-0000-4000-8000-000000000001', env),
    'https://crm.example.test/crm#por-aprobar/wa_template:3f1c2a00-0000-4000-8000-000000000001',
  );
  // un tipo o id raro no viaja en el enlace
  assert.equal(approvalLink('x y', '<b>', env), 'https://crm.example.test/crm#por-aprobar');
  assert.equal(approvalLink('proposal', 'abc', {}), null);
  assert.equal(approvalLink('proposal', 'abc', { APP_ORIGIN: 'javascript:alert(1)' }), null);
  assert.deepEqual(approvalLinkField('proposal', 'abc', {}), {});
  assert.deepEqual(approvalLinkField('proposal', 'abc', env), {
    enlace_para_aprobar: 'https://crm.example.test/crm#por-aprobar/proposal:abc',
  });
  assert.ok(NOTEABLE.every(k => KINDS.some(kind => kind.id === k)));
});

test('la bandeja junta lo pendiente, decide por la ruta de siempre, guarda notas y avisa', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-'));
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
  const register = async (username, name) =>
    (await call(origin, '/api/auth/register', { body: { username, name, password: PASSWORD } })).cookie;
  const idOf = username => db.prepare('SELECT id FROM users WHERE username=?').get(username).id;
  // una asesora de OTRA marca: no ve nada de GlobalVet
  const agentOd = await register('asesora-od', 'Asesora OdonTeck');
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-od'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(idOf('asesora-od'), 'odonteck');
  // una asesora de GlobalVet: ve la marca, pero el conocimiento lo aprueba administración
  const agentGv = await register('asesora-gv', 'Asesora GlobalVet');
  db.prepare("UPDATE users SET role='agent' WHERE username='asesora-gv'").run();
  db.prepare('INSERT INTO brand_members(user_id,brand_id) VALUES(?,?)').run(idOf('asesora-gv'), 'globalvet');

  // ---- vacía al empezar (la base de demostración no trae nada del asistente pendiente de aprobar)
  const before = await api('/api/por-aprobar');
  assert.deepEqual(
    before.kinds.map(k => k.id),
    KINDS.map(k => k.id),
  );
  assert.ok(before.brands.some(b => b.id === 'globalvet'));
  const baseTotal = before.total;

  // ---- el asistente conectado deja cuatro cosas en GlobalVet
  const key = (
    await api('/api/integrations/keys', {
      body: {
        brandId: 'globalvet',
        name: 'Claude de la bandeja',
        scopes: ['knowledge', 'automation_drafts', 'config_drafts', 'proposals'],
      },
      expected: 201,
    })
  ).token;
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
  const rule = await tool('crear_regla', {
    titulo: 'Horario (bandeja)',
    definicion: {
      trigger: { type: 'keyword', mode: 'contains', words: ['horario-bandeja'] },
      actions: [{ type: 'send_text', text: 'Atendemos de 9 a 18 h.' }],
    },
    clientRef: 'pa-' + randomUUID(),
  });
  assert.ok(rule.reglaId, JSON.stringify(rule));
  const proposed = await tool('proponer_accion', { accion: 'activar_regla', id: rule.reglaId, nota: 'Lista.' });
  assert.ok(proposed.propuestaId, JSON.stringify(proposed));
  assert.equal(proposed.enlace_para_aprobar, undefined, 'sin origen público no hay enlace');
  const tpl = await tool('crear_plantilla_whatsapp', {
    nombre: 'aviso_bandeja_claude',
    categoria: 'marketing',
    encabezado: { type: 'text', text: 'Nueva fecha' },
    cuerpo: 'Hola {{nombre}}, ya abrimos {{curso}}. <b>sin negrita</b>',
    pie: 'TEC Capital',
    botones: [{ type: 'quick_reply', text: 'Quiero informes' }],
    muestras: { nombre: 'Luisa', curso: 'Aves' },
    clientRef: 'pa-' + randomUUID(),
  });
  assert.ok(tpl.plantillaId, JSON.stringify(tpl));
  const good = await tool('proponer_conocimiento', {
    pregunta: '¿Las clases quedan grabadas?',
    variantes: ['¿Puedo verlas después?'],
    respuesta: 'Sí, cada sesión queda grabada y la puedes ver después.',
    tema: 'recording',
  });
  const pending = await tool('proponer_conocimiento', {
    pregunta: '¿Dan factura?',
    respuesta: 'Por completar por el equipo: falta saber si la marca factura.',
    tema: 'general',
  });
  assert.ok(good.entradaId && pending.entradaId);

  // ---- la bandeja de administración: las cuatro, cada una con su ruta de siempre
  const tray = await api('/api/por-aprobar');
  assert.equal(tray.total, baseTotal + 4);
  const find = (kind, id) => tray.items.find(i => i.kind === kind && i.id === id);
  const prop = find('proposal', proposed.propuestaId);
  assert.ok(prop, 'la propuesta');
  assert.match(prop.title, /Horario \(bandeja\)/);
  assert.deepEqual(prop.by, { assistant: true, name: 'Claude de la bandeja' });
  assert.equal(prop.assistantNote, 'Lista.');
  assert.equal(prop.actions[0].call.path, `/api/mcp-proposals/${proposed.propuestaId}/approve`);
  assert.equal(prop.actions[1].call.path, `/api/mcp-proposals/${proposed.propuestaId}/reject`);
  // «Aprobar varias»: el servidor dice qué botón entra en un lote; rechazar nunca entra
  assert.deepEqual(prop.actions[0].batch, { order: 1, selectAll: true });
  assert.equal(prop.actions[1].batch, undefined);
  assert.ok(prop.preview.blocks.some(b => b.text.includes('Atendemos de 9 a 18 h.')));

  const card = find('wa_template', tpl.plantillaId);
  assert.ok(card, 'la plantilla');
  assert.equal(card.title, 'Plantilla «aviso_bandeja_claude»');
  assert.equal(card.by.assistant, true);
  assert.equal(card.by.name, 'Claude de la bandeja');
  assert.ok(card.warnings.some(w => /marketing/.test(w)));
  assert.deepEqual(card.preview.buttons, ['Quiero informes']);
  assert.ok(card.preview.blocks.some(b => b.text.includes('Hola Luisa, ya abrimos Aves.')));
  assert.equal(card.actions[0].call.path, `/api/whatsapp/templates/${tpl.plantillaId}/submit`);
  assert.deepEqual(card.actions[0].call.body, { expectedRevision: tpl.revision }, 'se manda la versión que se leyó');
  assert.equal(card.actions[0].label, 'Aprobar y mandar a Meta');
  assert.equal(card.actions[0].batch, undefined, 'una plantilla va a Meta una por una, nunca en un lote');
  assert.deepEqual(card.screen, { view: 'plantillas', label: 'Plantillas de WhatsApp' });

  const ok = find('knowledge', good.entradaId);
  const blocked = find('knowledge', pending.entradaId);
  assert.equal(ok.actions[0].disabled, null);
  assert.equal(ok.actions[0].call.body.expectedRevision, 1);
  assert.deepEqual(ok.actions[0].batch, { order: 1, selectAll: true });
  assert.equal(ok.actions[1].batch, undefined, 'descartar no entra en un lote');
  assert.ok(blocked.problems.length === 1 && blocked.actions[0].disabled, 'lo «por completar» no se aprueba');
  assert.equal(tray.counts.knowledge >= 2 && tray.counts.wa_template >= 1 && tray.counts.proposal >= 1, true);
  assert.equal(tray.brands.find(b => b.id === 'globalvet').total >= 4, true);

  // por marca: OdonTeck no trae lo de GlobalVet; una marca ajena o inventada no existe
  const od = await api('/api/por-aprobar?brand=odonteck');
  assert.ok(od.items.every(i => i.brandId === 'odonteck'));
  await api('/api/por-aprobar?brand=no-existe', { expected: 404 });
  // la asesora de otra marca no ve nada de GlobalVet y no puede pedirla
  const other = await call(origin, '/api/por-aprobar', { cookie: agentOd });
  assert.ok(other.items.every(i => i.brandId === 'odonteck'));
  await call(origin, '/api/por-aprobar?brand=globalvet', { cookie: agentOd, expected: 404 });
  // la asesora de GlobalVet ve la propuesta, pero no el conocimiento (lo aprueba administración)
  const gv = await call(origin, '/api/por-aprobar', { cookie: agentGv });
  const gvProp = gv.items.find(i => i.kind === 'proposal' && i.id === proposed.propuestaId);
  assert.ok(gvProp, 'la asesora ve la propuesta de su marca');
  assert.equal(gv.counts.knowledge, 0);
  // …pero no la decide, así que tampoco puede dejarle un encargo al asistente
  assert.deepEqual([gvProp.canDecide, gvProp.noteable, gvProp.actions.length], [false, false, 0]);
  await call(origin, '/api/por-aprobar/notes', {
    cookie: agentGv,
    body: { kind: 'proposal', id: proposed.propuestaId, note: 'Enciéndela ya.' },
    expected: 403,
  });
  // sin sesión, o con una llave, no se entra
  await call(origin, '/api/por-aprobar', { expected: 401 });
  const withKey = await fetch(origin + '/api/por-aprobar', {
    headers: { Authorization: 'Bearer ' + key, Cookie: admin, Origin: origin },
  });
  assert.equal(withKey.status, 403);

  // ---- el contador del menú coincide con la lista
  const count = await api('/api/por-aprobar/count');
  assert.equal(count.total, tray.total);
  assert.equal((await call(origin, '/api/por-aprobar/count', { cookie: agentOd })).total, other.total);

  // ---- «Pedir cambio a Claude»: nota sobre la plantilla, una sola abierta por cosa, sin duplicar en un reintento
  await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: '   ' },
    expected: 400,
  });
  await api('/api/por-aprobar/notes', {
    body: { kind: 'receipt', id: tpl.plantillaId, note: 'x' },
    expected: 400,
  });
  await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: randomUUID(), note: 'No existe' },
    expected: 404,
  });
  await call(origin, '/api/por-aprobar/notes', {
    cookie: agentOd,
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'No es mi marca' },
    expected: 404,
  });
  await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'Referencia rara', clientRef: 'con espacios y ñ' },
    expected: 400,
  });
  await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'x'.repeat(601) },
    expected: 400,
  });
  assert.equal(db.prepare('SELECT count(*) n FROM approval_notes').get().n, 0);
  const ref = 'nota-' + randomUUID();
  const first = await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'Quita el pie y hazla más corta.', clientRef: ref },
    expected: 201,
  });
  const again = await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'Quita el pie y hazla más corta.', clientRef: ref },
  });
  assert.equal(again.note.id, first.note.id);
  // la misma referencia para otra cosa no devuelve la nota vieja como si fuera la nueva
  await api('/api/por-aprobar/notes', {
    body: { kind: 'knowledge', id: good.entradaId, note: 'Otra cosa.', clientRef: ref },
    expected: 409,
  });
  assert.equal(db.prepare('SELECT count(*) n FROM approval_notes').get().n, 1);
  let noted = (await api('/api/por-aprobar')).items.find(i => i.key === 'wa_template:' + tpl.plantillaId);
  assert.equal(noted.note.text, 'Quita el pie y hazla más corta.');
  assert.equal(noted.note.changedAfter, false);
  assert.equal(noted.note.before, null, 'mientras no cambie, no hay «antes» que enseñar');
  assert.equal(noted.note.mine, true);
  assert.equal(noted.note.canClose, true);
  // los caracteres invisibles o de control no llegan al asistente; los saltos de línea sí
  const hidden = await api('/api/por-aprobar/notes', {
    body: {
      kind: 'knowledge',
      id: pending.entradaId,
      note: 'Línea uno' + String.fromCharCode(0x202e, 0x200b, 0x07, 13, 10) + 'línea dos',
    },
    expected: 201,
  });
  assert.equal(hidden.note.text, 'Línea uno' + String.fromCharCode(10) + 'línea dos');
  // quien no la escribió ni puede decidir sobre eso no la quita (el conocimiento sólo lo ve administración)
  await call(origin, `/api/por-aprobar/notes/${hidden.note.id}/close`, { cookie: agentGv, body: {}, expected: 404 });
  assert.equal(db.prepare('SELECT closed_at FROM approval_notes WHERE id=?').get(hidden.note.id).closed_at, null);
  await api(`/api/por-aprobar/notes/${hidden.note.id}/close`, { body: {} });

  // el conector la lee (sólo su marca, sólo lo que puede volver a escribir) y corrige el borrador
  const seen = await tool('pendientes_de_visto_bueno');
  assert.equal(seen.error, undefined, seen.error);
  assert.equal(seen.total, 4);
  assert.equal(seen.con_nota, 1);
  const seenTpl = seen.pendientes.find(p => p.id === tpl.plantillaId);
  assert.equal(seenTpl.tipo, 'wa_template');
  assert.equal(seenTpl.nota_del_equipo.texto, 'Quita el pie y hazla más corta.');
  assert.equal(seenTpl.nota_del_equipo.ya_cambio_despues, false);
  assert.ok(seen.pendientes.every(p => ['proposal', 'wa_template', 'knowledge'].includes(p.tipo)));
  assert.equal(seen.enlace, undefined);
  // una llave sin el permiso de configuración no ve la plantilla; una sin «proposals» no entra
  const slim = (
    await api('/api/integrations/keys', {
      body: { brandId: 'globalvet', name: 'Sólo propuestas', scopes: ['proposals', 'automation_drafts'] },
      expected: 201,
    })
  ).token;
  // …y de las propuestas sólo ve las suyas: la que dejó la otra conexión de la misma marca no existe para ella
  const slimSeen = await tool('pendientes_de_visto_bueno', {}, slim);
  assert.equal(slimSeen.error, undefined, slimSeen.error);
  assert.deepEqual([slimSeen.total, slimSeen.pendientes], [0, []]);
  const none = (
    await api('/api/integrations/keys', {
      body: { brandId: 'globalvet', name: 'Sólo conocimiento', scopes: ['knowledge'] },
      expected: 201,
    })
  ).token;
  assert.match((await tool('pendientes_de_visto_bueno', {}, none)).error, /permiso/);

  const edited = await tool('actualizar_plantilla_whatsapp', {
    plantillaId: tpl.plantillaId,
    revision: tpl.revision,
    cuerpo: 'Hola {{nombre}}, ya abrimos {{curso}}.',
    pie: '',
  });
  assert.equal(edited.error, undefined, edited.error);
  noted = (await api('/api/por-aprobar')).items.find(i => i.key === 'wa_template:' + tpl.plantillaId);
  assert.equal(noted.note.changedAfter, true, 'la plantilla cambió después de la nota');
  // «Antes / Ahora»: la nota guardó cómo se veía al escribirla; lo de ahora es la vista de siempre
  assert.deepEqual(
    noted.note.before.blocks.map(b => b.label),
    ['Encabezado', '', 'Pie'],
    JSON.stringify(noted.note.before),
  );
  assert.equal(noted.note.before.blocks[2].text, 'TEC Capital');
  assert.match(noted.note.before.blocks[1].text, /sin negrita/);
  assert.deepEqual(noted.note.before.buttons, ['Quiero informes']);
  assert.deepEqual(
    noted.preview.blocks.map(b => b.label),
    ['Encabezado', ''],
    'ahora ya no trae pie',
  );
  // una nota de antes de este cambio (sin copia guardada) no rompe la bandeja: sólo no enseña el «antes»
  const shot = db.prepare('SELECT before_preview FROM approval_notes WHERE id=?').get(noted.note.id).before_preview;
  db.prepare('UPDATE approval_notes SET before_preview=NULL WHERE id=?').run(noted.note.id);
  assert.equal(
    (await api('/api/por-aprobar')).items.find(i => i.key === 'wa_template:' + tpl.plantillaId).note.before,
    null,
  );
  db.prepare("UPDATE approval_notes SET before_preview='{no es json' WHERE id=?").run(noted.note.id);
  assert.equal(
    (await api('/api/por-aprobar')).items.find(i => i.key === 'wa_template:' + tpl.plantillaId).note.before,
    null,
    'una copia ilegible tampoco',
  );
  db.prepare('UPDATE approval_notes SET before_preview=? WHERE id=?').run(shot, noted.note.id);
  // quien tenía abierta la tarjeta de antes no manda a Meta un texto que no leyó
  const stale = await api(card.actions[0].call.path, { body: card.actions[0].call.body, expected: 409 });
  assert.match(stale.error, /cambió después/);
  assert.equal(db.prepare('SELECT status FROM wa_templates WHERE id=?').get(tpl.plantillaId).status, 'draft');
  // otra nota sustituye a la anterior (una abierta por cosa)
  await api('/api/por-aprobar/notes', {
    body: { kind: 'wa_template', id: tpl.plantillaId, note: 'Ahora sí. Sólo cambia el saludo.' },
    expected: 201,
  });
  assert.equal(db.prepare('SELECT count(*) n FROM approval_notes WHERE closed_at IS NULL').get().n, 1);
  noted = (await api('/api/por-aprobar')).items.find(i => i.key === 'wa_template:' + tpl.plantillaId);
  assert.equal(noted.note.changedAfter, false);
  // se cierra a mano; la de otra marca no se puede tocar
  await call(origin, `/api/por-aprobar/notes/${noted.note.id}/close`, { cookie: agentOd, body: {}, expected: 404 });
  const closed = await api(`/api/por-aprobar/notes/${noted.note.id}/close`, { body: {} });
  assert.ok(closed.note.closedAt);
  assert.equal((await api('/api/por-aprobar')).items.find(i => i.key === noted.key).note, null);

  // ---- decidir por la ruta que trae la tarjeta: aprobar el conocimiento y rechazar la propuesta
  const noteOnProposal = await api('/api/por-aprobar/notes', {
    body: { kind: 'proposal', id: proposed.propuestaId, note: 'Mejor no la enciendas todavía.' },
    expected: 201,
  });
  await api(ok.actions[0].call.path, { body: ok.actions[0].call.body });
  await api(prop.actions[1].call.path, { body: prop.actions[1].call.body });
  const after = await api('/api/por-aprobar');
  assert.equal(after.total, baseTotal + 2, 'quedan la plantilla y el conocimiento por completar');
  assert.equal(
    after.items.some(i => i.id === good.entradaId || i.id === proposed.propuestaId),
    false,
  );
  assert.equal(db.prepare('SELECT status FROM knowledge_entries WHERE id=?').get(good.entradaId).status, 'approved');
  assert.equal(
    db.prepare('SELECT status FROM automation_rules WHERE id=?').get(rule.reglaId)?.status ?? 'draft',
    'draft',
  );
  assert.equal((await api('/api/por-aprobar/count')).total, after.total);

  // ---- el reloj: avisa en la campana de lo que dejó el asistente y cierra la nota de lo ya decidido
  await until(
    () =>
      db.prepare("SELECT count(*) n FROM notifications WHERE kind='por_aprobar' AND user_id=?").get(idOf('admin')).n >=
        2 && db.prepare('SELECT closed_at FROM approval_notes WHERE id=?').get(noteOnProposal.note.id).closed_at,
    'los avisos de «Por aprobar» y el cierre de la nota',
    { logs: server.logs },
  );
  const bell = db
    .prepare("SELECT title,event_key FROM notifications WHERE kind='por_aprobar' AND user_id=? ORDER BY event_key")
    .all(idOf('admin'));
  assert.ok(bell.some(n => n.event_key === 'por-aprobar:wa_template:' + tpl.plantillaId));
  assert.ok(bell.some(n => /respuesta/.test(n.title) && n.event_key.startsWith('por-aprobar:knowledge:globalvet:')));
  assert.ok(bell.every(n => n.title.startsWith('Por aprobar · GlobalVet')));
  // a la asesora de otra marca no le llega nada
  assert.equal(
    db.prepare("SELECT count(*) n FROM notifications WHERE kind='por_aprobar' AND user_id=?").get(idOf('asesora-od')).n,
    0,
  );
  // un aviso no se repite aunque el reloj pase otra vez
  const n1 = db.prepare("SELECT count(*) n FROM notifications WHERE kind='por_aprobar'").get().n;
  await new Promise(done => setTimeout(done, 3500));
  assert.equal(db.prepare("SELECT count(*) n FROM notifications WHERE kind='por_aprobar'").get().n, n1);
});

test('migración por-aprobar/0002: la copia del «antes» es aditiva sobre la 0001', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-mig2-'));
  const db = openDatabase(dir);
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  migrate(db, {
    backup: false,
    registry: defineRegistry(NAMED.filter(m => m.name !== 'por-aprobar/0002-note-before')),
  });
  db.prepare(
    'INSERT INTO users(id,username,name,password_hash,role,test_number,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?)',
  ).run('u-pa2', 'pa2', 'Persona', 'unused', 'admin', 800003, 1, 1);
  const cols = () =>
    db
      .prepare('PRAGMA table_info(approval_notes)')
      .all()
      .map(c => c.name);
  assert.ok(!cols().includes('before_preview'));
  db.prepare(
    "INSERT INTO approval_notes(id,brand_id,kind,entity_id,entity_name,note,stamp,created_by,created_at) VALUES('n1','globalvet','knowledge','e1','Una respuesta','Hazla más corta.','1','u-pa2',1)",
  ).run();
  assert.deepEqual(migrate(db, { backup: false }).applied, ['por-aprobar/0002-note-before']);
  assertSchemaCurrent(db);
  const row = db.prepare('SELECT note,before_preview FROM approval_notes WHERE id=?').get('n1');
  assert.deepEqual({ ...row }, { note: 'Hazla más corta.', before_preview: null });
  assert.deepEqual(migrate(db, { backup: false }).applied, [], 'una sola vez');
});

test('con origen público, el conector entrega el enlace de la bandeja', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-por-aprobar-link-'));
  const code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '', APP_ORIGIN: 'https://crm.example.test' },
  });
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const post = (path, body, headers = {}) =>
    fetch(origin + path, {
      method: 'POST',
      // el conector no se usa desde un navegador: sus llamadas no llevan Origin
      headers: {
        'Content-Type': 'application/json',
        ...(path === '/mcp' ? {} : { Origin: 'https://crm.example.test' }),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const reg = await post('/api/auth/register', {
    username: 'admin',
    name: 'Administración',
    password: PASSWORD,
    inviteCode: code,
  });
  assert.equal(reg.status, 200, await reg.clone().text());
  const cookie = reg.headers.get('set-cookie').split(';')[0];
  const made = await post(
    '/api/integrations/keys',
    { brandId: 'globalvet', name: 'Claude con enlace', scopes: ['knowledge', 'proposals'] },
    { Cookie: cookie },
  );
  assert.equal(made.status, 201, await made.clone().text());
  const token = (await made.json()).token;
  const tool = async (name, args = {}) => {
    const r = await post(
      '/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      { Authorization: 'Bearer ' + token },
    );
    const raw = await r.json();
    assert.ok(raw.result, JSON.stringify(raw));
    const out = raw.result;
    assert.equal(out.isError, false, out.content[0].text);
    return JSON.parse(out.content[0].text);
  };
  const entry = await tool('proponer_conocimiento', {
    pregunta: '¿Hay estacionamiento?',
    respuesta: 'Por completar por el equipo.',
    tema: 'general',
  });
  assert.equal(entry.enlace_para_aprobar, `https://crm.example.test/crm#por-aprobar/knowledge:${entry.entradaId}`);
  const seen = await tool('pendientes_de_visto_bueno');
  assert.equal(seen.enlace, 'https://crm.example.test/crm#por-aprobar');
  assert.ok(seen.pendientes.some(p => p.id === entry.entradaId && p.pendientes.length === 1));
});

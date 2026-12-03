import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('MCP gestión: aislamiento, permisos, reintentos, versiones y ciclo administrativo sin mensajes ni cobros', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-management-'));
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
  const adminId = db.prepare("SELECT id FROM users WHERE role='admin'").get().id;
  const api = (path, options = {}) => call(server.origin, path, { cookie, ...options });
  const scopes = [
    'crm_manage',
    'crm_publish',
    'contacts',
    'contacts_write',
    'consent_write',
    'conversations',
    'proposals',
    'config_drafts',
    'automation_drafts',
  ];
  const key = async (brandId, selected = scopes) =>
    (
      await api('/api/integrations/keys', {
        body: { brandId, scopes: selected, name: 'management-' + randomUUID() },
        expected: 201,
      })
    ).token;
  let gv = await key('globalvet');
  const od = await key('odonteck'),
    old = await key('globalvet', ['config_drafts', 'proposals']);
  let counter = 0;
  const tool = async (token, name, args = {}) => {
    const r = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++counter, method: 'tools/call', params: { name, arguments: args } }),
    });
    const payload = await r.json();
    if (payload.error) return { error: JSON.stringify(payload.error) };
    return payload.result.isError
      ? { error: payload.result.content[0].text }
      : JSON.parse(payload.result.content[0].text);
  };
  const ok = async (...args) => {
    const r = await tool(...args);
    assert(!r.error, r.error);
    return r;
  };
  const prepare = (accion, datos, token = gv, referencia = randomUUID()) =>
    ok(token, 'preparar_operacion_crm', { accion, datos, referencia });
  const execute = (p, token = gv) =>
    ok(token, 'ejecutar_operacion_crm', { operacionId: p.operacionId, huella: p.huella, confirmar: true });
  const doIt = async (name, input) => execute(await prepare(name, input));
  const count = () =>
    Object.fromEntries(
      ['messages', 'orders', 'channel_outbox', 'wa_numbers'].map(table => {
        const exists = db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table);
        return [table, exists ? JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()) : null];
      }),
    );
  const before = count();
  const caps = await ok(old, 'capacidades_crm');
  assert.equal(caps.herramientas.length, 97);
  assert(caps.operaciones.length >= 29);
  assert(caps.operaciones.every(x => !x.disponible));
  assert(
    (
      await tool(old, 'preparar_operacion_crm', {
        accion: 'crear_lista',
        datos: { name: 'blocked' },
        referencia: randomUUID(),
      })
    ).error,
  );
  assert(
    (
      await tool(gv, 'preparar_operacion_crm', {
        accion: 'crear_lista',
        datos: { name: 'blocked', brandId: 'odonteck' },
        referencia: randomUUID(),
      })
    ).error,
  );
  const ref = randomUUID();
  const p = await prepare('crear_actualizar_contacto', { phone: '+525512340001', name: 'Contacto prueba' }, gv, ref);
  assert.equal(
    (await prepare('crear_actualizar_contacto', { name: 'Contacto prueba', phone: '+525512340001' }, gv, ref))
      .operacionId,
    p.operacionId,
  );
  assert(
    (
      await tool(gv, 'preparar_operacion_crm', {
        accion: 'crear_actualizar_contacto',
        datos: { phone: '+525512340009' },
        referencia: ref,
      })
    ).error,
  );
  const expired = await prepare('crear_lista', { name: 'No crear: vencida' });
  db.prepare('UPDATE mcp_commands SET expires_at=0 WHERE id=?').run(expired.operacionId);
  assert(
    (
      await tool(gv, 'ejecutar_operacion_crm', {
        operacionId: expired.operacionId,
        huella: expired.huella,
        confirmar: true,
      })
    ).error,
  );
  assert.equal(db.prepare('SELECT count(*) n FROM audiences WHERE name=?').get('No crear: vencida').n, 0);
  assert((await tool(od, 'ver_operacion_crm', { operacionId: p.operacionId })).error);
  assert(
    (await tool(gv, 'ejecutar_operacion_crm', { operacionId: p.operacionId, huella: 'wrong', confirmar: true })).error,
  );
  assert(
    (await tool(gv, 'ejecutar_operacion_crm', { operacionId: p.operacionId, huella: p.huella, confirmar: false }))
      .error,
  );
  const made = await execute(p),
    contact = made.resultado.contact.id;
  assert.equal((await execute(p)).repetida, true);
  const concurrent = await prepare('anotar_contacto', { id: contact, text: 'Nota interna idempotente' });
  const attempts = await Promise.all([
    tool(gv, 'ejecutar_operacion_crm', {
      operacionId: concurrent.operacionId,
      huella: concurrent.huella,
      confirmar: true,
    }),
    tool(gv, 'ejecutar_operacion_crm', {
      operacionId: concurrent.operacionId,
      huella: concurrent.huella,
      confirmar: true,
    }),
  ]);
  assert(attempts.some(x => x.estado === 'done'));
  assert.equal(db.prepare('SELECT count(*) n FROM internal_notes WHERE contact_id=?').get(contact).n, 1);
  const updated = db.prepare('SELECT updated_at FROM contacts WHERE id=?').get(contact).updated_at;
  const stale = await prepare('actualizar_contacto', {
    id: contact,
    name: 'No debe pisar',
    expectedUpdatedAt: updated,
  });
  db.prepare('UPDATE contacts SET updated_at=updated_at+1 WHERE id=?').run(contact);
  assert(
    (
      await tool(gv, 'ejecutar_operacion_crm', {
        operacionId: stale.operacionId,
        huella: stale.huella,
        confirmar: true,
      })
    ).error,
  );
  assert(
    (
      await tool(od, 'preparar_operacion_crm', {
        accion: 'anotar_contacto',
        datos: { id: contact, text: 'Otra marca' },
        referencia: randomUUID(),
      })
    ).error,
  );
  const field = (await doIt('crear_campo', { key: 'interes_vet', type: 'text', label: 'Interés veterinario' }))
    .resultado.definition;
  await doIt('actualizar_campo', { id: field.id, expectedRevision: field.revision, label: 'Interés principal' });
  await doIt('actualizar_contacto', {
    id: contact,
    expectedUpdatedAt: updated + 1,
    attributes: { interes_vet: 'Dermatología' },
  });
  await doIt('etiquetar_contacto', { id: contact, add: ['Prueba MCP'] });
  const audience = (await doIt('crear_lista', { name: 'Lista MCP prueba' })).resultado.audience;
  await doIt('agregar_contactos_lista', { id: audience.id, contactIds: [contact] });
  const freshAudience = db.prepare('SELECT revision FROM audiences WHERE id=?').get(audience.id);
  await doIt('actualizar_audiencia', {
    id: audience.id,
    expectedRevision: freshAudience.revision,
    description: 'Lista de prueba interna',
  });
  const catalog = db.prepare("SELECT id,course_id FROM editions WHERE brand_id='globalvet' LIMIT 1").get();
  db.prepare("UPDATE editions SET status='published', starts_at=?,available_seats=50 WHERE id=?").run(
    Date.now() + 86400000,
    catalog.id,
  );
  const opportunity = (
    await doIt('crear_oportunidad', {
      contactId: contact,
      courseId: catalog.course_id,
      editionId: catalog.id,
      dueAt: Date.now() + 3600000,
      nextAction: 'Revisar consulta',
    })
  ).resultado.id;
  const task = (
    await doIt('crear_tarea', { opportunityId: opportunity, title: 'Comparar temarios', dueAt: Date.now() + 7200000 })
  ).resultado.id;
  const taskRow = db.prepare('SELECT revision FROM tasks WHERE id=?').get(task);
  await doIt('actualizar_tarea', { id: task, expectedRevision: taskRow.revision, status: 'done' });
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(task).status, 'done');
  // Taking a chat affects its opportunity's open chats; preview and stale checks include the whole group.
  const chat = randomUUID(),
    relatedChat = randomUUID();
  for (const [id, channel] of [
    [chat, 'whatsapp'],
    [relatedChat, 'instagram'],
  ]) {
    db.prepare(
      'INSERT INTO conversations(id,customer_id,brand_id,course_id,edition_id,channel,bot_enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,?)',
    ).run(id, adminId, 'globalvet', catalog.course_id, catalog.id, channel, Date.now(), Date.now());
    db.prepare('INSERT INTO conversation_opportunities VALUES(?,?)').run(id, opportunity);
  }
  const chatRevision = () =>
    db.prepare('SELECT revision FROM service_state WHERE conversation_id=?').get(chat)?.revision ?? 1;
  const staleGroup = await prepare('tomar_conversacion', { id: chat, expectedRevision: chatRevision() });
  assert(staleGroup.entidades.some(x => x.tipo === 'conversations' && x.id === relatedChat));
  db.prepare('UPDATE conversations SET updated_at=updated_at+1 WHERE id=?').run(relatedChat);
  assert(
    (
      await tool(gv, 'ejecutar_operacion_crm', {
        operacionId: staleGroup.operacionId,
        huella: staleGroup.huella,
        confirmar: true,
      })
    ).error,
  );
  await doIt('tomar_conversacion', { id: chat, expectedRevision: chatRevision() });
  for (const id of [chat, relatedChat])
    assert.equal(db.prepare('SELECT assigned_to FROM conversations WHERE id=?').get(id).assigned_to, adminId);
  await doIt('prioridad_conversacion', { id: chat, expectedRevision: chatRevision(), priority: 'high' });
  assert.equal(db.prepare('SELECT priority FROM service_state WHERE conversation_id=?').get(chat).priority, 'high');
  await doIt('anotar_conversacion', {
    id: chat,
    expectedRevision: chatRevision(),
    text: 'Nota de atención MCP, no enviar',
  });
  assert.equal(
    db.prepare('SELECT count(*) n FROM internal_notes WHERE text=?').get('Nota de atención MCP, no enviar').n,
    1,
  );
  await doIt('devolver_conversacion', { id: chat, expectedRevision: chatRevision(), reason: 'Prueba de cola' });
  for (const id of [chat, relatedChat]) {
    const state = db.prepare('SELECT assigned_to,bot_enabled,status FROM conversations WHERE id=?').get(id);
    assert.equal(state.assigned_to, null);
    assert.equal(state.bot_enabled, 0);
    assert.equal(state.status, 'waiting');
  }
  for (const [kind, entity, table] of [
    ['campo', field, 'contact_attributes'],
    ['audiencia', audience, 'audiences'],
  ]) {
    const current = () => db.prepare(`SELECT revision FROM ${table} WHERE id=?`).get(entity.id).revision;
    await doIt('archivar_' + kind, { id: entity.id, expectedRevision: current() });
    await doIt('restaurar_' + kind, { id: entity.id, expectedRevision: current() });
  }
  // Independent automation cases use another grant; production's 60 calls/minute limit remains unchanged.
  gv = await key('globalvet');
  const flow = await ok(gv, 'crear_recorrido', { nombre: 'Flujo prueba MCP', clientRef: randomUUID() });
  await doIt('archivar_recorrido', { id: flow.recorridoId, expectedRevision: flow.revision });
  const sequence = await ok(gv, 'crear_secuencia', {
    titulo: 'Secuencia prueba MCP',
    pasos: [
      {
        timing: { base: 'enrolled', amount: 1, unit: 'days' },
        send: { kind: 'text', text: 'Prueba sin destinatarios' },
      },
    ],
    clientRef: randomUUID(),
  });
  await doIt('apagar_secuencia', { id: sequence.secuenciaId, expectedRevision: sequence.revision });
  const rule = await ok(gv, 'crear_regla', {
    titulo: 'Regla prueba MCP',
    definicion: {
      trigger: { type: 'keyword', mode: 'contains', words: ['prueba-aislada'] },
      actions: [{ type: 'send_text', text: 'Prueba sin destinatarios' }],
    },
    clientRef: randomUUID(),
  });
  await doIt('archivar_regla', { id: rule.reglaId, expectedRevision: rule.revision });
  // OAuth ids are not api_keys: exercise the real authenticated path without an API-key FK.
  const grant = randomUUID(),
    token = 'tca_' + randomBytes(32).toString('base64url');
  db.prepare(
    'INSERT INTO mcp_oauth_grants(id,client_id,client_kind,client_name,redirect_uri,user_id,brand_id,scopes,resource,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(
    grant,
    'test-client',
    'registered',
    'Prueba OAuth',
    'http://localhost/callback',
    adminId,
    'globalvet',
    JSON.stringify(scopes),
    server.origin + '/mcp',
    Date.now(),
  );
  db.prepare(
    'INSERT INTO mcp_oauth_tokens(token_hash,grant_id,kind,scopes,created_at,expires_at) VALUES(?,?,?,?,?,?)',
  ).run(
    createHash('sha256').update(token).digest('hex'),
    grant,
    'access',
    JSON.stringify(scopes),
    Date.now(),
    Date.now() + 3600000,
  );
  const oauthPrepared = await prepare(
    'crear_actualizar_contacto',
    { phone: '+525512340002', name: 'Prueba OAuth' },
    token,
  );
  assert.equal((await execute(oauthPrepared, token)).estado, 'done');
  const revoke = await prepare('crear_lista', { name: 'No debe crearse' }, token);
  db.prepare('UPDATE mcp_oauth_grants SET scopes=? WHERE id=?').run(JSON.stringify(['editions']), grant);
  assert(
    (
      await tool(token, 'ejecutar_operacion_crm', {
        operacionId: revoke.operacionId,
        huella: revoke.huella,
        confirmar: true,
      })
    ).error,
  );
  const noContacts = await key('globalvet', ['crm_manage']);
  assert((await tool(noContacts, 'consultar_gestion_crm', { entidad: 'contactos' })).error);
  assert((await tool(noContacts, 'ver_operacion_crm', { operacionId: p.operacionId })).error);
  const listing = await ok(gv, 'consultar_gestion_crm', { entidad: 'contactos', limite: 1 });
  assert.equal(listing.registros.length, 1);
  assert((await ok(gv, 'consultar_gestion_crm', { entidad: 'campos' })).registros.some(x => x.id === field.id));
  // Publication is separate: an old grant can propose but cannot execute.
  const draft = await ok(gv, 'crear_apertura_borrador', {
    cursoId: catalog.course_id,
    nombre: 'Apertura MCP prueba',
    modalidad: 'online',
    precio: 550,
    inicio: '2099-12-07 19:00',
    clientRef: randomUUID(),
  });
  const editionId = draft.aperturaId;
  assert(editionId, JSON.stringify(draft));
  const proposal = await ok(gv, 'proponer_accion', { accion: 'publicar_apertura', id: editionId });
  assert((await tool(old, 'revisar_propuesta', { propuestaId: proposal.propuestaId })).error);
  assert((await tool(od, 'revisar_propuesta', { propuestaId: proposal.propuestaId })).error);
  const review = await ok(gv, 'revisar_propuesta', { propuestaId: proposal.propuestaId });
  assert.equal(db.prepare('SELECT status FROM editions WHERE id=?').get(editionId).status, 'draft');
  assert.deepEqual(review.propuesta.problems, []);
  assert(
    (await tool(gv, 'ejecutar_propuesta', { propuestaId: proposal.propuestaId, huella: 'incorrecta', confirmar: true }))
      .error,
  );
  const applied = await ok(gv, 'ejecutar_propuesta', {
    propuestaId: proposal.propuestaId,
    huella: review.huella,
    confirmar: true,
  });
  assert.equal(applied.aplicada, true);
  assert.equal(
    (await ok(gv, 'ejecutar_propuesta', { propuestaId: proposal.propuestaId, huella: review.huella, confirmar: true }))
      .repetida,
    true,
  );
  assert.equal(db.prepare('SELECT status FROM editions WHERE id=?').get(editionId).status, 'published');
  assert.deepEqual(count(), before, 'ningún mensaje, cobro, envío ni asignación de número');
});

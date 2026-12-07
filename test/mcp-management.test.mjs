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
      ['messages', 'orders', 'scheduled_messages', 'ledger_entries', 'wa_numbers'].map(table => {
        const exists = db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table);
        return [table, exists ? JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()) : null];
      }),
    );
  const before = count();
  const caps = await ok(old, 'capacidades_crm');
  assert.equal(caps.herramientas.length, 102);
  assert.equal(caps.operaciones.length, 38);
  assert.equal(caps.consultas.length, 32);
  assert(caps.consultas.every(x => !x.disponible));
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
  await t.test('Agenda, macros, horario, pauta y consultas por marca sin envíos', async () => {
    const token = await key('globalvet', [
      ...scopes,
      'finance_read',
      'operations_write',
      'orders',
      'insights',
      'editions',
    ]);
    const reader = await key('globalvet', [
      'crm_manage',
      'contacts',
      'conversations',
      'config_drafts',
      'finance_read',
      'orders',
      'insights',
      'editions',
    ]);
    const query = (entidad, filters = {}) => ok(reader, 'consultar_gestion_crm', { entidad, ...filters });
    const plan = (name, data) => prepare(name, data, token);
    const apply = async (name, data) => (await execute(await plan(name, data), token)).resultado;
    const time = Date.now() + 3 * 86400000;
    const data = { conversationId: chat, title: 'Orientación', startsAt: time, durationMin: 45 };
    const pending = await plan('crear_cita', data);
    assert.equal((await query('agenda', { conversacionId: chat })).registros.length, 0);
    assert.equal(pending.vistaPrevia.programaMensaje, false);
    await assert.rejects(prepare('crear_cita', data, od), /disponible/);
    await assert.rejects(plan('crear_cita', { ...data, reminder: { text: 'No enviar' } }), /reconocido/);
    const appointment = (await execute(pending, token)).resultado.item;
    assert.equal(appointment.reminder, null);
    assert.equal((await execute(pending, token)).repetida, true);
    await assert.rejects(plan('crear_cita', { ...data, startsAt: time + 60000 }), /ocupado/);
    const moved = (await apply('editar_cita', { id: appointment.id, expectedRevision: 1, startsAt: time + 3600000 }))
      .item;
    assert.equal(moved.revision, 2);
    assert.equal((await query('agenda', { desde: time, hasta: time + 3600000 })).registros.length, 0);
    await assert.rejects(plan('cerrar_cita', { id: moved.id, expectedRevision: 1, state: 'cancelled' }), /registro/);
    await assert.rejects(plan('cerrar_cita', { id: moved.id, expectedRevision: 2, state: 'done' }), /empieza/);
    const reminder = randomUUID();
    db.prepare(
      'INSERT INTO scheduled_messages(id,conversation_id,brand_id,author_id,text,send_at,client_ref,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(reminder, chat, 'globalvet', adminId, 'Temporario aislado', time, randomUUID(), Date.now(), Date.now());
    db.prepare('UPDATE appointments SET reminder_id=? WHERE id=?').run(reminder, moved.id);
    await assert.rejects(
      plan('editar_cita', { id: moved.id, expectedRevision: 2, startsAt: time }),
      /recordatorio pendiente/,
    );
    assert.equal(db.prepare('SELECT state FROM scheduled_messages WHERE id=?').get(reminder).state, 'pending');
    db.prepare('UPDATE appointments SET reminder_id=NULL WHERE id=?').run(moved.id);
    db.prepare('DELETE FROM scheduled_messages WHERE id=?').run(reminder);
    assert.equal(
      (await apply('cerrar_cita', { id: moved.id, expectedRevision: 2, state: 'cancelled' })).item.state,
      'cancelled',
    );
    const macro = {
      title: 'Revisar descuento',
      actions: { taskTitle: 'Verificar precio', delayMinutes: 30, note: 'Sólo interno' },
    };
    await assert.rejects(plan('crear_macro', { ...macro, enabled: true }), /reconocido/);
    await assert.rejects(plan('crear_macro', { ...macro, actions: { templateId: 'otra-marca' } }), /Plantilla/);
    const created = await apply('crear_macro', macro);
    const simulationState = () =>
      [
        'tasks',
        'internal_notes',
        'service_state',
        'conversations',
        'opportunities',
        'messages',
        'scheduled_messages',
        'macros',
      ].map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
    const unchanged = simulationState();
    const filters = { registroId: created.id, conversacionId: chat };
    const sim = await query('simular_macro', filters);
    assert.equal(sim.ejecutada, false);
    assert.equal(sim.activa, false);
    assert.equal(sim.enviariaMensaje, false);
    assert.equal(sim.acciones.taskTitle, macro.actions.taskTitle);
    assert.equal(sim.previewToken, undefined);
    assert.deepEqual(simulationState(), unchanged);
    await assert.rejects(query('simular_macro', { ...filters, conversacionId: 'otro' }), /disponible/);
    await assert.rejects(query('horarios', { desde: time }), /Filtro/);
    await assert.rejects(query('contactos', { registroId: created.id }), /Filtro/);
    // An approved template is fixture data only. The macro remains disabled through both previews.
    const templateId = randomUUID();
    db.prepare(
      "INSERT INTO content_templates(id,brand_id,title,scenario,body,status,created_at,updated_at) VALUES(?,'globalvet','Prueba','info',?,'approved',?,?)",
    ).run(templateId, 'Hola, {{nombre}}. Revisaremos el descuento de {{curso}}.', Date.now(), Date.now());
    const previewMacro = await apply('crear_macro', { title: 'Vista previa', actions: { templateId } });
    const untouched = simulationState();
    const rendered = await query('simular_macro', { ...filters, registroId: previewMacro.id });
    assert.equal(rendered.activa, false);
    assert.equal(rendered.enviariaMensaje, true);
    assert.equal(rendered.ejecutada, false);
    assert.match(rendered.texto, /Revisaremos el descuento de .+/);
    assert(!rendered.texto.includes('{{'));
    assert.deepEqual(simulationState(), untouched);
    const diagnose = () => query('diagnostico_macro', { registroId: previewMacro.id, conversacionId: chat });
    const valid = await diagnose();
    assert.equal(valid.estadoPlantilla, 'approved');
    assert.deepEqual(valid.diferencias, []);
    assert(valid.candidatas.some(t => t.id === templateId));
    db.prepare("UPDATE content_templates SET channel='instagram' WHERE id=?").run(templateId);
    assert.deepEqual((await diagnose()).diferencias, ['canal']);
    db.prepare("UPDATE content_templates SET status='archived' WHERE id=?").run(templateId);
    assert.equal((await diagnose()).estadoPlantilla, 'archived');
    db.prepare('DELETE FROM content_templates WHERE id=?').run(templateId);
    assert.equal((await diagnose()).estadoPlantilla, 'no_disponible_en_marca');
    assert.deepEqual(simulationState(), untouched);
    const updatedMacro = await apply('editar_macro', {
      id: created.id,
      expectedRevision: 1,
      ...macro,
      actions: { note: 'Revisar con asesor' },
    });
    assert.equal(updatedMacro.enabled, false);
    assert.equal((await query('historial_macro', { registroId: created.id })).registros.length, 2);
    assert.equal((await query('macros', { registroId: created.id })).registros[0].enabled, 0);
    await assert.rejects(prepare('editar_macro', { id: created.id, expectedRevision: 2, ...macro }, od), /disponible/);
    const current = await query('horarios');
    const monday = new Date(Date.now() + 14 * 86400000);
    monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7));
    monday.setUTCHours(16, 0, 0, 0);
    const hours = {
      expectedRevision: current.revision,
      timezone: 'America/Mexico_City',
      semana: { ...current.semana, lunes: '09:00-17:00', martes: '09:00-17:00' },
      festivos: [{ date: monday.toISOString().slice(0, 10), name: 'Cierre de prueba' }],
      probarEn: monday.getTime(),
    };
    const limited = await prepare('actualizar_horario', hours, gv);
    assert.equal(limited.vistaPrevia.propuesto.consulta.abierto, false);
    await assert.rejects(execute(limited, gv), /operations_write/);
    assert.equal((await query('horarios')).revision, current.revision);
    await assert.rejects(plan('actualizar_horario', { ...hours, routingEnabled: true }), /reconocido/);
    await assert.rejects(
      plan('actualizar_horario', { ...hours, semana: { ...hours.semana, lunes: '18:00-09:00' } }),
      /intervalo/,
    );
    await assert.rejects(plan('actualizar_horario', { ...hours, festivos: [{ date: '2026-02-30' }] }), /existe/);
    const staleHours = await plan('actualizar_horario', hours);
    await apply('actualizar_horario', hours);
    await assert.rejects(execute(staleHours, token), /cambi/i);
    const closed = await query('horarios', { en: monday.getTime() });
    assert.equal(closed.consulta.abierto, false);
    assert.equal(closed.consulta.proximaAperturaSiCerrado, monday.getTime() + 23 * 3600000);
    assert.equal(closed.reparto, current.reparto);
    assert.equal(closed.objetivos, current.objetivos);
    assert.equal((await query('horarios', { en: monday.getTime() + 86400000 })).consulta.abierto, true);
    const tue = monday.getTime() + 86400000;
    const crossing = await plan('crear_cita', { ...data, startsAt: tue + 6.5 * 3600000, durationMin: 60 });
    assert.equal(crossing.vistaPrevia.enHorario, false);
    const range = { desde: monday.getTime(), hasta: tue + 8 * 3600000, duracionMin: 60 };
    const slots = await query('disponibilidad', range);
    assert.equal(slots.reservado, false);
    assert.equal(slots.opciones[0].startsAt, tue - 3600000);
    assert(slots.opciones.every(s => s.endsAt <= tue + 7 * 3600000));
    const booked = await apply('crear_cita', { ...data, startsAt: tue, durationMin: 60 });
    const afterBooking = await query('disponibilidad', range);
    assert(afterBooking.opciones.every(s => s.endsAt <= tue || s.startsAt >= tue + 3600000));
    await assert.rejects(query('disponibilidad', { ...range, hasta: tue + 10 * 86400000 }), /siete/);
    await apply('cerrar_cita', { id: booked.item.id, expectedRevision: 1, state: 'cancelled' });
    assert.deepEqual(await query('disponibilidad', range), slots);
    const restricted = await key('globalvet', ['crm_manage', 'orders', 'config_drafts']);
    const permissions = await ok(restricted, 'capacidades_crm');
    assert.equal(permissions.consultas.find(x => x.entidad === 'comisiones').disponible, false);
    assert.equal(permissions.operaciones.find(x => x.accion === 'actualizar_horario').puedePreparar, true);
    assert.equal(permissions.operaciones.find(x => x.accion === 'actualizar_horario').disponible, false);
    await assert.rejects(ok(restricted, 'consultar_gestion_crm', { entidad: 'movimientos' }), /finance_read/);
    await assert.rejects(ok(restricted, 'consultar_gestion_crm', { entidad: 'agenda' }), /contacts/);
    assert.deepEqual(
      (await ok(od, 'consultar_gestion_crm', { entidad: 'agenda', registroId: appointment.id })).registros,
      [],
    );
    const ad = {
      editionId: catalog.id,
      day: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
      spendCents: 1525,
      messages: 7,
    };
    await apply('registrar_pauta', ad);
    assert.equal((await query('pauta')).registros.find(x => x.edition_id === catalog.id).spend_cents, 1525);
    for (const entity of [
      'programados',
      'certificados',
      'comisiones',
      'decisiones_pauta',
      'inscripciones',
      'comprobantes',
      'movimientos',
      'solicitudes_canal',
      'equipo',
    ])
      assert(Array.isArray((await query(entity)).registros));
    assert((await tool(gv, 'consultar_gestion_crm', { entidad: 'movimientos' })).error);
  });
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
  await t.test('Coordinación, certificados, equipo y conciliación interna en una base temporal', async () => {
    const selected = ['crm_manage', 'contacts', 'orders', 'editions', 'finance_read', 'academic_read'];
    const reader = await key('globalvet', selected),
      writer = await key('globalvet', [...selected, 'academic_write']),
      other = await key('odonteck', [...selected, 'academic_write']);
    const read = (entidad, registroId, token = reader) => ok(token, 'consultar_gestion_crm', { entidad, registroId });
    const order = randomUUID(),
      en = randomUUID(),
      session = randomUUID(),
      now = Date.now();
    db.prepare(
      "INSERT INTO orders(id,reference,brand_id,contact_id,opportunity_id,conversation_id,course_id,edition_id,amount_cents,currency,status,source,expires_at,created_at,updated_at) VALUES(?,?,'globalvet',?,?,?,?,?,60000,'MXN','paid','agent',?,?,?)",
    ).run(order, order, contact, opportunity, chat, catalog.course_id, catalog.id, now, now, now);
    db.prepare(
      "INSERT INTO enrollments(id,order_id,brand_id,contact_id,opportunity_id,course_id,edition_id,status,created_at) VALUES(?,?,'globalvet',?,?,?,?,'enrolled',?)",
    ).run(en, order, contact, opportunity, catalog.course_id, catalog.id, now);
    db.prepare("UPDATE editions SET run_status='running' WHERE id=?").run(catalog.id);
    db.prepare(
      "INSERT INTO edition_sessions(id,edition_id,brand_id,number,title,starts_at,status,created_at,updated_at) VALUES(?,?,'globalvet',900,'Práctica',?,'done',?,?)",
    ).run(session, catalog.id, now - 86400000, now, now);
    assert((await read('permisos_equipo', adminId)).permisosEnMarca.includes('team.view'));
    await assert.rejects(read('revisar_certificado', en, other), /disponible/);
    await assert.rejects(read('conciliar_pedido', order, other), /disponible/);
    assert((await read('conciliar_pedido', order)).observaciones.length > 0);
    const movement = (kind, cents, currency = 'MXN') =>
      db
        .prepare(
          "INSERT INTO ledger_entries(id,kind,brand_id,order_id,amount_cents,currency,occurred_at,period_day,dedupe_key,created_at) VALUES(?,?,'globalvet',?,?,?,?,?,?,?)",
        )
        .run(randomUUID(), kind, order, cents, currency, now, '2026-12-03', randomUUID(), now);
    movement('sale', 60000);
    movement('refund', -5000);
    const balanced = await read('conciliar_pedido', order);
    assert.equal(balanced.netoCentavos, 55000);
    assert.deepEqual(balanced.observaciones, []);
    movement('refund', -200, 'USD');
    const mixed = await read('conciliar_pedido', order);
    assert.equal(mixed.netoCentavos, 55000);
    assert.match(mixed.observaciones[0], /moneda/);
    const snapshot = () => ({
      ...count(),
      certs: db.prepare('SELECT * FROM certificates').all(),
      credits: db.prepare('SELECT * FROM certificate_credits').all(),
    });
    const immutable = snapshot();
    const data = { sessionId: session, marks: [{ enrollmentId: en, status: 'late', note: 'Justificado' }] };
    const plan = (input, token = writer) => prepare('registrar_asistencia', input, token);
    await assert.rejects(plan(data, other), /disponible/);
    await assert.rejects(plan({ ...data, marks: [...data.marks, ...data.marks] }), /repetida/);
    await assert.rejects(plan({ ...data, marks: [{ ...data.marks[0], send: true }] }), /reconocido/);
    const limited = await plan(data, reader);
    await assert.rejects(execute(limited, reader), /academic_write/);
    const stale = await plan(data),
      pending = await plan(data);
    assert.equal((await read('revisar_certificado', en)).elegible, false);
    await execute(pending, writer);
    assert.equal((await execute(pending, writer)).repetida, true);
    await assert.rejects(execute(stale, writer), /cambi/i);
    assert.equal((await read('revisar_certificado', en)).elegible, true);
    const correction = await plan({ ...data, marks: [{ enrollmentId: en, status: 'absent' }] });
    assert.equal(correction.vistaPrevia.cambios[0].nuevo.note, 'Justificado');
    await execute(correction, writer);
    assert.equal((await read('revisar_certificado', en)).elegible, false);
    for (const entidad of ['sesiones', 'asistencias', 'inscripciones']) {
      const page = await ok(reader, 'consultar_gestion_crm', { entidad, edicionId: catalog.id });
      assert(page.registros.length && page.registros.every(x => x.edition_id === catalog.id));
    }
    const name = { enrollmentId: en, name: 'Ana López' };
    const holder = input => prepare('confirmar_nombre_certificado', input, writer);
    await assert.rejects(holder({ ...name, name: 'Ana' }), /completo/);
    const oldName = await holder({ ...name, name: 'Ana García' });
    const correct = await holder(name);
    assert.notEqual((await read('revisar_certificado', en)).nombre, name.name);
    await execute(correct, writer);
    await assert.rejects(execute(oldName, writer), /cambi/i);
    assert.equal((await read('revisar_certificado', en)).nombre, name.name);
    for (const entidad of ['certificados_edicion', 'conciliacion_edicion']) {
      const args = { entidad, edicionId: catalog.id, limite: 1 };
      const report = await ok(reader, 'consultar_gestion_crm', args);
      assert.equal(report.registros.length, 1);
      assert.equal(report.siguiente, null);
      await assert.rejects(ok(other, 'consultar_gestion_crm', args), /disponible/);
      await assert.rejects(ok(reader, 'consultar_gestion_crm', { entidad }), /edicionId/);
    }
    const withoutAcademic = await key(
      'globalvet',
      selected.filter(s => s !== 'academic_read'),
    );
    await assert.rejects(read('revisar_certificado', en, withoutAcademic), /academic_read/);
    assert.deepEqual(snapshot(), immutable);
  });
});

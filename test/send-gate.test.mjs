// Puerta única de envíos (docs/PLAN_PUERTA_DE_ENVIOS.md): las reglas puras y, de punta a punta contra el Meta de
// mentira, que toda plantilla pasa por ellas en el punto único de salida: la baja que la persona fija en su propio
// WhatsApp, el tope por persona y la calidad del número. Nada sale a internet y los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, until, whatsappLab } from './helpers/crm.mjs';
import { APP_ID, NUMBER, WABA_ID, metaHook, metaNotice, metaText } from './helpers/fake-meta.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, transaction } from '../server/database.mjs';
import { migrate } from '../server/migrations/index.mjs';
import { fail } from '../server/app/http.mjs';
import gateModule from '../server/modules/send-gate/module.mjs';
import {
  DEFAULT_CAPS,
  capsFrom,
  decide,
  describeRules,
  gateEnabled,
  isHealthStop,
} from '../server/lib/send-policy.mjs';

test('reglas de la puerta: baja, salud y tope por persona, en ese orden', () => {
  const ok = { ok: true };
  assert.deepEqual(decide({ category: 'marketing' }), ok);
  assert.deepEqual(decide({ category: 'utility', optedOut: true }), ok, 'la baja es de las promociones');
  assert.equal(decide({ category: 'marketing', optedOut: true }).code, 'opted_out');
  // lo que no se sabe qué es se trata como promoción
  assert.equal(decide({ category: undefined, optedOut: true }).code, 'opted_out');
  // salud: cualquier problema detiene las promociones; los avisos de utilidad nunca se frenan por la salud (un dato
  // viejo de la cuenta no debe dejar a nadie sin su aviso, y si es cierto Meta lo rechaza igual)
  for (const reason of [
    'number_banned',
    'number_restricted',
    'account_banned',
    'account_restricted',
    'account_review',
    'payment_missing',
    'quality_low',
  ]) {
    assert.equal(decide({ category: 'marketing', health: { ok: false, reason } }).code, reason);
    assert.deepEqual(decide({ category: 'utility', health: { ok: false, reason } }), ok);
    assert.equal(isHealthStop(reason), true);
  }
  assert.equal(isHealthStop('opted_out'), false);
  assert.equal(isHealthStop('person_marketing_day'), false);
  // un dato atrasado, un número sin registrar o el límite del día (cuenta aproximada) no frenan: Meta decide
  for (const reason of [
    'unknown_number',
    'number_disabled',
    'number_pending',
    'number_offline',
    'invalid_category',
    'limit_reached',
  ])
    assert.deepEqual(decide({ category: 'marketing', health: { ok: false, reason } }), ok);
  // tope por persona
  assert.deepEqual(
    decide({ category: 'marketing', counts: { marketingDay: 1, marketingWeek: 5, templatesDay: 7 } }),
    ok,
  );
  assert.equal(decide({ category: 'marketing', counts: { marketingDay: 2 } }).code, 'person_marketing_day');
  assert.equal(decide({ category: 'marketing', counts: { marketingWeek: 6 } }).code, 'person_marketing_week');
  assert.equal(decide({ category: 'utility', counts: { templatesDay: 8 } }).code, 'person_templates_day');
  assert.deepEqual(decide({ category: 'utility', counts: { marketingDay: 9, marketingWeek: 9 } }), ok);
  // el equipo no cuenta para el tope, pero sí respeta la baja y la salud
  assert.deepEqual(decide({ category: 'marketing', counts: { marketingDay: 9 }, exempt: true }), ok);
  assert.equal(decide({ category: 'marketing', optedOut: true, exempt: true }).code, 'opted_out');
  assert.equal(
    decide({ category: 'marketing', health: { ok: false, reason: 'account_banned' }, exempt: true }).code,
    'account_banned',
  );
  // el orden: la baja antes que la salud, la salud antes que el tope
  assert.equal(
    decide({
      category: 'marketing',
      optedOut: true,
      health: { ok: false, reason: 'quality_low' },
      counts: { marketingDay: 9 },
    }).code,
    'opted_out',
  );
  assert.equal(
    decide({ category: 'marketing', health: { ok: false, reason: 'quality_low' }, counts: { marketingDay: 9 } }).code,
    'quality_low',
  );
  // 0 = sin tope
  assert.deepEqual(
    decide({
      category: 'marketing',
      counts: { marketingDay: 99, marketingWeek: 99, templatesDay: 99 },
      caps: { marketingPerDay: 0, marketingPerWeek: 0, templatesPerDay: 0 },
    }),
    ok,
  );
  for (const v of Object.values([decide({ category: 'marketing', optedOut: true })]))
    assert.match(v.message, /^No salió: /);
});

test('topes y apagado desde el entorno: un valor raro no cambia el de fábrica', () => {
  assert.deepEqual(capsFrom({}), DEFAULT_CAPS);
  assert.deepEqual(
    capsFrom({
      SEND_GATE_MARKETING_PER_DAY: '1',
      SEND_GATE_MARKETING_PER_WEEK: '0',
      SEND_GATE_TEMPLATES_PER_DAY: '20',
    }),
    { marketingPerDay: 1, marketingPerWeek: 0, templatesPerDay: 20 },
  );
  assert.deepEqual(
    capsFrom({
      SEND_GATE_MARKETING_PER_DAY: '-3',
      SEND_GATE_MARKETING_PER_WEEK: 'x',
      SEND_GATE_TEMPLATES_PER_DAY: '1.5',
    }),
    DEFAULT_CAPS,
  );
  assert.equal(gateEnabled({}), true);
  assert.equal(gateEnabled({ SEND_GATE: '1' }), true);
  for (const off of ['0', 'off', 'OFF', 'false', 'no']) assert.equal(gateEnabled({ SEND_GATE: off }), false);
  assert.match(describeRules(DEFAULT_CAPS, true).join(' '), /hasta 2 promociones en 24 horas/);
  assert.equal(describeRules(DEFAULT_CAPS, false).length, 1);
  assert.doesNotMatch(
    describeRules({ marketingPerDay: 0, marketingPerWeek: 0, templatesPerDay: 0 }, true).join(' '),
    /hasta \d/,
  );
});

// El módulo sobre una base temporal, sin servidor: lo que la puerta decide ante un reintento y ante su propio fallo.
test('un reintento del mismo envío cuenta una sola vez, y un fallo de la puerta no frena', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-puerta-'));
  const db = openDatabase(dir);
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  migrate(db, { backup: false });
  let rule = null;
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => (console.error = original));
  const host = {
    db,
    transaction,
    fail,
    json() {},
    requireStaff() {},
    access: { require() {} },
    module() {
      throw new Error('sin módulo de salud en esta prueba');
    },
    services: {
      contacts: { recordPreference: () => 0 },
      connectors: {
        peerHash: value => 'h:' + value,
        addSendGate: fn => (rule = fn),
        on() {},
      },
    },
  };
  gateModule.create(host);
  const promo = (to, sendKey) => ({
    from: '1001',
    to,
    template: { name: 'promo_sin_registro', language: 'es_MX' },
    sendKey,
  });
  const rows = () =>
    db
      .prepare('SELECT outcome,send_key FROM send_gate_log ORDER BY seq')
      .all()
      .map(r => ({ ...r }));

  // el mismo mensaje, tres intentos (el primero quedó en duda, el segundo lo rechazó Meta, el tercero salió)
  rule(promo('5215500000001', 'm:uno'))({ ok: false, error: { network: true } });
  rule(promo('5215500000001', 'm:uno'))({ ok: false, error: { metaCode: 131026, status: 400 } });
  assert.deepEqual(rows(), [{ outcome: 'rejected', send_key: 'm:uno' }], 'una sola fila, ahora rechazada');
  // el tercer intento llega días después: cuenta desde ese momento, no desde el primero
  db.prepare('UPDATE send_gate_log SET at=at-?').run(3 * 24 * 3600_000);
  rule(promo('5215500000001', 'm:uno'))({ ok: true, result: { state: 'sent' } });
  assert.deepEqual(rows(), [{ outcome: 'passed', send_key: 'm:uno' }], 'el reintento reutiliza la fila');
  // una segunda promoción distinta todavía cabe (tope de fábrica: 2 en 24 horas) y la tercera no
  rule(promo('5215500000001', 'm:dos'))({ ok: true, result: { state: 'sent' } });
  assert.throws(
    () => rule(promo('5215500000001', 'm:tres')),
    e => e.status === 409 && e.sendGate === 'person_marketing_day' && e.code === 'send_gate_person_marketing_day',
  );
  // …pero reintentar una de las que ya salieron no choca con el tope que ella misma llenó
  rule(promo('5215500000001', 'm:dos'))({ ok: true, result: { state: 'sent' } });
  // sin llave (el resumen diario) cada envío cuenta por separado
  rule(promo('5215500000002', null))({ ok: true });
  rule(promo('5215500000002', null))({ ok: true });
  assert.throws(
    () => rule(promo('5215500000002', null)),
    e => e.sendGate === 'person_marketing_day',
  );
  // lo que no es plantilla no es asunto de la puerta
  assert.equal(rule({ from: '1001', to: '5215500000001', template: null, sendKey: 'm:texto' }), undefined);

  // si la propia puerta falla, el envío sigue (como antes de que existiera) y queda dicho en el registro
  db.exec('ALTER TABLE send_gate_log RENAME TO send_gate_log_rota');
  assert.equal(rule(promo('5215500000003', 'm:cuatro')), undefined);
  assert.ok(errors.some(line => /Puerta de envíos: .* falló y el envío siguió sin revisar/.test(line)));
});

test('la puerta de punta a punta: baja desde WhatsApp, tope por persona y calidad del número', async t => {
  const lab = await whatsappLab(t, { META_WABA_ID: WABA_ID, META_APP_ID: APP_ID });
  const { meta, db } = lab;
  const origin = () => lab.origin();
  const api = (path, options = {}) => call(origin(), path, { cookie: lab.admin, ...options });
  assertSchemaCurrent(db);
  const PHONE = '5215512340077';

  // dos plantillas aprobadas: una promoción y un aviso de utilidad
  const notice = (field, value) =>
    metaHook(origin(), value, {
      field,
      entryId: WABA_ID,
      time: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1e6),
    });
  const approved = async (name, category, body) => {
    const draft = (
      await api('/api/whatsapp/templates', {
        body: { brandId: 'globalvet', name, language: 'es_MX', category, body, clientRef: randomUUID() },
        expected: 201,
      })
    ).template;
    const pending = (await api('/api/whatsapp/templates/' + draft.id + '/submit', { body: {} })).template;
    await notice('message_template_status_update', {
      event: 'APPROVED',
      message_template_id: Number(pending.metaId),
      message_template_name: name,
      message_template_language: 'es_MX',
      reason: 'NONE',
    });
    await until(
      () => db.prepare('SELECT status FROM wa_templates WHERE id=?').get(draft.id).status === 'approved',
      'la plantilla ' + name + ' queda aprobada',
    );
    return draft.id;
  };
  const promo = await approved(
    'promo_aves',
    'marketing',
    'Ya abrimos inscripciones al curso de aves. Responde para apartar tu lugar.',
  );
  const aviso = await approved(
    'aviso_clase',
    'utility',
    'Tu clase empieza pronto. Responde a este mensaje si tienes dudas.',
  );

  // una persona escribe y acepta recibir promociones
  await metaText(origin(), PHONE, 'wamid.gate-in-1', 'Hola, quiero informes', { name: 'Persona de prueba' });
  const conv = await until(
    () => db.prepare('SELECT * FROM conversations WHERE wa_peer=?').get(PHONE),
    'la conversación nace',
  );
  const contactId = db
    .prepare(
      'SELECT o.contact_id id FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=?',
    )
    .get(conv.id).id;
  const consent = () => db.prepare('SELECT status,source FROM contact_consent WHERE contact_id=?').get(contactId);
  await api('/api/crm/contacts/' + contactId + '/consent', { method: 'PUT', body: { status: 'opted_in', note: '' } });
  assert.equal(consent().status, 'opted_in');

  const templatesSent = () => meta.sent.filter(m => m.type === 'template').length;
  const send = (templateId, expected = 201) =>
    api('/api/conversations/' + conv.id + '/wa-templates', {
      body: { templateId, clientRef: randomUUID() },
      expected,
    });
  const message = id => db.prepare('SELECT delivery_state,failed_reason,provider_ref FROM messages WHERE id=?').get(id);
  const log = () => db.prepare('SELECT category,template,outcome,exempt FROM send_gate_log ORDER BY seq').all();

  // 1) la baja llega mientras la promoción espera su turno: la puerta la frena en el punto único de salida
  meta.hold('send');
  const first = await send(aviso);
  await until(() => meta.waiting('send') === 1, 'el aviso está en vuelo hacia Meta');
  const held = await send(promo); // pasó la revisión previa: la persona todavía aceptaba promociones
  await metaNotice(origin(), 'user_preferences', {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550100000', phone_number_id: NUMBER },
    user_preferences: [
      { wa_id: PHONE, category: 'marketing_messages', value: 'stop', timestamp: Math.floor(Date.now() / 1000) },
    ],
  });
  await until(() => consent().status === 'opted_out', 'la baja hecha en WhatsApp queda en el contacto');
  assert.equal(consent().source, 'whatsapp_preference');
  assert.equal(db.prepare("SELECT count(*) n FROM wa_preferences WHERE value='stop'").get().n, 1);
  assert.equal(
    db.prepare('SELECT count(*) n FROM wa_preferences WHERE peer LIKE ?').get('%' + PHONE.slice(-8) + '%').n,
    0,
    'la persona va como huella, nunca su teléfono',
  );
  meta.release('send');
  await until(() => message(first.id).provider_ref, 'el aviso sale');
  await until(() => message(held.id).delivery_state === 'failed', 'la promoción queda sin entregar');
  assert.match(message(held.id).failed_reason, /pidió dejar de recibir promociones/);
  assert.equal(templatesSent(), 1, 'a Meta sólo llegó el aviso');
  assert.deepEqual(
    log().map(r => [r.template, r.category, r.outcome]),
    [
      ['aviso_clase', 'utility', 'passed'],
      ['promo_aves', 'marketing', 'opted_out'],
    ],
  );
  // con la baja puesta, la lista del chat lo avisa y el envío se rechaza antes de guardar nada
  assert.equal((await send(promo, 409)).code, 'opted_out');
  assert.equal((await send(aviso)).duplicate, false, 'un aviso de utilidad sigue saliendo');
  await until(() => templatesSent() === 2, 'el segundo aviso sale');

  // 2) la persona reanuda las promociones en su WhatsApp: vuelve a como estaba (aceptaba)
  await metaNotice(origin(), 'user_preferences', {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550100000', phone_number_id: NUMBER },
    user_preferences: [
      { wa_id: PHONE, category: 'marketing_messages', value: 'resume', timestamp: Math.floor(Date.now() / 1000) + 5 },
    ],
  });
  await until(() => consent().status === 'opted_in', 'al reanudar vuelve a aceptar');
  assert.equal(db.prepare("SELECT count(*) n FROM wa_preferences WHERE value='stop'").get().n, 0);

  // 3) tope por persona: dos promociones en 24 horas; la tercera no sale. Los avisos no gastan ese tope.
  for (const n of [3, 4]) {
    await send(promo);
    await until(() => templatesSent() === n, 'sale la promoción ' + (n - 2));
  }
  const capped = await send(promo, 409);
  assert.equal(capped.code, 'send_gate_person_marketing_day');
  assert.match(capped.error, /^No se puede enviar: /);
  const list = (await api('/api/conversations/' + conv.id + '/wa-templates')).templates;
  assert.match(list.find(x => x.name === 'promo_aves').blocked, /tope por persona/);
  assert.equal(list.find(x => x.name === 'aviso_clase').blocked, null);
  await send(aviso);
  await until(() => templatesSent() === 5, 'el aviso sale aunque el tope de promociones esté lleno');

  // 4) un rechazo claro de Meta no cuenta para el tope
  meta.refuse.set('*', { code: 131026, message: 'Message undeliverable', status: 400 });
  const refused = await send(aviso);
  await until(() => message(refused.id).delivery_state === 'failed', 'Meta rechaza el aviso');
  meta.refuse.delete('*');
  await until(() => log().at(-1).outcome === 'rejected', 'el rechazo de Meta queda anotado y no cuenta');

  // 5) calidad del número en rojo: las promociones quedan en pausa para todos; los avisos siguen
  const other = '5215512340078';
  await metaText(origin(), other, 'wamid.gate-in-2', 'Buenas tardes', { name: 'Otra persona' });
  const conv2 = await until(
    () => db.prepare('SELECT * FROM conversations WHERE wa_peer=?').get(other),
    'otra conversación',
  );
  const contact2 = db
    .prepare(
      'SELECT o.contact_id id FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=?',
    )
    .get(conv2.id).id;
  await api('/api/crm/contacts/' + contact2 + '/consent', { method: 'PUT', body: { status: 'opted_in', note: '' } });
  const list2 = async () => (await api('/api/conversations/' + conv2.id + '/wa-templates')).templates;
  assert.equal((await list2()).find(x => x.name === 'promo_aves').blocked, null);
  // (la salud ya leída se cambia en la base: «Consultar ahora» no vuelve a preguntarle a Meta antes de 10 segundos)
  await api('/api/whatsapp/health/refresh', { body: { accountRef: 'wa:' + NUMBER } });
  await until(
    () => db.prepare('SELECT checked_at FROM channel_health WHERE account_ref=?').get('wa:' + NUMBER)?.checked_at,
    'la salud del número ya se leyó',
  );
  db.prepare("UPDATE channel_health SET quality='red' WHERE account_ref=?").run('wa:' + NUMBER);
  const red = await list2();
  assert.match(red.find(x => x.name === 'promo_aves').blocked, /calidad del número está en rojo/);
  assert.equal(red.find(x => x.name === 'aviso_clase').blocked, null);
  assert.equal(
    (
      await api('/api/conversations/' + conv2.id + '/wa-templates', {
        body: { templateId: promo, clientRef: randomUUID() },
        expected: 409,
      })
    ).code,
    'send_gate_quality_low',
  );

  // 6) quien detuvo las promociones en WhatsApp y además lo pide por mensaje: «reanudar» ya no levanta esa baja
  const consent2 = () => db.prepare('SELECT status,source FROM contact_consent WHERE contact_id=?').get(contact2);
  const preference = (value, at) =>
    metaNotice(origin(), 'user_preferences', {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550100000', phone_number_id: NUMBER },
      user_preferences: [{ wa_id: other, category: 'marketing_messages', value, timestamp: at }],
    });
  const base = Math.floor(Date.now() / 1000);
  await preference('stop', base + 10);
  await until(() => consent2().source === 'whatsapp_preference', 'la baja de WhatsApp queda en el segundo contacto');
  await metaText(origin(), other, 'wamid.gate-in-3', 'Baja', { name: 'Otra persona' });
  await until(() => consent2().source === 'customer_message', 'el pedido expreso deja asentada la baja');
  await preference('resume', base + 20);
  await until(
    () => db.prepare("SELECT count(*) n FROM wa_preferences WHERE value='resume'").get().n >= 2,
    'el aviso de reanudar se anotó',
  );
  assert.deepEqual({ ...consent2() }, { status: 'opted_out', source: 'customer_message' });

  // 7) lo que se ve: sólo cifras, con permiso de conectar WhatsApp en la marca
  const gate = (await api('/api/send-gate?brand=globalvet')).gate;
  assert.equal(gate.enabled, true);
  assert.deepEqual(gate.caps, DEFAULT_CAPS);
  assert.equal(gate.day.passed, 5);
  assert.deepEqual(
    gate.day.blocked.map(b => [b.code, b.category, b.count]),
    [['opted_out', 'marketing', 1]],
  );
  assert.equal(gate.recent.length, 1);
  assert.equal(JSON.stringify(gate).includes(PHONE), false);
  assert.equal(JSON.stringify(gate).includes('peer'), false);
  await api('/api/send-gate', { expected: 400 });
  await call(origin(), '/api/send-gate?brand=globalvet', { expected: 401 });
});

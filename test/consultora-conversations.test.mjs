import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, registerAdmin, openDb } from './helpers/crm.mjs';
import { matchOfferedText } from '../server/modules/chatflows/choice-text.mjs';

test('opciones ofrecidas: errores pequeños y lenguaje libre; ambigüedad y negación no eligen', () => {
  const opts = ['Enlace de clase', 'Grabación', 'Acceso al curso'].map(label => ({ label }));
  for (const text of ['la grbacion porfa', '¿dónde veo la grabación?', 'grabacion'])
    assert.equal(matchOfferedText(opts, text)?.label, 'Grabación');
  for (const text of [
    'no me llegó el enlace',
    'quiero grabación y acceso',
    'no quiero grabación',
    'sin grabacion',
    'curso',
  ])
    assert.equal(matchOfferedText(opts, text), null, text);
  const courses = ['Citología avanzada', 'Dermatología avanzada'].map(label => ({ label }));
  assert.equal(matchOfferedText(courses, 'citlogia')?.label, 'Citología avanzada');
  assert.equal(matchOfferedText(courses, 'avanzada'), null);
  assert.equal(matchOfferedText([{ label: 'Mastología' }, { label: 'Histología' }], 'mistologia'), null);
});

const node = (id, type, data = {}) => ({ id, type, data });
const graph = {
  v: 1,
  start: 's',
  variables: [],
  nodes: [
    node('s', 'start'),
    node('c', 'choose_course', { skipIfKnown: true, useMessage: true, attempts: 2 }),
    node('syllabus', 'syllabus', { body: 'full', flyer: false }),
    node('menu', 'buttons', {
      text: '¿Qué necesitas de {{curso}}?',
      onUnexpected: 'repeat',
      options: [
        { id: 'price', label: 'Precio y promoción', do: { type: 'goto' } },
        { id: 'recording', label: 'Grabación', do: { type: 'goto' } },
        { id: 'access', label: 'Acceso al curso', do: { type: 'goto' } },
      ],
    }),
    node('price', 'handoff', {
      to: 'queue',
      text: 'Un asesor confirmará el nuevo precio de {{curso}}. No se hereda el descuento anterior.',
    }),
    node('recording', 'handoff', { to: 'queue', text: 'El equipo revisará la grabación de {{curso}}.' }),
    node('help', 'handoff', { to: 'queue', text: 'Un asesor aclarará tu solicitud de {{curso|tu curso}}.' }),
  ],
  edges: [
    ['s', 'next', 'c'],
    ['c', 'next', 'syllabus'],
    ['c', 'none', 'help'],
    ['syllabus', 'next', 'menu'],
    ['syllabus', 'unavailable', 'help'],
    ['menu', 'opt:price', 'price'],
    ['menu', 'opt:recording', 'recording'],
    ['menu', 'opt:access', 'help'],
    ['menu', 'default', 'help'],
  ].map(([from, port, to]) => ({ from, port, to })),
};

test('MCP administrativo: conversación con cambio de curso, aislamiento, corrección con revisión y cero efectos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-consultora-talk-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const cookie = await registerAdmin(server.origin, code);
  const key = await call(server.origin, '/api/integrations/keys', {
    cookie,
    expected: 201,
    body: { brandId: 'globalvet', name: 'Prueba aislada', scopes: ['consultora_drafts'] },
  });
  async function mcp(name, args, error) {
    const response = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    assert.equal(response.status, 200);
    const r = (await response.json()).result;
    if (error) {
      assert.ok(r.isError, JSON.stringify(r));
      assert.match(r.content[0].text, error);
      return;
    }
    assert.ok(!r.isError, JSON.stringify(r));
    return JSON.parse(r.content[0].text);
  }
  const a = {
    marca: 'Bioterra',
    recorridos: [{ nombre: 'Atención en borrador', clientRef: 'contexto-auditoria-local', grafo: graph }],
  };
  const p = await mcp('previsualizar_consultora', a);
  const made = await mcp('importar_consultora_borradores', { ...a, huella: p.huella });
  const brand = made.marcaId;
  const now = Date.now();
  // Non-legacy edition IDs reproduce the real simulator failure: it used to look only for edition-<course>.
  for (const [id, title, syllabus] of [
    ['local-a', 'Citología', 'TEMARIO_PROPIO_CITO'],
    ['local-b', 'Dermatología', 'TEMARIO_PROPIO_DERMA'],
  ]) {
    db.prepare(
      'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,10000,?,?,?,?)',
    ).run(id, brand, title, 'prueba', syllabus, 'Prueba', now);
    db.prepare(
      "INSERT INTO editions(id,brand_id,course_id,name,starts_at,ends_at,timezone,modality,price_cents,currency,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'America/Mexico_City','online',10000,'MXN','published',?,?)",
    ).run(randomUUID(), brand, id, 'Edición de prueba', now + 30 * 86400000, now + 35 * 86400000, now, now);
  }
  const snap = () =>
    Object.fromEntries(
      [
        'messages',
        'orders',
        'enrollments',
        'chatflow_sessions',
        'chatflow_versions',
        'course_access_deliveries',
        'wa_numbers',
      ].map(table => [table, db.prepare('SELECT count(*) n FROM ' + table).get().n]),
    );
  const before = snap();
  const target = { marca: 'Bioterra', clientRef: 'contexto-auditoria-local' };
  const run = respuestas => mcp('probar_consultora_recorrido', { ...target, respuestas });
  const result = await run(['citlogia', 'mejor Dermatología', 'Precio y promoción', 'ya pagué']);
  assert.match(result.conversacion.find(m => m.paso === 'syllabus').texto, /TEMARIO_PROPIO_CITO/);
  assert.match(result.conversacion.at(-1).texto, /nuevo precio de Dermatología/);
  assert.deepEqual(
    result.respuestasSinUsar,
    ['ya pagué'],
    'No presentar turnos posteriores al asesor como si el bot los hubiera procesado',
  );
  assert.match((await run(['Citología', 'la grbacion porfa'])).conversacion.at(-1).texto, /grabación de Citología/);
  const ambiguous = await run(['Citología', 'no me llegó el enlace']);
  assert.ok(ambiguous.esperando);
  const repeated = await run(['Citología', 'no me llegó el enlace', 'no me llegó el enlace']);
  assert.match(repeated.conversacion.at(-1).texto, /Un asesor aclarará/);
  const foreign = db.prepare("SELECT id FROM courses WHERE brand_id='globalvet' LIMIT 1").get();
  await mcp('probar_consultora_recorrido', { ...target, cursoId: foreign.id }, /curso|marca/i);
  await mcp('probar_consultora_recorrido', { ...target, marca: 'OdonTeck' }, /encontró/i);
  await mcp('ver_consultora_borradores', { marca: 'GlobalVet' }, /excluida|admitida|importación/i);
  const old = (await mcp('ver_consultora_borradores', { marca: 'Bioterra' })).recorridos[0];
  const changed = structuredClone(old.grafo);
  changed.nodes.find(n => n.id === 'help').data.text = 'El equipo de Bioterra aclarará qué acceso necesitas.';
  await mcp('corregir_consultora_borrador', { ...target, revision: old.revision + 1, grafo: changed }, /revisión/i);
  const fixed = await mcp('corregir_consultora_borrador', { ...target, revision: old.revision, grafo: changed });
  assert.equal(fixed.revision, old.revision + 1);
  assert.equal(fixed.estado, 'draft');
  assert.equal(
    (await mcp('corregir_consultora_borrador', { ...target, revision: old.revision, grafo: changed })).duplicado,
    true,
  );
  const bad = structuredClone(changed);
  bad.nodes.find(n => n.id === 'help').type = 'enroll';
  await mcp(
    'corregir_consultora_borrador',
    { ...target, revision: fixed.revision, grafo: bad },
    /cobros|validación|referencias/i,
  );
  db.prepare("UPDATE chatflows SET status='active' WHERE id=?").run(old.recorridoId);
  await mcp('corregir_consultora_borrador', { ...target, revision: fixed.revision, grafo: changed }, /borradores/i);
  await mcp('probar_consultora_recorrido', target, /borradores/i);
  assert.deepEqual(snap(), before);
  assert.equal(db.prepare('SELECT count(*) n FROM chatflows WHERE brand_id=?').get(brand).n, 1);
});

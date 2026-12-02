import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers/server.mjs';
import { call, registerAdmin } from './helpers/crm.mjs';

test('moderación por marca, reemplazo atómico y simulación de las respuestas vigentes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-conocimiento-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const cookie = await registerAdmin(server.origin, code);
  async function key(brandId, scopes) {
    return (
      await call(server.origin, '/api/integrations/keys', {
        cookie,
        body: { name: 'Prueba de conocimiento', brandId, scopes },
        expected: 201,
      })
    ).token;
  }
  async function tool(token, name, args) {
    const res = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  }
  const reader = await key('globalvet', ['knowledge', 'editions']);
  const reviewer = await key('globalvet', ['knowledge_review']);
  const foreign = await key('odonteck', ['knowledge_review']);
  const propose = (pregunta, respuesta, tema) => tool(reader, 'proponer_conocimiento', { pregunta, respuesta, tema });
  const moderate = (token, args) => tool(token, 'moderar_conocimiento', args);
  const scholarship = await propose(
    '¿Hay becas para estudiantes?',
    'Por completar por el equipo: revisar los apoyos.',
    'general',
  );
  const cases = [
    [
      '¿Hay descuento para estudiantes?',
      'general',
      'Por ahora no manejamos precio especial de estudiante.',
      'Sí, tenemos precio especial para estudiantes. Sólo necesitamos un comprobante de que estás estudiando (tu credencial vigente o un documento oficial de tu escuela). Mándamelo por aquí y una persona del equipo te confirma el precio de estudiante para tu curso y te pasa los datos de pago.',
      '¿Hay descuento para estudiantes con credencial?',
      /credencial vigente/,
    ],
    [
      '¿Cuánto dura cada clase?',
      'duration',
      'Cada sesión en vivo dura alrededor de dos horas.',
      'Cada sesión en vivo dura una hora. Consulta en la ficha de tu edición los días y horarios de clase.',
      '¿Cuánto dura cada clase en vivo?',
      /dura una hora/,
    ],
  ];
  for (const [question, topic, old, corrected, message, expected] of cases) {
    const previous = await propose(question, old, topic);
    const draft = await propose(question, corrected, topic);
    const approve = { entradaId: previous.entradaId, accion: 'aprobar', revision: 1 };
    assert.match((await moderate(reader, approve)).error, /no tiene el permiso/);
    assert.match((await moderate(foreign, approve)).error, /no disponible/);
    assert.equal((await moderate(reviewer, approve)).estado, 'approved');
    const replace = {
      ...approve,
      entradaId: draft.entradaId,
      reemplaza: { entradaId: previous.entradaId, revision: 2 },
    };
    assert.match((await moderate(reviewer, { ...replace, revision: 9 })).error, /cambió/);
    const before = await tool(reader, 'listar_conocimiento', { estado: 'approved' });
    assert.equal(before.entradas.find(e => e.entradaId === previous.entradaId)?.revision, 2);
    assert.equal((await moderate(reviewer, replace)).estado, 'approved');
    const archived = await tool(reader, 'listar_conocimiento', { estado: 'archived' });
    assert.equal(archived.entradas.find(e => e.entradaId === previous.entradaId)?.revision, 3);
    const bot = await tool(reader, 'probar_respuesta_asistente', { cursoId: 'aves', mensaje: message });
    assert.match(bot.respuesta, expected);
    assert.equal(bot.proveedorOmitido, false);
    t.diagnostic(message + ' → ' + bot.respuesta);
  }
  const remaining = await tool(reader, 'listar_conocimiento', { estado: 'draft' });
  assert.equal(remaining.entradas.find(e => e.entradaId === scholarship.entradaId)?.revision, 1);
});

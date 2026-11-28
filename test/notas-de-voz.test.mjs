// Notas de voz transcritas (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md): el proveedor de voz a texto se llama con el audio
// tal cual y sin exponer la clave; «no se entendió» se decide en código; en el chat de prueba y en WhatsApp real un audio
// del cliente se guarda, se transcribe fuera de la transacción, queda como lo que dijo la persona y el asistente lo
// responde como a un texto; si no se entendió pide repetir; si el servicio falla pide el mensaje por escrito; el equipo
// corrige el texto; sin proveedor, el audio se guarda para oírlo y se pide por escrito. Todos los datos son inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTranscriber, transcriptionEnabled, unclear } from '../server/lib/transcribe.mjs';
import { UNCLEAR_TEXT, FAILED_TEXT } from '../server/modules/voice-notes/module.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';
import { startServer } from './helpers/server.mjs';
import { metaInbound } from './helpers/fake-meta.mjs';
import { PASSWORD, call, openDb, registerAdmin, until, whatsappLab } from './helpers/crm.mjs';

const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 3)]);

test('voz a texto: proveedor apagado por omisión, llamada multipart en español, errores legibles y sin clave; «no se entendió»', async () => {
  assert.equal(transcriptionEnabled({}), false);
  assert.equal(transcriptionEnabled({ AUDIO_PROVIDER: 'openai' }), false, 'sin clave no hay proveedor');
  assert.equal(transcriptionEnabled({ AUDIO_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-x' }), true);
  const off = createTranscriber({ env: {} });
  assert.equal(off.enabled, false);
  await assert.rejects(off.transcribe({ buffer: OGG, mime: 'audio/ogg' }), /Sin proveedor/);

  const calls = [];
  const env = { AUDIO_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-clave-secreta-0001', NODE_ENV: 'production' };
  let reply = {
    ok: true,
    status: 200,
    json: async () => ({ text: 'Hola, ¿el curso de aves es en línea?', duration: 6.4 }),
  };
  const t = createTranscriber({
    env,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return reply;
    },
  });
  assert.equal(t.enabled, true);
  const r = await t.transcribe({ buffer: OGG, mime: 'audio/ogg; codecs=opus', filename: null });
  assert.deepEqual(r, { text: 'Hola, ¿el curso de aves es en línea?', model: 'gpt-4o-mini-transcribe', seconds: 6 });
  assert.equal(
    calls[0].url,
    'https://api.openai.com/v1/audio/transcriptions',
    'en producción sólo la dirección oficial',
  );
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY);
  const form = calls[0].init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get('language'), 'es');
  assert.equal(form.get('model'), 'gpt-4o-mini-transcribe');
  assert.equal(form.get('file').name, 'nota-de-voz.ogg');
  assert.equal(form.get('file').type, 'audio/ogg');
  // la clave nunca sale en un error
  reply = { ok: false, status: 401, json: async () => ({ error: { message: 'bad key ' + env.OPENAI_API_KEY } }) };
  await assert.rejects(t.transcribe({ buffer: OGG, mime: 'audio/ogg' }), e => {
    assert.match(e.message, /no es válida \(401\)/);
    assert.doesNotMatch(e.message, /secreta/);
    return true;
  });
  reply = { ok: false, status: 500, json: async () => ({ error: { message: 'boom ' + env.OPENAI_API_KEY } }) };
  await assert.rejects(t.transcribe({ buffer: OGG, mime: 'audio/ogg' }), e => {
    assert.match(e.message, /respondió 500: boom \[clave\]/);
    return true;
  });
  await assert.rejects(t.transcribe({ buffer: Buffer.alloc(9 * 1024 * 1024), mime: 'audio/ogg' }), /8 MB/);
  // fuera de producción se puede apuntar a un servidor de mentira
  const local = createTranscriber({
    env: { ...env, NODE_ENV: 'test', AUDIO_API_URL: 'http://127.0.0.1:1/x' },
    fetchImpl: async url => {
      calls.push({ url });
      return reply;
    },
  });
  await assert.rejects(local.transcribe({ buffer: OGG, mime: 'audio/ogg' }));
  assert.equal(calls.at(-1).url, 'http://127.0.0.1:1/x');

  assert.equal(unclear(''), true);
  assert.equal(unclear('   '), true);
  assert.equal(unclear('Hola'), true, 'una sola palabra no es una pregunta');
  assert.equal(unclear('...'), true);
  assert.equal(unclear('[Música]'), true);
  assert.equal(unclear('Subtítulos realizados por la comunidad de Amara.org'), true);
  assert.equal(unclear('¿Cuánto cuesta?'), false);
  assert.equal(unclear('Hola, ¿el curso de aves es en línea?'), false);
});

// Un servicio de voz a texto de mentira: contesta lo que la prueba programe, en orden.
async function fakeSpeech(t) {
  const answers = [];
  const calls = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      calls.push({ auth: req.headers.authorization, type: req.headers['content-type'], bytes: raw.length });
      const next = answers.shift() || { status: 200, body: { text: '' } };
      res.writeHead(next.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1/audio/transcriptions',
    answers,
    calls,
    env: { AUDIO_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-prueba-local', NODE_ENV: 'test' },
  };
}

test('chat de prueba: una nota de voz se transcribe, el asistente la responde, «no se entendió» pide repetir, un fallo pide por escrito y el equipo corrige', async t => {
  const speech = await fakeSpeech(t);
  const dir = await mkdtemp(join(tmpdir(), 'crm-voz-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ...speech.env, AUDIO_API_URL: speech.url, ADMIN_INVITE_CODE: code } });
  const origin = server.origin;
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  assertSchemaCurrent(db);
  const admin = await registerAdmin(origin, code);
  const status = await call(origin, '/api/voice-notes/status', { cookie: admin });
  assert.deepEqual(
    { enabled: status.enabled, provider: status.provider, model: status.model, note: status.note },
    {
      enabled: true,
      provider: 'openai',
      model: 'gpt-4o-mini-transcribe',
      note: 'Las notas de voz se transcriben al llegar y el asistente las responde como texto.',
    },
  );
  const ana = (
    await call(origin, '/api/auth/register', { body: { username: 'ana', name: 'Ana Ruiz', password: PASSWORD } })
  ).cookie;
  const conv = (
    await call(origin, '/api/conversations', { cookie: ana, body: { courseId: 'aves', channel: 'whatsapp' } })
  ).conversation;
  const texts = () =>
    db
      .prepare(
        'SELECT text,sender_kind,transcript_status,transcript_meta,attachment_id,id FROM messages WHERE conversation_id=? ORDER BY seq',
      )
      .all(conv.id);
  const sendAudio = (name = 'nota.ogg', type = 'audio/ogg') =>
    call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie: ana,
      body: { text: '', clientRef: randomUUID(), attachment: { name, type, base64: OGG.toString('base64') } },
      expected: 201,
    });
  // un archivo que dice ser audio pero no lo es, se rechaza
  await call(origin, '/api/conversations/' + conv.id + '/messages', {
    cookie: ana,
    body: {
      text: '',
      clientRef: randomUUID(),
      attachment: { name: 'nota.ogg', type: 'audio/ogg', base64: Buffer.from('<html>').toString('base64') },
    },
    expected: 400,
  });

  // 1) se entiende: el texto queda como lo que dijo la persona y el asistente responde con la ficha del curso
  speech.answers.push({ status: 200, body: { text: 'Hola, ¿me pasas el precio del curso?', duration: 5 } });
  const first = await sendAudio();
  let m = texts().find(x => x.id === first.id);
  assert.equal(m.transcript_status, 'pending');
  assert.equal(m.text, '[Nota de voz · transcribiendo…]');
  assert.equal(db.prepare('SELECT count(*) n FROM jobs WHERE message_id=?').get(first.id).n, 0, 'el asistente espera');
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').get().n, 0, 'un audio nunca es un comprobante');
  await until(
    () => texts().find(x => x.id === first.id).transcript_status === 'done' && texts().length >= 2,
    'la transcripción y la respuesta del asistente',
    { logs: server.logs },
  );
  m = texts().find(x => x.id === first.id);
  assert.equal(m.text, 'Hola, ¿me pasas el precio del curso?');
  const meta = JSON.parse(m.transcript_meta);
  assert.equal(meta.model, 'gpt-4o-mini-transcribe');
  assert.equal(meta.seconds, 5);
  assert.equal(speech.calls[0].auth, 'Bearer sk-prueba-local');
  assert.match(speech.calls[0].type, /^multipart\/form-data/);
  assert.ok(speech.calls[0].bytes > OGG.length, 'el audio viaja completo');
  let reply = texts()
    .filter(x => x.sender_kind === 'automation')
    .at(-1);
  assert.match(reply.text, /\$379\.00 MXN|precio/i, 'respondió al audio como a un texto');
  // la lista del chat trae el audio, su estado y de dónde salió
  const list = (await call(origin, '/api/conversations/' + conv.id + '/messages', { cookie: admin })).messages;
  const shown = list.find(x => x.id === first.id);
  assert.equal(shown.mime, 'audio/ogg');
  assert.equal(shown.transcript_status, 'done');
  assert.equal(shown.transcript_meta.seconds, 5);
  assert.ok(shown.attachmentUrl.startsWith('/api/files/'));
  const audio = await fetch(origin + shown.attachmentUrl, { headers: { Cookie: admin } });
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'audio/ogg');

  // 2) no se entendió: se pide repetir, sin gastar una consulta del asistente
  speech.answers.push({ status: 200, body: { text: 'eh' } });
  const second = await sendAudio('nota2.ogg');
  await until(() => texts().find(x => x.id === second.id).transcript_status === 'unclear', 'no se entendió', {
    logs: server.logs,
  });
  assert.equal(texts().find(x => x.id === second.id).text, UNCLEAR_TEXT);
  reply = texts()
    .filter(x => x.sender_kind === 'automation')
    .at(-1);
  assert.match(reply.text, /no alcancé a entenderlo.*¿Me lo escribes o me lo repites/);
  assert.equal(db.prepare('SELECT count(*) n FROM jobs WHERE message_id=?').get(second.id).n, 0);

  // 3) el servicio falla: se pide el mensaje por escrito, como cuando no hay proveedor
  speech.answers.push({ status: 500, body: { error: { message: 'caído' } } });
  const third = await sendAudio('nota3.ogg');
  await until(() => texts().find(x => x.id === third.id).transcript_status === 'failed', 'el fallo del servicio', {
    logs: server.logs,
  });
  assert.equal(texts().find(x => x.id === third.id).text, FAILED_TEXT);
  assert.match(JSON.parse(texts().find(x => x.id === third.id).transcript_meta).error, /respondió 500/);
  reply = texts()
    .filter(x => x.sender_kind === 'automation')
    .at(-1);
  assert.match(reply.text, /no puedo abrir ese audio.*¿Me lo escribes/);

  // 4) el equipo corrige el texto: queda como lo que dijo la persona, con rastro; la persona no puede, ni un texto vacío
  await call(origin, '/api/voice-notes/messages/' + second.id, {
    cookie: ana,
    method: 'PATCH',
    body: { text: 'x y' },
    expected: 403,
  });
  await call(origin, '/api/voice-notes/messages/' + second.id, {
    cookie: admin,
    method: 'PATCH',
    body: { text: '' },
    expected: 400,
  });
  const fixed = await call(origin, '/api/voice-notes/messages/' + second.id, {
    cookie: admin,
    method: 'PATCH',
    body: { text: '¿Entregan constancia?' },
  });
  assert.equal(fixed.message.text, '¿Entregan constancia?');
  assert.equal(fixed.message.transcript_status, 'done');
  m = texts().find(x => x.id === second.id);
  assert.equal(m.text, '¿Entregan constancia?');
  assert.equal(JSON.parse(m.transcript_meta).original, 'eh');
  assert.ok(JSON.parse(m.transcript_meta).editedBy);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='voice_note.edit'").get().n, 1);
  // cada transcripción cuenta como una llamada de IA (tope mensual), sin tokens
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit WHERE action='ai.call' AND entity_id LIKE '%transcribe%'").get().n,
    2,
    'sólo las que el servicio contestó',
  );
});

test('WhatsApp real: una nota de voz se descarga, se transcribe y el asistente responde; sin proveedor se guarda para oírla y se pide por escrito', async t => {
  const speech = await fakeSpeech(t);
  const lab = await whatsappLab(t, { ...speech.env, AUDIO_API_URL: speech.url });
  const origin = lab.origin();
  lab.meta.media.set('7101', { mime: 'audio/ogg; codecs=opus', buffer: OGG });
  const rows = from =>
    lab.db
      .prepare(
        `SELECT m.id,m.text,m.sender_kind,m.transcript_status,m.content_kind,a.mime FROM messages m JOIN conversations c ON c.id=m.conversation_id
         LEFT JOIN attachments a ON a.id=m.attachment_id WHERE c.wa_peer=? ORDER BY m.seq`,
      )
      .all(from);
  speech.answers.push({ status: 200, body: { text: '¿Cuánto cuesta el curso?', duration: 3 } });
  const hook = await metaInbound(origin, '5215511112222', 'wamid.voz1', {
    type: 'audio',
    audio: { id: '7101', mime_type: 'audio/ogg; codecs=opus', voice: true },
  });
  assert.equal(hook.status, 200, JSON.stringify(hook.body));
  await until(
    () => rows('5215511112222').some(m => m.transcript_status === 'done'),
    'la transcripción del audio real',
    {
      logs: lab.state.server.logs,
    },
  );
  await until(() => rows('5215511112222').some(m => m.sender_kind === 'automation'), 'la respuesta del asistente', {
    logs: lab.state.server.logs,
  });
  const mine = rows('5215511112222');
  const note = mine.find(m => m.transcript_status === 'done');
  assert.equal(note.text, '¿Cuánto cuesta el curso?');
  assert.equal(note.mime, 'audio/ogg');
  assert.equal(note.content_kind, 'audio');
  assert.ok(lab.meta.downloads.includes('7101'), 'el audio se descargó de Meta');
  assert.match(mine.find(m => m.sender_kind === 'automation').text, /\$|precio/i);

  // sin proveedor: el audio igual se guarda (para oírlo) y el asistente pide el mensaje por escrito
  await lab.state.server.stop();
  await lab.start({ AUDIO_PROVIDER: '', OPENAI_API_KEY: '' });
  lab.meta.media.set('7102', { mime: 'audio/ogg', buffer: OGG });
  const off = await metaInbound(lab.origin(), '5215533334444', 'wamid.voz2', {
    type: 'audio',
    audio: { id: '7102', mime_type: 'audio/ogg', voice: true },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  await until(() => rows('5215533334444').some(m => m.sender_kind === 'automation'), 'pedir por escrito', {
    logs: lab.state.server.logs,
  });
  const other = rows('5215533334444');
  const saved = other.find(m => m.sender_kind === 'customer');
  assert.equal(saved.transcript_status, 'none');
  assert.equal(saved.mime, 'audio/ogg');
  assert.match(saved.text, /Nota de voz · sin transcripción/);
  assert.match(other.find(m => m.sender_kind === 'automation').text, /no puedo abrir audios/);
});

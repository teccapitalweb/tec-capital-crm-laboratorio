import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createDispatcher } from '../server/app/dispatch.mjs';
import { installRhythm } from '../server/modules/reply-rhythm/module.mjs';
import { replyIsStale, settleMilliseconds, rhythmNumberAllowed, settleForNumber } from '../server/lib/reply-rhythm.mjs';
import { metaChannel } from '../server/connectors.mjs';
import { correctedCourse } from '../server/course-match.mjs';

function fixture(t, env = { REPLY_SETTLE_MS: '1800', REPLY_TYPING_ENABLED: '1', REPLY_PILOT_NUMBER_IDS: '123456789' }) {
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    if (db.isOpen) db.close();
  });
  db.exec(`CREATE TABLE conversations(id TEXT,brand_id TEXT,bot_enabled INTEGER,assigned_to TEXT,status TEXT,wa_number TEXT,wa_peer TEXT);
    CREATE TABLE messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT,conversation_id TEXT,sender_kind TEXT,text TEXT,created_at INTEGER,attachment_id TEXT,interactive TEXT,provider_ref TEXT);
    INSERT INTO conversations VALUES('a','globalvet',1,NULL,'open','123456789','521111111111');`);
  const dispatch = createDispatcher({ db }),
    deferred = [],
    sent = [];
  const host = {
    db,
    dispatch,
    services: {
      connectors: {
        selected: { channel: { provider: 'meta' } },
        adapters: {
          channel: {
            meta: {
              configured: true,
              typing: async m => {
                sent.push(m);
              },
            },
          },
        },
      },
    },
  };
  installRhythm(host, { env, defer: f => deferred.push(f) });
  const c = () => db.prepare("SELECT * FROM conversations WHERE id='a'").get();
  const add = (text, at = 1000, kind = 'customer', attachment = null, conv = 'a') => {
    const id = String(db.prepare('SELECT count(*) n FROM messages').get().n + 1);
    db.prepare(
      'INSERT INTO messages(id,conversation_id,sender_kind,text,created_at,attachment_id,provider_ref) VALUES(?,?,?,?,?,?,?)',
    ).run(id, conv, kind, text, at, attachment, 'wamid.' + id);
    return db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  };
  return { db, dispatch, deferred, sent, c, add };
}

test('ráfaga: procesa sólo el último trabajo, conserva el cambio de curso y no altera los originales', t => {
  const f = fixture(t);
  const first = f.add('Quiero Citología y descuento de estudiante');
  f.add('mejor Dermatología', 1300);
  const last = f.add('con credencial, ¿cuánto queda?', 1500);
  assert.equal(f.dispatch.inbound(f.c(), first).done, true);
  f.dispatch.inbound(f.c(), last);
  assert.equal(
    last.text,
    'Quiero Citología y descuento de estudiante\nmejor Dermatología\ncon credencial, ¿cuánto queda?',
  );
  assert.equal(
    f.db.prepare('SELECT text FROM messages WHERE id=?').get(last.id).text,
    'con credencial, ¿cuánto queda?',
  );
  assert.equal(last.replyVersion, last.seq);
  assert.equal(last.contextBeforeSeq, first.seq);
});

test('ráfaga: respeta límites de conversación, asesor, archivos y longitud', t => {
  const f = fixture(t);
  f.add('Curso anterior', 900);
  f.add('Te atiendo', 1000, 'agent');
  f.add('Mensaje de otra marca', 1100, 'customer', null, 'otra');
  const last = f.add('Dermatología', 1200);
  f.dispatch.inbound(f.c(), last);
  assert.equal(last.text, 'Dermatología');
  const file = f.add('Mi credencial', 1300, 'customer', 'archivo');
  f.dispatch.inbound(f.c(), file);
  assert.equal(file.text, 'Mi credencial');
  f.add('x'.repeat(4000), 1400);
  const short = f.add('hola', 1500);
  f.dispatch.inbound(f.c(), short);
  assert.equal(short.text, 'hola');
});

test('respuesta en vuelo: un mensaje nuevo o el asesor la invalida, otra conversación no', t => {
  const f = fixture(t);
  const m = f.add('Citología');
  f.dispatch.inbound(f.c(), m);
  assert.equal(replyIsStale(f.db, 'a', m.replyVersion), false);
  f.add('Otro cliente', 1200, 'customer', null, 'otra');
  assert.equal(replyIsStale(f.db, 'a', m.replyVersion), false);
  f.add('Ahora Dermatología', 1300);
  assert.equal(replyIsStale(f.db, 'a', m.replyVersion), true);
  const n = f.add('Precio');
  f.add('Yo te ayudo', 1500, 'agent');
  assert.equal(replyIsStale(f.db, 'a', n.seq), true);
});

test('escribiendo: sólo IA autónoma, fuera de transacción y se cancela si cambió el chat', async t => {
  const f = fixture(t);
  const m = f.add('Una duda');
  const routed = f.dispatch.inbound(f.c(), m);
  routed.decorate({ mode: 'suggest', needsProvider: true });
  assert.equal(f.deferred.length, 0);
  routed.decorate({ mode: 'autonomous', needsProvider: false });
  assert.equal(f.deferred.length, 0);
  routed.decorate({ mode: 'autonomous', needsProvider: true });
  assert.equal(f.sent.length, 0);
  f.deferred.shift()();
  await Promise.resolve();
  assert.equal(f.sent.length, 1);
  routed.decorate({ mode: 'autonomous', needsProvider: true });
  f.db.exec("UPDATE conversations SET assigned_to='asesor'");
  f.deferred.shift()();
  assert.equal(f.sent.length, 1);
});

test('piloto: lista exacta obligatoria, los números ajenos conservan espera y escritura anteriores', t => {
  const env = { REPLY_SETTLE_MS: '1800', REPLY_TYPING_ENABLED: '1', REPLY_PILOT_NUMBER_IDS: '987654321' };
  const f = fixture(t, env);
  f.add('uno');
  const last = f.add('dos');
  f.dispatch.inbound(f.c(), last).decorate({ mode: 'autonomous', needsProvider: true });
  assert.equal(last.text, 'dos');
  assert.equal(f.deferred.length, 0);
  assert.equal(settleForNumber(env, '123456789'), 0);
  assert.equal(settleForNumber(env, '987654321'), 1800);
  assert.equal(rhythmNumberAllowed({ REPLY_PILOT_NUMBER_IDS: '*' }, '987654321'), false);
  assert.equal(rhythmNumberAllowed({}, '987654321'), false);
  assert.equal(rhythmNumberAllowed({ REPLY_PILOT_NUMBER_IDS: '987654321,mal' }, '987654321'), false);
});

test('ritmo apagado por omisión y espera acotada', t => {
  assert.equal(settleMilliseconds({}), 0);
  assert.equal(settleMilliseconds({ REPLY_SETTLE_MS: 'error' }), 0);
  assert.equal(settleMilliseconds({ REPLY_SETTLE_MS: '99999' }), 3000);
  const f = fixture(t, {});
  f.add('uno');
  const last = f.add('dos');
  f.dispatch.inbound(f.c(), last).decorate({ mode: 'autonomous', needsProvider: true });
  assert.equal(last.text, 'dos');
  assert.equal(f.deferred.length, 0);
});

test('escritura pendiente: un mensaje nuevo la cancela y un fallo del indicador no lanza', t => {
  const f = fixture(t);
  const m = f.add('Pregunta');
  f.dispatch.inbound(f.c(), m).decorate({ mode: 'autonomous', needsProvider: true });
  const n = f.add('Cambio de curso', 1100);
  f.deferred.shift()();
  assert.equal(f.sent.length, 0);
  f.dispatch.inbound(f.c(), n).decorate({ mode: 'autonomous', needsProvider: true });
  f.db.close();
  assert.doesNotThrow(() => f.deferred.shift()());
});

test('rectificación explícita: no elige un curso por comparación o negación', () => {
  const courses = [
    { id: 'cito', title: 'Citología veterinaria' },
    { id: 'derma', title: 'Dermatología veterinaria' },
  ];
  assert.equal(correctedCourse(courses, 'Mejor Dermatología veterinaria.').id, 'derma');
  assert.equal(correctedCourse(courses, 'No, mejor no Dermatología veterinaria'), null);
  assert.equal(correctedCourse(courses, '¿Es mejor Dermatología veterinaria?'), null);
  assert.equal(correctedCourse(courses, 'Mejor Dermatología veterinaria que Citología veterinaria?'), null);
});

test('Meta: indicador oficial, sin texto, con referencia entrante y tiempo de espera limitado', async () => {
  const calls = [];
  const meta = metaChannel({
    env: {
      META_ACCESS_TOKEN: 'EAAprueba0000000000000000000000token',
      META_APP_SECRET: 'secret',
      META_VERIFY_TOKEN: 'verify',
      META_PHONE_NUMBER_ID: '123456789',
    },
    peerHash: x => x,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });
  await meta.typing({ messageId: 'wamid.incoming' });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: 'wamid.incoming',
    typing_indicator: { type: 'text' },
  });
  await assert.rejects(meta.typing({ from: '../wrong', messageId: 'wamid.incoming' }));
  assert.equal(calls.length, 1);
});

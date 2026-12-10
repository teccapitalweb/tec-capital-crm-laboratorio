// Aviso de venta caliente (docs/PLAN_AVISO_VENTA_CALIENTE.md): cuando el cliente duda («está caro», «no puedo a esa
// hora», «lo pienso»), a la persona del equipo le llega un aviso para entrar a cerrar la venta, y al cliente ya no se le
// pide que escriba «asesor». Fuera de horario, sin nadie disponible o en una simulación, todo sigue como antes.
// Frases inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startServer } from './helpers/server.mjs';
import { PASSWORD, call, openDb, registerAdmin, until } from './helpers/crm.mjs';

test('aviso de venta caliente al vendedor', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-caliente-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '' } });
  const db = openDb(dir);
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  const day = 24 * 3600e3,
    edition = db.prepare("SELECT id FROM editions WHERE course_id='aves' AND status='published' LIMIT 1").get().id;
  db.prepare('UPDATE editions SET starts_at=?,ends_at=?,timezone=? WHERE id=?').run(
    Date.now() + 10 * day,
    Date.now() + 15 * day,
    'America/Mexico_City',
    edition,
  );
  const hours = open =>
    db
      .prepare(
        "INSERT INTO operation_settings(brand_id,timezone,hours,updated_at) VALUES('globalvet','America/Mexico_City',?,?) ON CONFLICT(brand_id) DO UPDATE SET hours=excluded.hours",
      )
      .run(JSON.stringify(Array.from({ length: 7 }, () => (open ? [0, 1440] : null))), Date.now());
  hours(true);
  const adminId = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
  const hot = () => db.prepare("SELECT * FROM notifications WHERE kind='hot' ORDER BY created_at").all();

  // el recuadro emergente: el aviso llega en vivo a la sesión abierta del equipo
  const live = [];
  const ws = new WebSocket(origin.replace('http', 'ws') + '/realtime', { headers: { Cookie: admin, Origin: origin } });
  sockets.push(ws);
  ws.on('message', raw => {
    try {
      const event = JSON.parse(String(raw));
      if (event?.v === 2 && event.type === 'hot_lead.alert') live.push(event);
    } catch {
      // un aviso de los de siempre, sin sobre
    }
  });
  await new Promise((done, fail) => {
    ws.once('open', done);
    ws.once('error', fail);
  });

  let n = 0;
  const chat = async text => {
    const cookie = (
      await call(origin, '/api/auth/register', {
        body: { username: 'cliente-caliente-' + ++n, name: 'Rosa Prueba', password: PASSWORD },
      })
    ).cookie;
    const conv = (await call(origin, '/api/conversations', { cookie, body: { courseId: 'aves', channel: 'whatsapp' } }))
      .conversation;
    await call(origin, '/api/conversations/' + conv.id + '/messages', {
      cookie,
      body: { text, clientRef: randomUUID() },
      expected: 201,
    });
    const reply = await until(
      () =>
        db
          .prepare(
            "SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY created_at DESC LIMIT 1",
          )
          .get(conv.id),
      'responde el asistente',
      { logs: server.logs },
    );
    return { conv, reply: reply.text, cookie };
  };

  // ---- «está caro» en horario y con alguien disponible: aviso al equipo por dentro; al cliente la IA le sigue vendiendo
  // sin decirle que viene una persona (docs/PLAN_IA_SIEMPRE_VENDE.md)
  const caro = await chat('Está muy caro, ¿no tienen descuento?');
  assert.match(caro.reply, /Si quieres asegurar tu lugar a este precio/, caro.reply);
  assert.doesNotMatch(caro.reply, /asesor|una persona|le avisé/, caro.reply);
  const first = hot();
  assert.equal(first.length, 1);
  assert.equal(first[0].user_id, adminId);
  assert.equal(first[0].conversation_id, caro.conv.id);
  assert.match(first[0].title, /^Rosa dice que está caro · entra a cerrar la venta/);
  // el asistente sigue atendiendo: el chat no pasa a la cola de personas
  assert.equal(db.prepare('SELECT bot_enabled FROM conversations WHERE id=?').get(caro.conv.id).bot_enabled, 1);
  // la persona lo ve en sus avisos
  const list = await call(origin, '/api/operations/notifications', { cookie: admin });
  assert.ok(list.items.some(x => x.kind === 'hot' && x.conversation_id === caro.conv.id));
  // y le llega en vivo, para el recuadro emergente
  const pop = await until(() => live.find(e => e.conversationId === caro.conv.id), 'el aviso en vivo', {
    logs: server.logs,
  });
  assert.equal(pop.data.userId, adminId);
  assert.match(pop.data.title, /está caro/);
  // en «Qué toca ahora» sale hasta arriba como «Dudando»
  const qt = await call(origin, '/api/que-toca?brand=all&limit=100', { cookie: admin });
  assert.equal(qt.items[0].id, caro.conv.id);
  assert.equal(qt.items[0].kind, 'hot');
  assert.equal(qt.items[0].label, 'Dice que está caro');
  assert.equal(qt.counts.hot, 1);

  // ---- lo repite el mismo día: no se duplica el aviso
  await call(origin, '/api/conversations/' + caro.conv.id + '/messages', {
    cookie: caro.cookie,
    body: { text: 'Sigue estando caro, la verdad', clientRef: randomUUID() },
    expected: 201,
  });
  await until(
    () =>
      db.prepare("SELECT count(*) n FROM reply_log WHERE conversation_id=? AND intent='objection'").get(caro.conv.id)
        .n >= 2,
    'contesta la segunda vez',
    { logs: server.logs },
  );
  assert.equal(hot().length, 1, 'un solo aviso por chat, motivo y día');

  // cuando alguien del equipo le escribe, la tarjeta se quita (ya se está atendiendo)
  await call(origin, '/api/conversations/' + caro.conv.id + '/messages', {
    cookie: admin,
    body: { text: 'Hola, te ayudo con eso', clientRef: randomUUID() },
    expected: 201,
  });
  const after = await call(origin, '/api/que-toca/conversations/' + caro.conv.id, { cookie: admin });
  assert.notEqual(after.item?.kind, 'hot');
  assert.equal(live.filter(e => e.conversationId === caro.conv.id).length, 1, 'un solo aviso en vivo');

  // ---- «lo pienso»: aviso, sin cambiar lo que se le dice al cliente
  // (el primer mensaje de un chat recibe la bienvenida; «lo pienso» llega después de ver la información)
  const think = await chat('¿Cuánto cuesta?');
  await call(origin, '/api/conversations/' + think.conv.id + '/messages', {
    cookie: think.cookie,
    body: { text: 'Déjame lo pienso y te aviso', clientRef: randomUUID() },
    expected: 201,
  });
  const thought = await until(
    () => db.prepare("SELECT reply_text FROM reply_log WHERE conversation_id=? AND intent='later'").get(think.conv.id),
    'contesta «lo pienso»',
    { logs: server.logs },
  );
  assert.doesNotMatch(thought.reply_text, /avisé/, thought.reply_text);
  assert.ok(hot().some(x => x.conversation_id === think.conv.id && /lo está pensando/.test(x.title)));

  // ---- quien atiende no está disponible y no hay nadie más: el texto de siempre y ningún aviso
  db.prepare(
    "INSERT INTO preferences(user_id,availability) VALUES(?,'away') ON CONFLICT(user_id) DO UPDATE SET availability='away'",
  ).run(adminId);
  const away = await chat('Está muy caro');
  assert.match(away.reply, /Si quieres asegurar tu lugar a este precio/, away.reply);
  assert.ok(!hot().some(x => x.conversation_id === away.conv.id));
  db.prepare("UPDATE preferences SET availability='available' WHERE user_id=?").run(adminId);

  // ---- fuera de horario: como antes
  hours(false);
  const night = await chat('Está muy caro');
  assert.match(night.reply, /Si quieres asegurar tu lugar a este precio/, night.reply);
  assert.ok(!hot().some(x => x.conversation_id === night.conv.id));
  hours(true);

  // ---- «Probar respuesta» nunca avisa ni promete el aviso
  const before = hot().length;
  const sim = (
    await call(origin, '/api/replies/test', {
      cookie: admin,
      body: { brandId: 'globalvet', text: 'Está muy caro', courseId: 'aves' },
    })
  ).result;
  assert.doesNotMatch(sim.reply, /avisé/, sim.reply);
  assert.equal(hot().length, before);
});

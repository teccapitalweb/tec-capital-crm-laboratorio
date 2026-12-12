// Respuestas flojas de la undécima ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la undécima ronda»), con casos vecinos que no cambian:
//  · «¿Cuántas sesiones son y qué días?» da el horario una sola vez (salía dos veces).
//  · «¿Cuánto me sale para 2 personas?» y «mi esposo también quiere, ¿cuánto sería por los dos?» dan el precio por
//    persona y la suma, con el descuento por grupo aprobado (desde 3).
//  · «¿Cuánto cuesta en dólares?» dice en qué moneda está el precio y cómo se paga desde fuera de México.
//  · «Me equivoqué de curso, quería el de dermatología» da la ficha del curso nuevo sin consultar a la IA.
//  · «¿Me mandas el flyer?» a media plática no vuelve a saludar.
//  · «¿Dónde veo las grabaciones?» no empieza con «Sí.».
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { ensureDefaultEdition } from '../server/catalogue-schema.mjs';

test('respuestas flojas de la undécima ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo11-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE brand_id='globalvet'").run();
  let at = Date.now();
  const knowledge = (topic, question, answer, course = null) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,course_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), course, topic, question, answer, at, (at += 1000));
  // Las de GlobalVet tal cual (11 dic 2026): la de grupos está en el tema de pagos.
  knowledge(
    'payment',
    '¿Hay descuento si nos inscribimos varias personas?',
    'Sí: si se inscriben 3 o más personas juntas, cada una tiene 10 % de descuento. Dime cuántas personas son y el nombre completo de cada una para su certificado, y te preparo la inscripción de todos.',
  );
  knowledge(
    'general',
    'Soy de otro país, ¿puedo tomar el curso?',
    '¡Claro! Es en línea, así que te conectas desde cualquier país. El horario está en hora del centro de México. Desde fuera de México el pago se hace por PayPal: te mando la imagen con los datos de pago y, cuando pagues, mandas por aquí tu comprobante. Dime tu país y te ayudo con la hora.',
  );
  knowledge(
    'payment',
    '¿Aceptan tarjeta, OXXO, transferencia o PayPal?',
    'Puedes pagar por depósito o transferencia bancaria, en efectivo en OXXO o por PayPal: te mando la imagen con los datos de pago.',
  );
  // La única de grabación, como en GlobalVet: por ser la única de su tema salía tal cual, con su «Sí.».
  knowledge(
    'recording',
    '¿Si no puedo asistir, queda grabado?',
    'Sí. Cada sesión se graba y la grabación se comparte con el grupo al terminar, para que puedas repasarla o verla si no pudiste conectarte.',
  );
  // Sesiones programadas en la apertura de aves: el horario sale de ahí.
  const now = Date.now(),
    D = 86400000;
  db.prepare("UPDATE editions SET starts_at=?, ends_at=? WHERE id='edition-aves'").run(now + 2 * D, now + 5 * D);
  for (let i = 0; i < 4; i++)
    db.prepare(
      "INSERT INTO edition_sessions(id,edition_id,brand_id,number,title,starts_at,duration_min,status,created_at,updated_at) VALUES(?,'edition-aves','globalvet',?,?,?,120,'scheduled',?,?)",
    ).run(randomUUID(), i + 1, 'Sesión ' + (i + 1), now + (2 + i) * D, now, now);
  // Un segundo curso de la marca para cambiar de curso.
  db.prepare(
    'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    'derma',
    'globalvet',
    'Dermatología veterinaria',
    65000,
    'Prueba',
    'Temario',
    'Hola, {{nombre}}. Te comparto la información de {{curso}}.',
    now,
  );
  ensureDefaultEdition(db, db.prepare("SELECT * FROM courses WHERE id='derma'").get());
  db.prepare("UPDATE editions SET status='published', starts_at=? WHERE course_id='derma'").run(now + 9 * D);

  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;
  const token = (
    await call(origin, '/api/integrations/keys', {
      cookie: admin,
      body: { name: 'Prueba ronda 11', brandId: 'globalvet', scopes: ['knowledge', 'editions'] },
      expected: 201,
    })
  ).token;
  const thread = async (historial, mensaje) => {
    const res = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'probar_respuesta_asistente', arguments: { cursoId: 'aves', historial, mensaje } },
      }),
    });
    const { result } = await res.json();
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text).turnos.at(-1);
  };
  const count = (text, re) => (String(text).match(re) || []).length;

  // ---- sesiones y días: el horario una sola vez
  const dias = await sim('cuantas sesiones son y que dias?');
  assert.equal(count(dias.reply, /Horario/g), 1, dias.reply);
  assert.equal(count(dias.reply, /^• /gm), 4, 'cuatro sesiones, una vez: ' + dias.reply);
  const dura = await sim('cuanto dura el curso?');
  assert.match(dura.reply, /Horario/, '«¿cuánto dura?» sigue con su horario: ' + dura.reply);

  // ---- dos personas: precio por persona y la suma, con el descuento desde 3
  for (const frase of ['cuanto me sale para 2 personas?', 'mi esposo tambien quiere, cuanto seria por los dos?']) {
    const r = await sim(frase);
    assert.match(r.reply, /Para 2 personas/, frase + ': ' + r.reason);
    assert.match(r.reply, /\$758\.00/, frase + ': la suma de los dos: ' + r.reply);
    assert.doesNotMatch(r.reply, /Dime cuántas personas/, frase + ': ya dijo cuántas');
    assert.match(r.reply, /3 o más personas/, frase + ': el descuento desde 3: ' + r.reply);
    assert.ok(!r.handoff, frase + ': no pasa a una persona');
  }
  assert.equal(
    (await sim('mi esposo tambien quiere, cuanto seria por los dos?')).task?.kind,
    'group',
    'aviso por dentro',
  );
  assert.ok(!(await sim('cuanto me sale para 2 personas?')).task, 'sólo pregunta: sin aviso');
  // lo que se les invita a escribir llega al equipo para armar los dos lugares
  const ambos = await sim('Queremos inscribirnos los dos');
  assert.equal(ambos.task?.kind, 'group', ambos.reason);
  const tres = await sim('somos 3, hay descuento?');
  assert.match(tres.reply, /10 % de descuento/, '«somos 3» sigue con el descuento: ' + tres.reason);
  const precio = await sim('cuanto cuesta?');
  assert.doesNotMatch(precio.reply, /Para 2 personas/, '«¿cuánto cuesta?» sigue igual');

  // ---- en dólares: la moneda y cómo se paga desde fuera
  const dolares = await sim('cuanto cuesta en dolares?');
  assert.match(dolares.reply, /pesos mexicanos/, dolares.reply);
  assert.match(dolares.reply, /PayPal/, dolares.reply);
  assert.doesNotMatch(precio.reply, /pesos mexicanos/, 'sin moneda en la pregunta no se agrega');

  // ---- cambio de curso: la ficha del nuevo, sin IA (con la IA encendida, como en producción)
  db.prepare(
    "INSERT INTO reply_settings(brand_id,mode,provider_enabled,max_unknown,revision,updated_at) VALUES('globalvet','suggest',1,2,1,?) ON CONFLICT(brand_id) DO UPDATE SET mode='suggest',provider_enabled=1",
  ).run(now);
  const cambio = await thread(['cuanto cuesta?'], 'me equivoque de curso, yo queria el de dermatologia');
  assert.match(cambio.respuesta, /dermatología veterinaria/i, JSON.stringify(cambio));
  assert.notEqual(cambio.estado, 'requiere_ia', JSON.stringify(cambio));

  // ---- el flyer a media plática: sin volver a saludar
  const flyer = await thread(['cuanto cuesta?'], 'me mandas el flyer?');
  assert.doesNotMatch(flyer.respuesta, /^Hola/, flyer.respuesta);
  assert.match(flyer.respuesta, /plan sanitario para aves/i, flyer.respuesta);
  const hola = await sim('hola');
  assert.match(hola.reply, /^Hola/, 'el primer saludo sigue saludando');

  // ---- dónde veo las grabaciones: sin «Sí.» suelto
  const donde = await sim('donde veo las grabaciones?');
  assert.doesNotMatch(donde.reply, /^Sí[.,!]/, donde.reply);
  const graba = await sim('si no puedo asistir, queda grabado?');
  assert.match(graba.reply, /^Sí/, '«¿queda grabado?» sigue con su «Sí.»: ' + graba.reply);
});

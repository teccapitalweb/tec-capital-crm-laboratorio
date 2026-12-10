import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { hmacHex } from '../server/connectors.mjs';
import { pickArea } from '../server/lib/course-areas.mjs';
import { areaDescription, areaEmoji, areaMenuRows, areaTitle } from '../public/kit/shared/area-menu.js';
import { assertSchemaCurrent } from './helpers/schema.mjs';

// Menú por áreas y carrusel (docs/PLAN_CARRUSEL_POR_AREA.md): en un número que atiende toda la marca, con áreas de cursos,
// «Hola» recibe «¿Qué área te interesa?» como lista para tocar; al tocar un área llegan sus cursos como carrusel con el
// flyer de cada uno (lista si Meta lo rechaza); «Ver curso» elige el curso y recibe la ficha.
const TOKEN = 'EAAprueba0000000000000000000000token',
  SECRET = 'app-secret-prueba',
  NUMBER = '109000000000001';

test('lista de áreas: emoji por nombre, descripción en 72 letras y sin emojis si la marca no los usa', () => {
  assert.equal(areaEmoji('Mascotas'), '🐶');
  assert.equal(areaEmoji('Bovinos y granja'), '🐄');
  assert.equal(areaEmoji('Reptiles y exóticos'), '🦎');
  assert.equal(areaEmoji('Laboratorio'), '🧪');
  assert.equal(areaEmoji('Otros cursos'), '📚');
  assert.equal(areaEmoji('Cosas raras'), '🎓');
  // si con el emoji no cabe en 24 letras, va sin él
  assert.equal(areaTitle('Abcdefghijklmnopqrstuvwx'), 'Abcdefghijklmnopqrstuvwx');
  assert.equal(areaTitle('Mascotas', false), 'Mascotas');
  const long = Array.from({ length: 8 }, (_, i) => 'Curso número ' + (i + 1) + ' con nombre larguísimo');
  const d = areaDescription(long);
  assert.ok(d.length <= 72, d);
  assert.match(d, /^8 cursos · Curso número 1, .* y más$/);
  assert.equal(
    areaDescription(['Estrés en reptiles', 'Medicina clínica en exóticos']),
    '2 cursos · Estrés, Medicina clínica',
  );
  // con el próximo inicio del área, la descripción dice cuándo arranca (maqueta del 10 dic 2026)
  assert.equal(areaDescription(['A', 'B'], '14 dic'), '2 cursos · el próximo inicia el 14 dic');
  assert.equal(areaDescription(['A'], '14 dic'), '1 curso · inicia el 14 dic');
  const off = areaMenuRows([{ name: 'Mascotas', titles: ['A'] }], 3, { emojis: false });
  assert.deepEqual(
    off.rows.map(r => r.title),
    ['Mascotas', 'Ver los 3 cursos'],
  );
  assert.equal(off.header, '');
  assert.deepEqual(
    [off.button, off.section, off.footer],
    ['Elegir área', 'Elige tu área', 'Escríbeme tu duda cuando quieras'],
  );
  const on = areaMenuRows([{ name: 'Mascotas', titles: ['A'] }], 18, { brandName: 'GlobalVet' });
  assert.deepEqual(on.rows.at(-1), {
    id: 'area:all',
    title: '🎓 Ver los 18 cursos',
    description: 'Todo el catálogo de GlobalVet',
  });
  assert.equal(on.header, '🎓 Cursos de GlobalVet');
});

test('elegir el área: por renglón tocado, número, nombre o «ver todos»', () => {
  const groups = [
    { name: 'Laboratorio', courses: [{ id: 'a' }, { id: 'b' }] },
    { name: 'Aves y granja', courses: [{ id: 'c' }] },
    { name: 'Mascotas', courses: [{ id: 'd' }] },
  ];
  const shown = groups.map(g => g.name);
  assert.equal(pickArea(groups, shown, 'Laboratorio', 'area:1')?.name, 'Laboratorio');
  assert.equal(pickArea(groups, shown, 'Ver todos', 'area:all'), 'all');
  assert.equal(pickArea(groups, shown, '2')?.name, 'Aves y granja');
  assert.equal(pickArea(groups, shown, 'el tercero')?.name, 'Mascotas');
  assert.equal(pickArea(groups, shown, '4'), 'all', 'el renglón después de las áreas es «Ver todos»');
  assert.equal(pickArea(groups, shown, '5'), null);
  assert.equal(pickArea(groups, shown, 'mascotas')?.name, 'Mascotas');
  assert.equal(pickArea(groups, shown, 'el de aves')?.name, 'Aves y granja');
  assert.equal(pickArea(groups, shown, 'ver todos'), 'all');
  assert.equal(pickArea(groups, shown, '¿cuánto cuesta?'), null);
  assert.equal(pickArea(groups, shown, 'hola'), null);
  assert.equal(pickArea(null, shown, '1'), null);
});

test('menú por áreas: lista de áreas, carrusel con los flyers, «Ver curso» elige y plan B en lista', async t => {
  const sent = [];
  let n = 0,
    refuseCarousel = false;
  const stub = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x'),
        send = (status, data) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(data));
        };
      let x;
      if ((x = u.pathname.match(/^\/v25\.0\/(\d+)\/messages$/)) && req.method === 'POST') {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (refuseCarousel && body.interactive?.type === 'carousel')
          return send(400, { error: { code: 131009, message: 'Parameter value is not valid' } });
        sent.push({
          body,
          from: x[1],
          to: body.to,
          text: body.text?.body || body.interactive?.body?.text || body.image?.caption || '',
        });
        return send(200, { messages: [{ id: 'wamid.out' + ++n }] });
      }
      if (u.pathname.endsWith('/media')) return send(200, { id: 'media-' + ++n });
      send(404, { error: { code: 100, message: 'ruta desconocida' } });
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  // Anthropic de mentira: guarda lo que recibe y cita una entrada del conocimiento recibido
  const prompts = [];
  const ai = createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      prompts.push(raw);
      const body = JSON.parse(raw),
        id = (String(body.system).match(/\[([0-9a-f-]{36})\] P:/) || [])[1];
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_' + prompts.length,
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                answer: 'Sí: el curso es en línea, así que puedes tomarlo desde cualquier lugar.',
                used_ids: [id],
                confidence: 0.9,
              }),
            },
          ],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 300, output_tokens: 60 },
        }),
      );
    });
  });
  await new Promise(r => ai.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => ai.close(r)));
  const dir = await mkdtemp(join(tmpdir(), 'crm-wa-multi-')),
    code = randomUUID(),
    password = 'Password-multi-2026!';
  let logs = '',
    db = null;
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dir,
      ADMIN_INVITE_CODE: code,
      APP_ORIGIN: '',
      NODE_ENV: 'test',
      AI_PROVIDER: 'claude',
      ANTHROPIC_API_KEY: 'sk-ant-prueba-local',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + ai.address().port,
      AI_MONTHLY_CALL_LIMIT: '50',
      AI_MONTHLY_TOKEN_LIMIT: '',
      CHANNEL_CONNECTOR: 'meta',
      META_ACCESS_TOKEN: TOKEN,
      META_APP_SECRET: SECRET,
      META_VERIFY_TOKEN: 'verifica-123',
      META_PHONE_NUMBER_ID: NUMBER,
      META_GRAPH_URL: 'http://127.0.0.1:' + stub.address().port,
      META_GRAPH_VERSION: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(logs)), 10000);
    server.stderr.on('data', b => (logs += b));
    server.stdout.on('data', b => {
      const m = String(b).match(/http:\/\/127.0.0.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    server.once('exit', () => {
      clearTimeout(timer);
      reject(Error(logs));
    });
  });
  t.after(async () => {
    try {
      db?.close();
    } catch {}
    if (server.exitCode === null)
      await new Promise(r => {
        server.once('exit', r);
        server.kill();
      });
    await new Promise(r => stub.close(r));
    await rm(dir, { recursive: true, force: true });
  });
  async function call(path, cookie = '', body, method = body === undefined ? 'GET' : 'POST', expected = 200) {
    const r = await fetch(origin + path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, expected, path + ': ' + JSON.stringify(result));
    return { ...result, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const admin = await call('/api/auth/register', '', {
    username: 'admin',
    name: 'Administración',
    password,
    inviteCode: code,
  });
  db = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  assertSchemaCurrent(db);
  const courses = db
    .prepare("SELECT id,title FROM courses WHERE brand_id='globalvet' AND active=1 ORDER BY title")
    .all();
  assert.ok(courses.length >= 2, 'la marca de prueba tiene varios cursos');
  // una persona escribe por WhatsApp (webhook firmado, como lo manda Meta); devuelve la decisión del asistente, su respuesta y la conversación
  let wid = 0;
  const say = async (wa, text, { referral, to = NUMBER, tap = null } = {}) => {
    const id = 'wamid.in' + ++wid,
      raw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: to },
                  contacts: [{ wa_id: wa, profile: { name: 'Persona ' + wa.slice(-2) } }],
                  messages: [
                    {
                      id,
                      from: wa,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      ...(tap
                        ? {
                            type: 'interactive',
                            interactive: { type: tap.kind, [tap.kind]: { id: tap.id, title: text } },
                          }
                        : { type: 'text', text: { body: text } }),
                      ...(referral ? { referral } : {}),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
    const r = await fetch(origin + '/api/webhooks/channel/meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + hmacHex(SECRET, raw) },
      body: raw,
    });
    assert.equal(r.status, 200, await r.text());
    for (let i = 0; i < 80; i++) {
      await sleep(120);
      const m = db.prepare('SELECT id,conversation_id FROM messages WHERE client_ref=?').get('meta:' + id),
        log = m && db.prepare('SELECT * FROM reply_log WHERE trigger_message_id=?').get(m.id);
      if (log) {
        const reply = log.reply_message_id
          ? db.prepare('SELECT text FROM messages WHERE id=?').get(log.reply_message_id).text
          : '';
        return {
          log,
          text: reply,
          conv: {
            ...db
              .prepare('SELECT id,course_id,course_pending,bot_enabled,status,referral FROM conversations WHERE id=?')
              .get(m.conversation_id),
          },
        };
      }
    }
    assert.fail('sin respuesta a «' + text + '»\n' + logs);
  };
  const outbox = to => sent.filter(x => x.to === to);
  const waitSent = async (to, count) => {
    for (let i = 0; i < 60 && outbox(to).length < count; i++) await sleep(100);
    return outbox(to);
  };

  // Dos cursos más de la marca de prueba, cada uno con su edición publicada y su flyer aprobado (un PNG de verdad en la
  // biblioteca, para que el carrusel lo suba a Meta).
  const now = Date.now(),
    day = 86400000;
  await mkdir(join(dir, 'library'), { recursive: true });
  for (const [id, title] of [
    ['lab1', 'Laboratorio clínico veterinario'],
    ['lab2', 'Citología veterinaria'],
  ]) {
    db.prepare(
      "INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,'globalvet',?,90000,'','Temario de prueba','Hola {{nombre}}',?)",
    ).run(id, title, now);
    db.prepare(
      "INSERT INTO editions(id,brand_id,course_id,name,starts_at,ends_at,timezone,modality,price_cents,currency,status,created_at,updated_at) VALUES(?,'globalvet',?,'Grupo de prueba',?,?,'America/Mexico_City','online',90000,'MXN','published',?,?)",
    ).run('ed-' + id, id, now + 9 * day, now + 12 * day, now, now);
    await copyFile(join('public', 'flyers', 'globalvet-aves-v1.png'), join(dir, 'library', id + '.png'));
    db.prepare(
      "INSERT INTO library_files(id,brand_id,filename,mime,size,storage_name,created_at) VALUES(?,'globalvet',?,'image/png',10,?,?)",
    ).run('file-' + id, id + '.png', id + '.png', now);
    db.prepare(
      "INSERT INTO flyers(id,brand_id,course_id,edition_id,file_id,title,channel,status,binding,created_at,updated_at) VALUES(?,'globalvet',?,?,?,'Flyer','all','approved',?,?,?)",
    ).run(
      'fl-' + id,
      id,
      'ed-' + id,
      'file-' + id,
      JSON.stringify({ course: 1, edition: 1, promotion: null }),
      now,
      now,
    );
  }
  let num = (
    await call(
      '/api/whatsapp/numbers/' + NUMBER,
      admin.cookie,
      { brandId: 'globalvet', courseId: 'aves', multi: true, expectedRevision: 0 },
      'PUT',
    )
  ).number;
  assert.equal(num.multi, true);

  // 0) sin áreas, el saludo es la lista de todos los cursos de siempre
  const plain = await say('5215522220000', 'Hola');
  assert.equal(plain.log.intent, 'choose_course');
  assert.match(plain.text, /¿Sobre qué curso te gustaría información\?/);

  // la pantalla «Áreas de cursos» guarda el área de cada curso (sólo administración, con la versión vigente)
  let view = await call('/api/course-areas', admin.cookie);
  let gv = view.brands.find(b => b.brandId === 'globalvet');
  assert.equal(gv.menu, null, 'sin áreas no hay menú');
  assert.ok(gv.courses.find(k => k.id === 'lab1').flyer, 'el flyer aprobado puede ir en el carrusel');
  await call(
    '/api/course-areas/globalvet',
    admin.cookie,
    { areas: { lab1: 'Laboratorio' }, expectedVersion: 'otra' },
    'PUT',
    409,
  );
  await call(
    '/api/course-areas/globalvet',
    admin.cookie,
    { areas: { lab1: 'Un nombre de área demasiado largo' }, expectedVersion: gv.version },
    'PUT',
    400,
  );
  gv = (
    await call(
      '/api/course-areas/globalvet',
      admin.cookie,
      {
        areas: { lab1: 'Laboratorio', lab2: ' Laboratorio ', aves: 'Aves y granja', nutricion: 'Mascotas' },
        expectedVersion: gv.version,
      },
      'PUT',
    )
  ).brand;
  assert.deepEqual(
    gv.menu.map(g => [g.name, g.courses.length, g.carousel]),
    [
      ['Laboratorio', 2, true],
      ['Aves y granja', 1, false],
      ['Mascotas', 1, false],
    ],
  );
  assert.equal(
    db.prepare("SELECT area FROM course_areas WHERE course_id='lab2'").get().area,
    'Laboratorio',
    'sin espacios de más',
  );

  // Imagen de bienvenida (sólo administración, con la versión vigente, una imagen JPG o PNG de la marca)
  assert.equal(gv.welcome.fileId, null);
  assert.ok(
    gv.welcomeChoices.some(f => f.id === 'file-lab1'),
    'las imágenes de la marca se pueden elegir',
  );
  await call(
    '/api/course-areas/globalvet/welcome-image',
    admin.cookie,
    { fileId: 'file-lab1', expectedVersion: 'otra' },
    'PUT',
    409,
  );
  db.prepare(
    "INSERT INTO library_files(id,brand_id,filename,mime,size,storage_name,created_at) VALUES('file-pdf','globalvet','temario.pdf','application/pdf',10,'temario.pdf',?)",
  ).run(now);
  await call(
    '/api/course-areas/globalvet/welcome-image',
    admin.cookie,
    { fileId: 'file-pdf', expectedVersion: gv.welcome.version },
    'PUT',
    400,
  );
  gv = (
    await call(
      '/api/course-areas/globalvet/welcome-image',
      admin.cookie,
      { fileId: 'file-lab1', expectedVersion: gv.welcome.version },
      'PUT',
    )
  ).brand;
  assert.equal(gv.welcome.fileId, 'file-lab1');
  assert.equal(gv.welcome.url, '/api/library/files/file-lab1');

  // 1) «Hola» recibe la imagen de bienvenida y luego las áreas: en el CRM numeradas; en WhatsApp, lista para tocar
  const wa = '5215522220001';
  const a = await say(wa, 'Hola');
  assert.equal(a.log.intent, 'choose_area');
  assert.equal(a.conv.course_pending, 1);
  assert.match(a.text, /¿Qué área te interesa\?/);
  assert.match(
    a.text,
    /1\. Laboratorio \(2 cursos\)\n2\. Aves y granja \(1 curso\)\n3\. Mascotas \(1 curso\)\n4\. Ver todos los cursos \(4\)/,
  );
  let out = await waitSent(wa, 2);
  assert.equal(out.length, 2, 'la imagen y la lista');
  assert.equal(out[0].body.type, 'image', 'la imagen de bienvenida sale primero');
  assert.equal(out[0].body.image.caption, undefined, 'la imagen va sola, sin texto');
  const menu = out.at(-1).body.interactive;
  assert.equal(menu.type, 'list');
  // cada área dice cuándo inicia su próximo curso si su apertura tiene fecha por venir; si no, los cursos que caben
  const rows = menu.action.sections[0].rows;
  assert.deepEqual(
    rows.map(r => [r.id, r.title]),
    [
      ['area:1', '🧪 Laboratorio'],
      ['area:2', '🐔 Aves y granja'],
      ['area:3', '🐶 Mascotas'],
      ['area:all', '🎓 Ver los 4 cursos'],
    ],
  );
  assert.match(rows[0].description, /^2 cursos · (el próximo inicia el \d{1,2} \p{L}{3}|Citología veterinaria, .+)$/u);
  assert.equal(rows[3].description, 'Todo el catálogo de GlobalVet');
  assert.equal(menu.action.sections[0].title, 'Elige tu área');
  assert.equal(menu.action.button, 'Elegir área');
  assert.deepEqual(menu.footer, { text: 'Escríbeme tu duda cuando quieras' });
  assert.deepEqual(menu.header, { type: 'text', text: '🎓 Cursos de GlobalVet' });
  assert.match(menu.body.text, /Qué gusto saludarte[\s\S]+👇 Toca \*Elegir área\* y te enseño sus cursos\.$/);
  assert.doesNotMatch(menu.body.text, /1\. /, 'la lista de WhatsApp no repite las opciones numeradas');

  // 2) toca «Laboratorio»: carrusel con un flyer por curso y «Ver curso»
  const b = await say(wa, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  assert.equal(b.log.intent, 'choose_course');
  assert.match(b.log.reason, /como carrusel/);
  assert.match(b.text, /En \*Laboratorio\* tenemos 2 cursos/);
  assert.match(b.text, /1\. Citología veterinaria\n2\. Laboratorio clínico veterinario/);
  out = await waitSent(wa, 3);
  const carousel = out.at(-1).body.interactive;
  assert.equal(carousel.type, 'carousel');
  assert.match(carousel.body.text, /Desliza/);
  assert.equal(carousel.action.cards.length, 2);
  for (const [i, card] of carousel.action.cards.entries()) {
    assert.equal(card.card_index, i);
    assert.match(card.header.image.id, /^media-/, 'la imagen se subió a Meta');
    assert.ok(card.body.text.length <= 160);
    assert.equal(card.action.buttons[0].quick_reply.title, 'Ver curso');
  }
  assert.deepEqual(
    carousel.action.cards.map(c => c.action.buttons[0].quick_reply.id),
    ['course:lab2', 'course:lab1'],
  );
  assert.match(carousel.action.cards[0].body.text, /\*Citología veterinaria\*\n📅 Inicia el /);

  // 3) «Ver curso» elige ese curso y recibe su ficha (aunque «Ver curso» se parezca a «ver cursos»)
  const c = await say(wa, 'Ver curso', { tap: { kind: 'button_reply', id: 'course:lab1' } });
  assert.equal(c.conv.course_id, 'lab1');
  assert.equal(c.conv.course_pending, 0);
  assert.match(c.log.reason, /^Eligió el curso «Laboratorio clínico veterinario»/);
  assert.match(c.text, /laboratorio clínico veterinario/i);
  assert.match(c.text, /(• |📅 )Inicio: /);
  // volver a tocar el área en la lista de áreas anterior (ya no es el último mensaje) vuelve a dar su carrusel, no
  // una búsqueda por la palabra del área (lo que pasó en WhatsApp real el 10 dic 2026)
  const again = await say(wa, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  assert.match(again.log.reason, /^Eligió el área «Laboratorio»/);
  assert.equal(out.at(-1).body.interactive.type, 'carousel');
  assert.equal(out.at(-1).body.interactive.action.cards.length, 2);
  // escribir el nombre del área sin la lista a la vista no se toma como elegir área
  const typed = await say(wa, 'Laboratorio');
  assert.doesNotMatch(typed.log.reason || '', /^Eligió el área/);
  // otro «Hola» de quien ya recibió la imagen hoy no la vuelve a recibir
  const before = outbox(wa).filter(x => x.body.type === 'image').length;
  await say(wa, 'Hola');
  await sleep(300);
  assert.equal(before, 1);
  assert.equal(outbox(wa).filter(x => x.body.type === 'image').length, 1);
  // tampoco en un saludo nuevo con el menú de áreas otra vez (quien escribe «HOLA» tras el carrusel)
  const wi = '5215522220010';
  await say(wi, 'Hola');
  await say(wi, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  const hiAgain = await say(wi, 'HOLA');
  assert.equal(hiAgain.log.intent, 'choose_area');
  await waitSent(wi, 4);
  await sleep(300);
  assert.equal(outbox(wi).filter(x => x.body.type === 'image').length, 1, 'la imagen sale una vez al día');
  // quitar la imagen: el saludo vuelve a salir solo
  gv = (
    await call(
      '/api/course-areas/globalvet/welcome-image',
      admin.cookie,
      { fileId: null, expectedVersion: gv.welcome.version },
      'PUT',
    )
  ).brand;
  assert.equal(gv.welcome.fileId, null);

  // «HOLA» después del carrusel y de un mensaje que no se entendió vuelve a dar el menú de áreas con la bienvenida,
  // no pasa a una persona (lo que pasó en WhatsApp real el 10 dic 2026)
  const wh = '5215522220009';
  await say(wh, 'Hola');
  await say(wh, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  await say(wh, 'xyz');
  const hi = await say(wh, 'HOLA');
  assert.equal(hi.log.action, 'replied');
  assert.equal(hi.log.intent, 'choose_area');
  assert.match(hi.text, /^¡Hola(, \p{L}+)?! 👋 Qué gusto saludarte\.\n\nSoy el asistente de \*GlobalVet\*/u);

  // 4) un área de un solo curso lo elige directo; escribir el nombre también sirve
  const wb = '5215522220002';
  await say(wb, 'Hola');
  const d = await say(wb, 'mascotas');
  assert.equal(d.conv.course_id, 'nutricion');
  assert.match(d.text, /(• |📅 )Inicio: /);

  // 5) «Ver todos» (por número) da la lista completa sin volver a saludar; un número de esa lista elige el curso
  const wc = '5215522220003';
  await say(wc, 'Hola');
  const e = await say(wc, '4');
  assert.equal(e.log.intent, 'choose_course');
  assert.doesNotMatch(e.text, /¡Hola!/);
  assert.match(e.text, /¿Sobre qué curso te gustaría información\?/);
  const line = e.text.split('\n').find(l => l.endsWith('Citología veterinaria'));
  const f = await say(wc, line.split('.')[0]);
  assert.equal(f.conv.course_id, 'lab2');

  // 6) algo que no es un área: vuelve a preguntar el área; la segunda vez también (nunca pasa a una persona) y al
  // equipo le llega un aviso por dentro (docs/PLAN_IA_SIEMPRE_VENDE.md)
  const wd = '5215522220004';
  await say(wd, 'Hola');
  const g = await say(wd, 'no sé');
  assert.equal(g.log.intent, 'choose_area');
  assert.match(g.text, /necesito saber qué área te interesa/);
  const h = await say(wd, 'mmm');
  assert.equal(h.log.action, 'replied');
  assert.equal(h.log.intent, 'choose_area');
  assert.doesNotMatch(h.text, /asesor|una persona/);
  // equivocarse una vez y después elegir bien el área no pasa a una persona
  const wg = '5215522220007';
  await say(wg, 'Hola');
  await say(wg, 'no sé');
  const ok = await say(wg, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  assert.equal(ok.log.action, 'replied');
  assert.match(ok.text, /En \*Laboratorio\* tenemos 2 cursos/);

  // 7) si Meta rechaza el carrusel, sale una vez la lista de esos cursos para tocar
  refuseCarousel = true;
  const we = '5215522220005';
  await say(we, 'Hola');
  await say(we, '1');
  out = await waitSent(we, 2);
  const planB = out.at(-1).body.interactive;
  assert.equal(planB.type, 'list');
  assert.deepEqual(
    planB.action.sections[0].rows.map(r => r.id),
    ['course:lab2', 'course:lab1'],
  );
  refuseCarousel = false;

  // 8) a un curso le falta su flyer aprobado: el área sale como lista, no como carrusel
  db.prepare("UPDATE flyers SET status='archived' WHERE id='fl-lab2'").run();
  const wf = '5215522220006';
  await say(wf, 'Hola');
  const k = await say(wf, 'Laboratorio', { tap: { kind: 'list_reply', id: 'area:1' } });
  assert.match(k.log.reason, /como lista para tocar/);
  out = await waitSent(wf, 2);
  assert.equal(out.at(-1).body.interactive.type, 'list');
  view = await call('/api/course-areas', admin.cookie);
  assert.equal(view.brands.find(x => x.brandId === 'globalvet').menu[0].carousel, false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startServer } from './helpers/server.mjs';
import { call, openDb, PASSWORD, registerAdmin, until } from './helpers/crm.mjs';

// Foto del catálogo del 3 dic. Fechas relativas, alumnos, grupos y pagos exclusivamente de prueba.
const courses = [
  ['Citología veterinaria', 550],
  ['Dermatología veterinaria', 650],
  ['Etología práctica para mascotas', 500],
  ['Manejo clínico en ganado bovino', 550],
  ['Medicina clínica en animales no convencionales', 650],
  ['Parvovirus canino', 550],
  ['Vómito y diarrea en perros y gatos', 550],
];
const body = 'Hola {{nombre}}, tu grupo de {{curso}} · {{edicion}} es {{grupo}}. Pedido {{pedido}}.';
test('GlobalVet: de la primera pregunta al acceso de la edición pagada, sin servicios externos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gv-sale-')),
    code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '' } });
  const db = openDb(dir);
  t.after(async () => {
    await server.stop();
    db.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const admin = await registerAdmin(server.origin, code);
  const api = (path, body, cookie = admin, expected = 200, method) =>
    call(server.origin, path, { body, cookie, expected, method });
  await api(
    '/api/payments/brands/globalvet',
    { enabled: true, linkHours: 48, expectedRevision: 0 },
    admin,
    200,
    'PATCH',
  );
  const now = Date.now(),
    day = 86400000;
  async function setup(i, title, price) {
    const id = 'gv' + i,
      e = 'ed-' + id,
      link = 'https://grupo.example.test/' + e;
    db.prepare(
      "INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,'globalvet',?,?,'','Temario de prueba','Hola {{nombre}}',?)",
    ).run(id, title, price * 100, now);
    db.prepare(
      "INSERT INTO editions(id,brand_id,course_id,name,starts_at,ends_at,timezone,modality,price_cents,currency,status,created_at,updated_at) VALUES(?,'globalvet',?,'Grupo de prueba',?,?,'America/Mexico_City','online',?,'MXN','published',?,?)",
    ).run(e, id, now + 7 * day, now + 12 * day, price * 100, now, now);
    const group = url => db.prepare('UPDATE editions SET group_url=? WHERE id=?').run(url, e);
    const path = '/api/course-access/editions/' + e;
    const configure = (enabled, expectedRevision, expected = 200) =>
      api(path, { enabled, onTestPayment: true, body, expectedRevision }, admin, expected, 'PUT');
    const student = (
      await api('/api/auth/register', { username: 'alumno' + i, name: 'Alumno ' + i, password: PASSWORD })
    ).cookie;
    const chat =
      '/api/conversations/' +
      (await api('/api/conversations', { courseId: id, editionId: e, channel: 'whatsapp' }, student)).conversation.id;
    const cid = chat.split('/').at(-1);
    const messages = () =>
      db
        .prepare("SELECT text FROM messages WHERE conversation_id=? AND sender_kind='automation' ORDER BY seq")
        .all(cid)
        .map(x => x.text);
    const ask = async text => {
      const n = messages().length;
      await api(chat + '/messages', { text, clientRef: randomUUID() }, student, 201);
      await until(() => messages().length > n, text, { logs: server.logs });
      return messages().at(-1);
    };
    const order = async () => {
      const quote = await ask('¿Cuánto cuesta el curso?');
      assert.ok(quote.includes(title) && quote.includes('$' + price + '.00'), quote);
      const first = await ask('Quiero inscribirme');
      const repeated = await ask('Quiero inscribirme');
      const links = text => text.match(/\/\?pay=[\w-]+/g) || [];
      assert.equal(links(first).length, 1);
      assert.deepEqual(links(repeated), links(first));
      const orders = db.prepare('SELECT * FROM orders WHERE conversation_id=?').all(cid);
      assert.equal(orders.length, 1);
      const o = orders[0];
      assert.equal(o.edition_id, e);
      assert.equal(o.amount_cents, price * 100);
      assert.equal(o.status, 'pending');
      assert.equal(deliveries().length, 0);
      assert.ok(!messages().join('').includes(link));
      return o;
    };
    const deliveries = () =>
      db.prepare('SELECT * FROM course_access_deliveries WHERE conversation_id=? ORDER BY created_at,rowid').all(cid);
    const pay = async o => {
      await api('/api/payments/orders/' + o.id + '/pay', { method: 'card' }, student);
      await until(() => deliveries().length, 'registro de acceso', { logs: server.logs });
      assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(o.id).status, 'paid');
      assert.equal(
        db.prepare("SELECT count(*) n FROM enrollments WHERE order_id=? AND status='enrolled'").get(o.id).n,
        1,
      );
    };
    return { group, path, configure, link, order, pay, deliveries, messages, cid, student, chat };
  }
  for (const [i, [title, price]] of courses.entries())
    await t.test(title, async () => {
      const x = await setup(i, title, price);
      x.group(x.link);
      await x.configure(true, 0);
      const o = await x.order();
      await x.pay(o);
      await api('/api/payments/orders/' + o.id + '/pay', { method: 'card' }, x.student, 409);
      const inbox = (await api(x.chat + '/messages', undefined, x.student)).messages;
      const delivered = inbox.filter(m => m.text?.includes('grupo.example.test'));
      assert.equal(delivered.length, 1);
      const text = delivered[0].text;
      for (const bit of [title, x.link, o.reference]) assert.ok(text.includes(bit), text);
      assert.doesNotMatch(text, /\{\{|Por confirmar/);
      assert.equal(x.deliveries().length, 1);
      assert.equal(x.deliveries()[0].status, 'sent');
    });
  await t.test(
    'grupo retirado después de preparar la venta: pago intacto, acceso pendiente y recuperación única',
    async () => {
      const x = await setup(8, 'Cuidados felinos', 590);
      await x.configure(true, 0, 400);
      x.group(x.link);
      await x.configure(true, 0);
      const o = await x.order();
      x.group('');
      await x.pay(o);
      assert.equal(x.deliveries()[0].status, 'skipped');
      assert.equal(x.deliveries()[0].reason, 'incomplete');
      assert.doesNotMatch(x.messages().join('\n'), /Enseguida te mando por aquí tus accesos|tu grupo de/);
      const sale = await api('/api/course-access/conversations/' + x.cid);
      assert.equal(sale.access.canSend, false);
      assert.equal(sale.access.sent, false);
      assert.equal(sale.access.state, 'incomplete');
      const attention = async () => (await api('/api/que-toca/conversations/' + x.cid)).item?.kind;
      assert.equal(await attention(), 'access');
      assert.match(sale.access.problem, /enlace de grupo/);
      const ready = (await api('/api/readiness')).brands
        .find(b => b.id === 'globalvet')
        .steps.find(s => s.id === 'course-access');
      assert.equal(ready.done, false);
      assert.match(ready.detail, /Cuidados felinos/);
      const send = '/api/course-access/enrollments/' + sale.enrollment.id + '/send';
      await api(send, { clientRef: randomUUID() }, admin, 409);
      await api(x.path + '/send-pending', { clientRef: randomUUID() }, admin, 409);
      x.group(x.link);
      const batch = () => api(x.path + '/send-pending', { clientRef: randomUUID() });
      assert.equal((await batch()).sent, 1);
      assert.equal((await batch()).sent, 0);
      assert.notEqual(await attention(), 'access');
      assert.equal(x.messages().filter(m => m.includes(x.link)).length, 1);
    },
  );
  await t.test('borrador apagado y sin grupo: conserva el pago y bloquea un envío incompleto', async () => {
    const x = await setup(9, 'Nutrición equina', 520);
    await x.configure(false, 0);
    await x.pay(await x.order());
    assert.equal(x.deliveries()[0].reason, 'off');
    const sale = await api('/api/course-access/conversations/' + x.cid);
    assert.equal(sale.access.canSend, false);
    await api(
      '/api/course-access/enrollments/' + sale.enrollment.id + '/send',
      { clientRef: randomUUID() },
      admin,
      409,
    );
    assert.doesNotMatch(x.messages().join('\n'), /tu grupo de/);
  });
});

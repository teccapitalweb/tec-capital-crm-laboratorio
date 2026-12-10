import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ensureDefaultEdition } from '../server/catalogue-schema.mjs';
import { call, until, whatsappLab } from './helpers/crm.mjs';
import { metaInbound, metaText, NUMBER } from './helpers/fake-meta.mjs';

test('WhatsApp con pagos automáticos: el cambio de curso requiere una nueva cotización de estudiante', async t => {
  const lab = await whatsappLab(t, { AI_PROVIDER: '' });
  const { db, admin } = lab;
  const api = (path, body, expected = 200, method) =>
    call(lab.origin(), path, { cookie: admin, body, expected, method });
  for (const [id, title, price] of [
    ['cito', 'Citología veterinaria', 55000],
    ['derma', 'Dermatología veterinaria', 65000],
  ]) {
    db.prepare(
      'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(id, 'globalvet', title, price, 'Prueba', 'Temario', 'Bienvenido', Date.now());
    ensureDefaultEdition(db, db.prepare('SELECT * FROM courses WHERE id=?').get(id));
    const edition = db.prepare('SELECT id FROM editions WHERE course_id=?').get(id);
    db.prepare('UPDATE editions SET group_url=? WHERE id=?').run('https://grupo.example.test/' + id, edition.id);
    await api(
      '/api/course-access/editions/' + edition.id,
      { enabled: true, body: 'Tu acceso a {{curso}} es {{grupo}}. Pedido {{pedido}}.', expectedRevision: 0 },
      200,
      'PUT',
    );
  }
  const { entry } = await api(
    '/api/replies/knowledge',
    {
      brandId: 'globalvet',
      topic: 'general',
      question: '¿Hay descuento para estudiantes?',
      answer: 'Mándanos tu credencial y un asesor te confirma el precio de estudiante.',
    },
    201,
  );
  await api('/api/replies/knowledge/' + entry.id + '/approve', { expectedRevision: entry.revision });
  const number = db.prepare('SELECT revision FROM wa_numbers WHERE phone_number_id=?').get(NUMBER);
  await api(
    '/api/whatsapp/numbers/' + NUMBER,
    { brandId: 'globalvet', courseId: 'aves', multi: true, expectedRevision: number.revision },
    200,
    'PUT',
  );
  await api('/api/payments/brands/globalvet', { enabled: true, expectedRevision: 0 }, 200, 'PATCH');
  const brand = (await api('/api/automation')).brands.find(b => b.id === 'globalvet');
  await api('/api/automation/brands/globalvet', { enabled: true, expectedRevision: brand.revision }, 200, 'PATCH');
  const { rule } = await api(
    '/api/rules',
    {
      brandId: 'globalvet',
      title: 'Informar precio general',
      clientRef: randomUUID(),
      definition: {
        v: 1,
        trigger: { type: 'keyword', words: ['cambio de'], mode: 'contains' },
        actions: [{ type: 'send_text', text: 'El precio de lista es {{precio}}.' }],
      },
    },
    201,
  );
  await api('/api/rules/' + rule.id + '/activate', { expectedRevision: rule.revision });
  await api(
    '/api/coupons',
    { brandId: 'globalvet', courseId: 'derma', name: 'Tarifa de prueba', code: 'ALUMNO', kind: 'amount', value: 5000 },
    201,
  );
  const say = async (from, text) => {
    const id = 'wamid.' + randomUUID();
    await metaText(lab.origin(), from, id, text);
    return until(
      () =>
        db
          .prepare('SELECT r.* FROM reply_log r JOIN messages m ON m.id=r.trigger_message_id WHERE m.provider_ref=?')
          .get(id),
      text,
    );
  };
  for (const [from, change] of [
    ['15550100101', '¿Y el de Dermatología veterinaria?'],
    ['15550100104', 'Cambio de Citología veterinaria a Dermatología veterinaria.'],
    [
      '15550100102',
      'Mejor quiero el curso de Dermatología veterinaria. ¿En cuánto me queda con el descuento de estudiante?',
    ],
  ]) {
    const first = await say(from, 'Me interesa Citología veterinaria. ¿Hay descuento para estudiantes con credencial?');
    assert.match(first.reply_text, /credencial/);
    const cid = first.conversation_id;
    const base = '/api/conversations/' + cid;
    const response = await say(from, change);
    assert.equal(response.conversation_id, cid);
    // la IA sigue atendiendo y al equipo le llega la tarea de confirmar el precio por dentro (docs/PLAN_IA_SIEMPRE_VENDE.md)
    assert.equal(response.action, 'replied');
    assert.match(response.reply_text, /Dermatología veterinaria/);
    assert.match(response.reply_text, /Déjame confirmar tu precio de estudiante/);
    assert.doesNotMatch(response.reply_text, /asesor/);
    assert.doesNotMatch(response.reply_text, /\$|\?pay=|mándanos tu credencial/i);
    assert.match(response.reason, /Confirmar el precio de estudiante para Dermatología/);
    const state = db.prepare('SELECT course_id,status,bot_enabled FROM conversations WHERE id=?').get(cid);
    assert.equal(state.course_id, 'derma');
    assert.equal(state.status, 'open');
    assert.equal(state.bot_enabled, 1);
    assert.ok(
      db.prepare("SELECT 1 FROM notifications WHERE conversation_id=? AND kind='task'").get(cid),
      'aviso por dentro para confirmar el precio',
    );
    const followup = 'wamid.' + randomUUID();
    await metaText(lab.origin(), from, followup, '¿Y en cuánto me quedaría? Ya quiero pagar.');
    await until(() => lab.inboxRow(followup)?.state === 'done', 'seguimiento recibido mientras espera al asesor');
    assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE conversation_id=?').get(cid).n, 0);
    const ops = '/api/operations/conversations/' + cid;
    const { state: queue } = await api(ops);
    await api(ops + '/take', { expectedRevision: queue.revision, clientRef: randomUUID() });
    const quote = text => api(base + '/messages', { asAgent: true, text, clientRef: randomUUID() }, 201);
    const preview = () => api(base + '/orders/preview?coupon=ALUMNO');
    assert.match((await preview()).couponError, /total exacto/);
    await api(base + '/orders', {}, 409);
    await quote('Para Citología veterinaria, el precio de estudiante es de $600.');
    await quote('Te confirmo el descuento.');
    assert.match((await preview()).couponError, /total exacto/);
    await api(base + '/orders', { coupon: 'ALUMNO' }, 409);
    assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE conversation_id=?').get(cid).n, 0);
    await quote('Para Dermatología veterinaria, el precio de estudiante es de $600.');
    await api(base + '/orders', {}, 409);
    assert.equal((await preview()).couponError, null);
    const { order } = await api(base + '/orders', { coupon: 'ALUMNO' }, 201);
    assert.equal(order.course_id, 'derma');
    assert.equal(order.amount_cents, 60000);
    const links = () => lab.meta.sent.filter(m => m.to === from && m.text?.body?.includes('?pay='));
    await until(() => links().length, 'enlace enviado en el simulador');
    assert.equal(links().length, 1);
    // El mismo chat termina la compra por transferencia en el transporte local de prueba.
    const access = () =>
      lab.meta.sent.filter(m => !m.refused && m.to === from && m.text?.body?.includes('grupo.example.test'));
    assert.equal(access().length, 0);
    const media = from.slice(-7);
    lab.meta.media.set(media, {
      mime: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 Comprobante ficticio de 600 MXN ' + from),
    });
    const event = 'wamid.' + randomUUID();
    const proof = {
      type: 'document',
      document: {
        id: media,
        mime_type: 'application/pdf',
        filename: 'prueba.pdf',
        caption: 'Ya pagué, adjunto comprobante de transferencia',
      },
    };
    await metaInbound(lab.origin(), from, event, proof);
    const receipt = await until(
      () => db.prepare("SELECT id FROM receipts WHERE order_id=? AND status='pending'").get(order.id),
      'comprobante de Dermatología en revisión',
    );
    assert.equal(access().length, 0);
    await api('/api/payments/receipts/' + receipt.id + '/accept', { note: 'Validación de laboratorio' });
    await until(() => access().length, 'acceso en el transporte simulado');
    await metaInbound(lab.origin(), from, event, proof);
    assert.equal(access().length, 1);
    assert.match(access()[0].text.body, /Dermatología veterinaria.*grupo\.example\.test\/derma/);
    assert.doesNotMatch(access()[0].text.body, /Citología|\/cito/);
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM enrollments WHERE order_id=? AND edition_id=? AND status='enrolled'")
        .get(order.id, order.edition_id).n,
      1,
    );
    assert.equal(links().length, 1);
    assert.match(links()[0].text.body, /600\.00/);
  }
  const regular = '15550100103';
  await say(regular, 'Me interesa el curso de Citología veterinaria.');
  const normal = await say(regular, 'Mejor quiero el curso de Dermatología veterinaria.');
  assert.match(normal.reply_text, /650\.00/);
  assert.match(normal.reply_text, /\?pay=/);
});

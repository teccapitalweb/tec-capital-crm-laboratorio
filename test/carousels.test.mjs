import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';
import { ensureDefaultEdition } from '../server/catalogue-schema.mjs';

test('carruseles persistentes: marcas, revisión, descuento y cero efectos reales', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-carruseles-')),
    code = randomUUID();
  const server = await startServer({
    dir,
    env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '', CHANNEL_CONNECTOR: '', PAYMENT_CONNECTOR: '' },
  });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const cookie = await registerAdmin(server.origin, code);
  const key = await call(server.origin, '/api/integrations/keys', {
    cookie,
    body: { brandId: 'globalvet', name: 'Carrusel de prueba', scopes: ['config_drafts'] },
    expected: 201,
  });
  const foreign = await call(server.origin, '/api/integrations/keys', {
    cookie,
    body: { brandId: 'odonteck', name: 'Otra marca', scopes: ['config_drafts'] },
    expected: 201,
  });
  async function tool(name, args = {}, token = key.token) {
    const response = await fetch(server.origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = await response.json();
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  }
  for (const [id, title, brand, price] of [
    ['cito', 'Citología veterinaria', 'globalvet', 55000],
    ['derma', 'Dermatología veterinaria', 'globalvet', 65000],
    ['foreign', 'Curso ajeno', 'odonteck', 99900],
  ]) {
    db.prepare(
      'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(id, brand, title, price, 'Prueba', 'Temario', 'Bienvenido', Date.now());
    ensureDefaultEdition(db, db.prepare('SELECT * FROM courses WHERE id=?').get(id));
  }
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE brand_id='globalvet'").run();
  db.prepare(
    "INSERT INTO knowledge_entries(id,brand_id,topic,question,answer,status,created_at,updated_at) VALUES('discount-test','globalvet','general',?,?,'approved',?,?)",
  ).run(
    '¿Hay descuento para estudiantes?',
    'Sí, hay descuento para estudiantes con credencial. Un asesor confirmará el precio para tu curso.',
    Date.now(),
    Date.now(),
  );
  const cards = [
    { courseId: 'cito', editionId: 'edition-cito' },
    { courseId: 'derma', editionId: 'edition-derma' },
  ];
  const payload = {
    titulo: 'Tarjetas GlobalVet',
    mensaje: '¿Qué curso te interesa?',
    tarjetas: cards,
    clientRef: 'globalvet-carrusel-prueba-001',
  };
  const snapshot = () =>
    Object.fromEntries(
      [
        'users',
        'messages',
        'conversations',
        'reply_log',
        'orders',
        'coupons',
        'jobs',
        'wa_numbers',
        'flow_runs',
        'conversation_quote_scope',
        'course_access_deliveries',
      ].map(table => [table, db.prepare('SELECT COUNT(*) n FROM ' + table).get().n]),
    );
  const before = snapshot(),
    numbers = db.prepare('SELECT * FROM wa_numbers ORDER BY phone_number_id').all();
  const created = await tool('guardar_carrusel_borrador', payload);
  assert(created.item, JSON.stringify(created));
  assert.equal(created.item.status, 'draft');
  assert(created.item.cannotSend);
  assert(created.item.warnings.length > 0);
  const id = created.item.id;
  assert.equal((await tool('guardar_carrusel_borrador', payload)).item.id, id);
  assert((await tool('guardar_carrusel_borrador', payload)).duplicate);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM course_carousels').get().n, 1);
  assert(created.item.cards.every(c => c.imagePending && c.image === null));
  const addFlyer = (overrides = {}, library = {}) => {
    const fileId = randomUUID(),
      flyerId = randomUUID();
    const f = {
      brand: 'globalvet',
      course: 'cito',
      edition: 'edition-cito',
      channel: 'all',
      status: 'approved',
      binding: JSON.stringify({ course: 1, edition: 1, promotion: null }),
      updated: Date.now(),
      expires: null,
      ...overrides,
    };
    db.prepare(
      `INSERT INTO library_files(id,brand_id,filename,mime,size,storage_name,builtin_id,created_at)
      VALUES(?,?,?,?,?,?,?,?)`,
    ).run(
      fileId,
      library.brand || f.brand,
      'Flyer existente.png',
      library.mime || 'image/png',
      10,
      'existing.png',
      library.builtin || null,
      Date.now(),
    );
    db.prepare(
      `INSERT INTO flyers(id,brand_id,course_id,edition_id,file_id,title,channel,expires_at,status,binding,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      flyerId,
      f.brand,
      f.course,
      f.edition,
      fileId,
      'Flyer de prueba',
      f.channel,
      f.expires,
      f.status,
      f.binding,
      Date.now(),
      f.updated,
    );
    return { fileId, flyerId };
  };
  const validImage = addFlyer({ updated: 1 });
  const staleImage = addFlyer({ binding: '{}', updated: 2 });
  const expired = addFlyer({ expires: 1, updated: 3 });
  addFlyer({ status: 'archived' });
  const draftImage = addFlyer({ status: 'draft' });
  addFlyer({ channel: 'instagram' });
  addFlyer({}, { mime: 'application/pdf' });
  addFlyer({}, { builtin: 'globalvet-compania-v1' });
  addFlyer({}, { brand: 'odonteck' });
  addFlyer({ course: 'foreign', edition: 'edition-foreign', brand: 'odonteck' });
  // Even corrupted legacy associations must not borrow an image from another course/edition.
  addFlyer({ course: 'derma' });
  addFlyer({ edition: 'edition-derma' });
  const assetsBefore = db.prepare('SELECT * FROM library_files ORDER BY id').all();
  const flyersBefore = db.prepare('SELECT * FROM flyers ORDER BY id').all();
  const readCards = async () => (await tool('listar_carruseles')).items.find(x => x.id === id);
  const draftPreview = await readCards();
  assert.equal(draftPreview.cards[0].image.flyerId, draftImage.flyerId);
  assert.equal(draftPreview.cards[0].image.status, 'draft');
  assert.equal(draftPreview.cards[0].image.availability, 'Borrador');
  assert(draftPreview.cannotSend);
  assert(draftPreview.warnings.some(w => w.includes('Borrador. No está listo para enviar')));
  assert.deepEqual(db.prepare('SELECT * FROM library_files ORDER BY id').all(), assetsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM flyers ORDER BY id').all(), flyersBefore);
  db.prepare("UPDATE flyers SET status='archived' WHERE id=?").run(draftImage.flyerId);
  const flyersAfterDraft = db.prepare('SELECT * FROM flyers ORDER BY id').all();
  const withImages = await readCards();
  assert.equal(withImages.cards[0].image.flyerId, validImage.flyerId);
  assert.equal(withImages.cards[0].image.fileUrl, '/api/library/files/' + validImage.fileId);
  assert.equal(withImages.cards[0].imagePending, false);
  assert.equal(withImages.cards[1].image, null);
  assert.equal(withImages.status, 'draft');
  assert(withImages.cannotSend);
  await tool('guardar_carrusel_borrador', payload);
  await readCards();
  assert.deepEqual(db.prepare('SELECT * FROM library_files ORDER BY id').all(), assetsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM flyers ORDER BY id').all(), flyersAfterDraft);
  db.prepare("UPDATE flyers SET status='archived' WHERE id IN (?,?)").run(validImage.flyerId, expired.flyerId);
  const stale = await readCards();
  assert.equal(stale.cards[0].image.flyerId, staleImage.flyerId);
  assert.equal(stale.cards[0].image.availability, 'Requiere revisión');
  assert(stale.warnings.some(w => w.includes('No está listo para enviar')));
  db.prepare("UPDATE flyers SET status='archived' WHERE id=?").run(staleImage.flyerId);
  assert.equal((await readCards()).cards[0].image, null);
  assert.match((await tool('guardar_carrusel_borrador', { ...payload, mensaje: 'Distinto' })).error, /referencia/);
  assert.match(
    (
      await tool('guardar_carrusel_borrador', {
        ...payload,
        tarjetas: [cards[0], { courseId: 'foreign', editionId: 'edition-foreign' }],
      })
    ).error,
    /marca/,
  );
  assert.match(
    (await tool('guardar_carrusel_borrador', { ...payload, tarjetas: [cards[0], cards[0]] })).error,
    /una vez/,
  );
  assert.match(
    (await tool('guardar_carrusel_borrador', { ...payload, status: 'active' })).error,
    /permitido|admitido|desconocido|no reconocido/i,
  );
  assert.deepEqual((await tool('listar_carruseles', {}, foreign.token)).items, []);
  const edit = { ...payload, carruselId: id, revision: 1, titulo: 'GlobalVet revisado' };
  delete edit.clientRef;
  const edited = await tool('guardar_carrusel_borrador', edit);
  assert.equal(edited.item.revision, 2);
  assert((await tool('guardar_carrusel_borrador', edit)).duplicate);
  assert.match((await tool('guardar_carrusel_borrador', { ...edit, titulo: 'Desactualizado' })).error, /cambió/);
  const simulate = turnos => tool('probar_carrusel', { carruselId: id, revision: 2, cursoInicialId: 'cito', turnos });
  const student = mensaje => ({ rol: 'alumno', mensaje }),
    advisor = mensaje => ({ rol: 'asesor', mensaje });
  const discount = student('¿Hay descuento para estudiantes en Citología veterinaria?');
  const charge = { rol: 'asesor', mensaje: 'Preparar cobro', accion: 'generar_enlace' };
  const result = await simulate([discount, { cardIndex: 1 }, student('Quiero pagar')]);
  assert(result.turnos, JSON.stringify(result));
  t.diagnostic(JSON.stringify(result));
  assert.equal(result.turnos.at(-1).cursoId, 'derma');
  assert(result.turnos.at(-1).precioPorConfirmar);
  assert.deepEqual(result.enlacesSimulados, []);
  assert(result.turnos.every(x => !x.solicitariaPedido));
  const duplicate = await simulate([discount, { cardIndex: 1 }, { cardIndex: 1 }, charge]);
  assert.deepEqual(duplicate.enlacesSimulados, []);
  assert(duplicate.turnos.at(-1).intentoCobro.bloqueado);
  const previous = [
    discount,
    student('Quiero inscribirme con mi descuento de estudiante y credencial.'),
    advisor('Para Citología veterinaria te confirmo el precio de estudiante de $500 MXN.'),
    { cardIndex: 1 },
    charge,
  ];
  const changed = await simulate(previous);
  assert(changed.turnos, JSON.stringify(changed));
  assert.equal(changed.turnos[2].tarifaConfirmadaCentavos, 50000);
  t.diagnostic(JSON.stringify(changed));
  assert.equal(changed.turnos[3].cursoId, 'derma');
  assert(changed.turnos[3].precioPorConfirmar);
  assert.equal(changed.turnos[3].tarifaConfirmadaCentavos, null);
  assert.deepEqual(changed.enlacesSimulados, []);
  const agreed = [
    ...previous.slice(0, 4),
    student('Quiero pagar'),
    advisor('Para Dermatología veterinaria te confirmo el precio de estudiante de $600 MXN.'),
  ];
  const noCoupon = await simulate([...agreed, charge]);
  assert(noCoupon.turnos, JSON.stringify(noCoupon));
  assert.deepEqual(noCoupon.enlacesSimulados, []);
  const correct = await simulate([
    ...agreed,
    { ...charge, cuponSimuladoCentavos: 5000 },
    { ...charge, cuponSimuladoCentavos: 5000 },
  ]);
  assert.equal(correct.enlacesSimulados.length, 1, JSON.stringify(correct));
  assert.equal(correct.enlacesSimulados[0].importeCentavos, 60000);
  assert.equal(new URL(correct.enlacesSimulados[0].url).hostname, 'simulador.invalid');
  assert.match((await simulate([{ cardIndex: 9 }])).error, /Tarjeta/);
  assert.match(
    (await tool('probar_carrusel', { carruselId: id, revision: 1, cursoInicialId: 'cito', turnos: [discount] })).error,
    /cambió/,
  );
  assert.match(
    (
      await tool(
        'probar_carrusel',
        { carruselId: id, revision: 2, cursoInicialId: 'cito', turnos: [discount] },
        foreign.token,
      )
    ).error,
    /marca/,
  );
  db.prepare("UPDATE courses SET active=0 WHERE id='derma'").run();
  assert.match((await simulate([{ cardIndex: 1 }])).error, /archivado/);
  db.prepare("UPDATE courses SET active=1 WHERE id='derma'").run();
  db.prepare("UPDATE editions SET starts_at=? WHERE id='edition-derma'").run(Date.now() - 1000);
  assert.match((await simulate([{ cardIndex: 1 }])).error, /comenzó/);
  for (const action of ['send', 'activate', 'publish'])
    await call(server.origin, '/api/carousels/' + id + '/' + action, {
      cookie,
      body: { brandId: 'globalvet' },
      expected: 404,
    });
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(db.prepare('SELECT * FROM wa_numbers ORDER BY phone_number_id').all(), numbers);
  assert.equal(db.prepare('SELECT status FROM course_carousels WHERE id=?').get(id).status, 'draft');
});

import { test, expect } from '@playwright/test';
import { AUTH, expectNiebla, settled, watch } from './helpers.mjs';
import { openDb } from '../helpers/crm.mjs';
import { ensureDefaultEdition } from '../../server/catalogue-schema.mjs';
import { mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
test.use({ storageState: AUTH.admin });
test('carrusel: guardar tarjetas y seleccionar otro curso con descuento pendiente', async ({ page }, testInfo) => {
  const db = openDb(process.env.CRM_UI_DATA_DIR);
  try {
    for (const [id, title, price] of [
      ['carousel-cito', 'Citología de laboratorio', 55000],
      ['carousel-derma', 'Dermatología de laboratorio', 65000],
    ]) {
      if (!db.prepare('SELECT id FROM courses WHERE id=?').get(id)) {
        db.prepare(
          'INSERT INTO courses(id,brand_id,title,price_cents,date_label,syllabus,welcome,updated_at) VALUES(?,?,?,?,?,?,?,?)',
        ).run(id, 'globalvet', title, price, 'Prueba', 'Temario de prueba', 'Bienvenido', Date.now());
        ensureDefaultEdition(db, db.prepare('SELECT * FROM courses WHERE id=?').get(id));
      }
      if (!db.prepare('SELECT id FROM flyers WHERE course_id=?').get(id)) {
        const fileId = randomUUID();
        const folder = join(process.env.CRM_UI_DATA_DIR, 'library');
        mkdirSync(folder, { recursive: true });
        copyFileSync('public/flyers/globalvet-compania-v1.png', join(folder, fileId + '.png'));
        db.prepare(
          `INSERT INTO library_files(id,brand_id,filename,mime,size,storage_name,created_at)
          VALUES(?,'globalvet',?,'image/png',1,?,?)`,
        ).run(fileId, title + '.png', fileId + '.png', Date.now());
        db.prepare(
          `INSERT INTO flyers(id,brand_id,course_id,edition_id,file_id,title,status,binding,created_at,updated_at)
          VALUES(?,'globalvet',?,?,?,?,'approved',?,?,?)`,
        ).run(
          randomUUID(),
          id,
          'edition-' + id,
          fileId,
          title,
          JSON.stringify({ course: 1, edition: 1, promotion: null }),
          Date.now(),
          Date.now(),
        );
      }
    }
    db.prepare("UPDATE flyers SET status='draft' WHERE course_id='carousel-cito'").run();
  } finally {
    db.close();
  }
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="carruseles"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Carruseles');
  await expect(page.locator('.cc')).toBeVisible();
  await page.locator('.cc [data-do="brand"]').selectOption('globalvet');
  await expect(page.locator('.cc-option')).toContainText(['Citología de laboratorio', 'Dermatología de laboratorio']);
  await page.locator('.cc [name="title"]').fill('Carrusel de prueba ' + testInfo.project.name);
  await page.locator('.cc-option').filter({ hasText: 'Citología de laboratorio' }).locator('input').check();
  await page.locator('.cc-option').filter({ hasText: 'Dermatología de laboratorio' }).locator('input').check();
  await page.getByRole('button', { name: 'Guardar borrador' }).click();
  await expect(page.locator('.cc-card')).toHaveCount(2);
  await expect(page.locator('.cc-flyer img')).toHaveCount(2);
  await expect
    .poll(() =>
      page.locator('.cc-flyer img').evaluateAll(images => images.every(i => i.complete && i.naturalWidth > 0)),
    )
    .toBe(true);
  await expect(page.locator('.cc-source').first()).toContainText('Flyer existente de Catálogo');
  await expect(page.locator('.cc-card').first()).toContainText('Sólo referencia · Borrador');
  const imageUrls = await page.locator('.cc-flyer img').evaluateAll(images => images.map(i => i.getAttribute('src')));
  expect(imageUrls.every(url => /^\/api\/library\/files\/[a-f0-9-]+$/.test(url))).toBe(true);
  expect(new Set(imageUrls).size).toBe(2);
  await expect(page.locator('.cc')).toContainText('No se activó ningún envío');
  await page.locator('.cc-card').filter({ hasText: 'Dermatología de laboratorio' }).getByRole('button').click();
  await expect(page.locator('.cc-result')).toContainText('Descuento pendiente');
  await expect(page.locator('.cc-result')).toContainText('Dermatología de laboratorio');
  await page.locator('.cc-card').filter({ hasText: 'Dermatología de laboratorio' }).getByRole('button').click();
  await expect(page.locator('.cc-result')).toContainText('ya está seleccionada');
  await expect(page.locator('body')).not.toContainText('Cannot read properties');
  await settled(page, '.cc');
  await expectNiebla(page, 'carruseles', testInfo);
  await page.screenshot({ path: testInfo.outputPath('carrusel-crm.png'), fullPage: true });
  watcher.done();
});

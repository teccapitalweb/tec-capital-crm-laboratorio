import { test, expect } from '@playwright/test';
import { AUTH, expectNiebla, settled, watch } from './helpers.mjs';
import { openDb } from '../helpers/crm.mjs';
import { ensureDefaultEdition } from '../../server/catalogue-schema.mjs';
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
    }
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

import { test, expect } from '@playwright/test';
import { AUTH, expectNiebla, settled, watch } from './helpers.mjs';

test.use({ storageState: AUTH.admin });

// Facebook e Instagram en Conectores (docs/PLAN_INSTAGRAM_MESSENGER.md): el canal se elige con dos tarjetas, Instagram
// pide además su identificador, la cuenta queda en la lista con su canal y se pausa y reanuda. Cumple el diseño en
// computadora y celular. Cada proyecto usa sus propios identificadores (comparten la base).
test('Facebook e Instagram: asignar con tarjetas, pausar y editar sin perder la pausa', async ({ page }, testInfo) => {
  const watcher = watch(page);
  const n = testInfo.project.name === 'celular' ? '2' : '1',
    pageId = '41000000000000' + n,
    igId = '17840000000000' + n;
  await page.goto('/crm');
  await expect(page.locator('#breadcrumb-title')).toHaveText('Mi día');
  await page.locator('.nav [data-view="operations"]').click();
  await page.locator('[data-action="ops-tab"][data-id="setup"]').first().click();
  await page.locator('[data-action="ops-tab"][data-id="connectors"]').first().click();
  const panel = page.locator('.soc-panel');
  await expect(panel).toBeVisible();
  // en las pruebas no hay llaves de Meta: lo dice y nombra las variables, nunca sus valores
  await expect(panel).toContainText('Faltan en Railway');
  await expect(panel).toContainText('META_ACCESS_TOKEN');

  // Messenger viene elegido y no pide el identificador de Instagram; al tocar Instagram aparece
  const form = panel.locator('#cn-soc-form');
  await expect(form.locator('[name="igId"]')).toBeHidden();
  await form.locator('.soc-pick', { hasText: 'Instagram' }).click();
  await expect(form.locator('[name="igId"]')).toBeVisible();
  await form.locator('[name="pageId"]').fill(pageId);
  await form.locator('[name="igId"]').fill(igId);
  await form.locator('[name="brandId"]').selectOption('globalvet');
  await form.locator('[name="label"]').fill('Instagram de prueba ' + n);
  await form.locator('button[type="submit"]').click();
  const row = page.locator('.soc-account', { hasText: 'Instagram de prueba ' + n });
  await expect(row).toContainText('Recibiendo');
  await expect(row).toContainText('ligada a la página ' + pageId);
  await settled(page);
  await expectNiebla(page, 'conectores-facebook-instagram', testInfo);

  // pausar, y una edición guardada no la vuelve a encender
  await row.locator('[data-action="cn-soc-toggle"]').click();
  await expect(page.locator('.soc-account', { hasText: 'Instagram de prueba ' + n })).toContainText('En pausa');
  await page
    .locator('.soc-account', { hasText: 'Instagram de prueba ' + n })
    .locator('[data-action="cn-soc-edit"]')
    .click();
  const edit = page.locator('#cn-soc-form');
  await expect(edit.locator('.soc-pick')).toHaveCount(1);
  await expect(edit.locator('[name="igId"]')).toHaveValue(igId);
  await edit.locator('[name="label"]').fill('Instagram de prueba ' + n + ' (editada)');
  await edit.locator('button[type="submit"]').click();
  const edited = page.locator('.soc-account', { hasText: '(editada)' }).filter({ hasText: igId });
  await expect(edited).toContainText('En pausa');
  await edited.locator('[data-action="cn-soc-toggle"]').click();
  await expect(page.locator('.soc-account', { hasText: '(editada)' }).filter({ hasText: igId })).toContainText(
    'Recibiendo',
  );
  watcher.done();
});

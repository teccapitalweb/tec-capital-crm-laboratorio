import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Mi meta» (docs/PLAN_MI_META.md): el tablero del vendedor. El hero con la meta del mes, las consultoras con su avance,
// el embudo del mes y «Para llegar a la meta»; abajo se pone la meta por marca y el tablero la refleja. En computadora y
// celular, sin errores de consola y cumpliendo las reglas de diseño.
test('mi meta: tablero, poner una meta y verla reflejada', async ({ browser }, testInfo) => {
  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="mi-meta"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Mi meta');
  const root = page.locator('.mm');
  await expect(root.locator('.mm-hero')).toBeVisible();
  await expect(root.locator('.mm-funnel')).toBeVisible();
  await expect(root).toContainText('Para llegar a la meta');
  await settled(page, '.mm');
  await expectNiebla(page, 'mi-meta', testInfo);

  // poner la meta de la primera consultora y ver que el tablero la refleja
  await root.locator('[data-do="mm-toggle"]').click();
  const goal = root.locator('.mm-goal').first();
  await goal.locator('input[data-field="enrollments"]').fill('8');
  await goal.locator('input[data-field="amount"]').fill('60000');
  await goal.locator('[data-do="mm-save"]').click();
  await expect(root.locator('.k-notice')).toContainText('Meta guardada');
  // el hero deja de pedir la meta y el vendido muestra «de … de meta»
  await expect(root.locator('.mm-hero')).toContainText('de meta');
  await settled(page, '.mm');
  await expectNiebla(page, 'mi-meta', testInfo);
  watcher.done();
  await teamContext.close();
});

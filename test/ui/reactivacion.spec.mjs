import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Reactivación» (docs/PLAN_REACTIVACION.md): la pantalla de Ventas carga sin errores y, cuando aún no hay fríos ni
// secuencias, muestra el estado vacío que explica qué aparecerá. En computadora y celular, cumpliendo las reglas de
// diseño. (El pool con datos y «lo que se recupera» se cubren en test/reactivacion.test.mjs.)
test('ventas: la pantalla de reactivación carga y explica qué aparecerá', async ({ browser }, testInfo) => {
  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="reactivacion"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Reactivación');
  const root = page.locator('.ra');
  await expect(root).toBeVisible();
  await expect(root).toContainText(/Por reactivar|Nada que reactivar/);
  await settled(page, '.ra');
  await expectNiebla(page, 'reactivacion', testInfo);
  watcher.done();
  await teamContext.close();
});

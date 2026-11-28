import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Resumen diario» (docs/PLAN_RESUMEN_DIARIO.md): la pantalla de Ajustes muestra los ajustes, «Así te llega» con las
// cifras de hoy, se guarda con hora y partes, y «Mandarme uno ahora» deja el envío en la lista. En computadora y
// celular, sin errores y cumpliendo las reglas de diseño.
test('ajustes: resumen diario con vista previa, guardar y mandarme uno ahora', async ({ browser }, testInfo) => {
  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="resumen-diario"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Resumen diario');
  const root = page.locator('.rd');
  await expect(root.locator('.rd-bubble')).toContainText('Resumen de hoy');
  await expect(root.locator('.rd-bubble')).toContainText('Qué toca mañana');
  // hora y partes
  await root.locator('select[data-name="hour"]').selectOption('20');
  await root.locator('.rd-check input[data-name="compare"]').uncheck();
  await root.locator('.rd-switch input').check();
  await settled(page, '.rd');
  await expectNiebla(page, 'resumen-diario', testInfo);
  await root.locator('[data-do="rd-save"]').click();
  await expect(root.locator('.k-notice')).toContainText('Te llega cada día a las');
  // el canal de WhatsApp explica la plantilla que hace falta
  await root.locator('.rd-pill[data-name="channel"][data-value="whatsapp"]').click();
  await expect(root.locator('.rd-tpl')).toContainText('{{8}}');
  await root.locator('.rd-pill[data-name="channel"][data-value="app"]').click();
  // mandarme uno ahora: queda en los últimos envíos como aviso en la app
  // (la otra configuración del navegador pudo pedir uno hace unos segundos: se vuelve a intentar)
  await expect(async () => {
    await root.locator('[data-do="rd-send"]').click();
    await expect(root.locator('.k-notice')).toContainText(/enviad/, { timeout: 4000 });
  }).toPass({ timeout: 45_000, intervals: [6000] });
  await expect(root.locator('.rd-runs li').first()).toContainText('aviso en la app');
  await settled(page, '.rd');
  await expectNiebla(page, 'resumen-diario', testInfo);
  watcher.done();
  await teamContext.close();
});

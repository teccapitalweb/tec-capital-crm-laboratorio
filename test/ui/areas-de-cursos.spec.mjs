import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Áreas de cursos» (docs/PLAN_CARRUSEL_POR_AREA.md): el área de cada curso de una marca. Al escribir, «Así le llega»
// muestra la lista de áreas que recibiría quien escribe «Hola»; se guarda y se quita. También se sube y se quita la
// imagen de bienvenida. Usa la tercera marca de
// demostración y la deja SIN áreas al terminar: las demás pruebas comparten la base. En computadora y celular.
test('ventas: áreas de cursos con su vista previa', async ({ browser }, testInfo) => {
  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="areas-de-cursos"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Áreas de cursos');
  const root = page.locator('.ar');
  await expect(root.locator('.ar-brand')).toHaveCount(3);
  await root.locator('.ar-brand').nth(2).click();
  await expect(root.locator('.ar-brand').nth(2)).toHaveAttribute('aria-pressed', 'true');
  const inputs = root.locator('.ar-input');
  await expect(inputs).toHaveCount(2);
  await expect(root.locator('.ar-nothing')).toContainText('al menos dos áreas');

  // con dos áreas, la vista previa enseña la lista que llega al teléfono
  await inputs.nth(0).fill('Piel');
  await inputs.nth(1).fill('Rituales');
  const bubble = root.locator('.ar-bubble');
  await expect(bubble).toContainText('Qué gusto saludarte');
  await expect(bubble).toContainText('Elige tu área');
  await expect(bubble.locator('.ar-button')).toHaveText('Elegir área');
  await expect(bubble.locator('li')).toHaveCount(3);
  await expect(bubble.locator('li').last()).toContainText(/Ver (los \d+ cursos|el curso)/);
  await expect(inputs.nth(1)).toBeFocused();
  await settled(page, '.ar');
  await expectNiebla(page, 'areas-de-cursos', testInfo);
  await root.locator('[data-do="ar-save"]').click();
  await expect(root.locator('.k-notice').first()).toContainText('ya pregunta por 2 áreas');
  await expect(root.locator('.ar-brand').nth(2).locator('.k-chip')).toHaveText('2 áreas');

  // imagen de bienvenida: se sube ahí mismo, queda elegida y «Así le llega» la enseña antes del saludo; «Sin imagen» la quita
  const welcome = root.locator('.ar-welcome');
  await expect(welcome.locator('.ar-welcome-card.on')).toContainText('Sin imagen');
  await welcome.locator('[data-do="ar-welcome-upload"]').setInputFiles('public/flyers/globalvet-aves-v1.png');
  await expect(root.locator('.k-notice').first()).toContainText('ya saluda con esta imagen');
  await expect(welcome.locator('.ar-welcome-card.on img')).toBeVisible();
  await expect(root.locator('.ar-welcome-bubble img')).toBeVisible();
  await welcome.locator('.ar-welcome-card').first().click();
  await expect(root.locator('.k-notice').first()).toContainText('sale sin imagen');
  await expect(root.locator('.ar-welcome-bubble')).toHaveCount(0);

  // quitar las áreas: vuelve la lista de todos los cursos
  await inputs.nth(0).fill('');
  await inputs.nth(1).fill('');
  await root.locator('[data-do="ar-save"]').click();
  await expect(root.locator('.k-notice').first()).toContainText('sigue mostrando la lista de todos los cursos');
  await expect(root.locator('.ar-brand').nth(2).locator('.k-chip')).toHaveText('Sin áreas');
  await settled(page, '.ar');
  watcher.done();
  await teamContext.close();
});

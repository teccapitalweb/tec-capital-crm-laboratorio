import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Membresía» (docs/PLAN_MEMBRESIA.md): la ficha del club de una marca. Se llena, «Así lo dice el asistente» cambia con
// lo que se escribe y con el momento elegido, un enlace que no sirve se dice antes de guardar, y se guarda encendida y
// apagada. Usa la tercera marca de demostración y la deja APAGADA al terminar: las demás pruebas comparten la base y
// las respuestas del asistente no deben cambiarles. En computadora y celular, sin errores y con las reglas de diseño.
test('ventas: membresía por marca, vista previa, encender y apagar', async ({ browser }, testInfo) => {
  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="membresia"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Membresía');
  const root = page.locator('.mb');
  await expect(root.locator('.mb-brand')).toHaveCount(3);
  await root.locator('.mb-brand').nth(2).click();
  await expect(root.locator('.mb-brand').nth(2)).toHaveAttribute('aria-pressed', 'true');

  // la ficha
  await root.locator('input[data-name="name"]').fill('Club Ejemplo');
  await root.locator('input[data-name="url"]').fill('https://club.ejemplo.test');
  await root.locator('input[data-name="summary"]').fill('Nuestra plataforma con cursos grabados');
  await root.locator('input[data-name="monthly"]').fill('199');
  await root.locator('input[data-name="annual"]').fill('1899');
  await root.locator('textarea[data-name="includes"]').fill('Cursos grabados\nConstancia digital');
  await root.locator('input[data-name="liveDiscountPct"]').fill('20');
  const bubble = root.locator('.mb-bubble');
  await expect(bubble).toContainText('también tenemos Club Ejemplo, nuestra plataforma con cursos grabados');
  await expect(bubble).toContainText('$199.00 MXN al mes o $1,899.00 MXN al año');
  await expect(bubble).toContainText('20 % de descuento en los cursos en vivo');
  await expect(bubble).toContainText('Conócela aquí: https://club.ejemplo.test');
  // el momento cambia la primera frase
  await root.locator('.mb-moment[data-id="price"]').click();
  await expect(bubble).toContainText('Otra opción, por si te acomoda más');
  // un enlace que no sirve se dice ahí mismo, antes de guardar
  await root.locator('input[data-name="url"]').fill('http://club.ejemplo.test');
  await expect(root.locator('.mb-preview .k-notice')).toContainText('https://');
  await root.locator('input[data-name="url"]').fill('https://club.ejemplo.test');
  await expect(bubble).toContainText('Conócela aquí: https://club.ejemplo.test');

  // encender y guardar
  await root.locator('.mb-switch input').check();
  await settled(page, '.mb');
  await expectNiebla(page, 'membresia', testInfo);
  await root.locator('[data-do="mb-save"]').click();
  await expect(root.locator('.k-notice').first()).toContainText('ya la menciona');
  await expect(root.locator('.mb-brand').nth(2).locator('.k-chip')).toHaveText('Encendida');

  // apagar y guardar: la ficha se conserva
  await root.locator('.mb-switch input').uncheck();
  await root.locator('[data-do="mb-save"]').click();
  await expect(root.locator('.k-notice').first()).toContainText('Sigue apagada');
  await expect(root.locator('.mb-brand').nth(2).locator('.k-chip')).toHaveText('Apagada');
  await expect(root.locator('input[data-name="name"]')).toHaveValue('Club Ejemplo');
  await settled(page, '.mb');
  await expectNiebla(page, 'membresia', testInfo);
  watcher.done();
  await teamContext.close();
});

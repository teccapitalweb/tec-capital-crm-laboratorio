import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Empezar en limpio» (docs/PLAN_EMPEZAR_EN_LIMPIO.md): la pantalla de Ajustes enseña lo que hay, deja elegir a quién
// conservar, cuenta lo que se borraría y sólo activa «Borrar definitivamente» al escribir el nombre de la marca. Aquí
// NO se borra nada (la base de estas pruebas es compartida): el borrado se cubre en test/limpieza.test.mjs. En
// computadora y celular, sin errores y cumpliendo las reglas de diseño.
test('ajustes: empezar en limpio cuenta lo que se borraría y pide el nombre de la marca', async ({
  browser,
}, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `Limpia ${tag.slice(-5)}`;

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.limpia.${tag}`, name, password: 'Password-cliente-2026!' },
  });
  const { conversation } = await (
    await customer.post('/api/conversations', { headers, data: { courseId: 'aves', channel: 'whatsapp' } })
  ).json();
  await customer.post(`/api/conversations/${conversation.id}/messages`, {
    headers,
    data: { text: 'Hola, quiero información', clientRef: randomUUID() },
  });

  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="limpieza"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Empezar en limpio');
  const root = page.locator('.lz');
  await expect(root).toBeVisible();
  // la marca de las pruebas
  const chip = root.locator('.lz-brands [data-id="globalvet"]');
  if (await chip.count()) await chip.click();
  await expect(root.locator('.lz-hero')).toContainText('Hoy hay en');
  const row = root.locator('.lz-row', { hasText: name });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Se borra');
  await expect(row).toContainText('Chat de prueba');
  await settled(page, '.lz');
  await expectNiebla(page, 'limpieza', testInfo);

  // marcar a alguien lo conserva
  await row.click();
  await expect(row).toContainText('Se conserva');
  await expect(row).toHaveAttribute('aria-checked', 'true');
  await row.click();
  await expect(row).toContainText('Se borra');

  // la cuenta de lo que se borraría; nada se borra todavía
  // (si otra prueba crea un contacto justo ahora, la pantalla vuelve a la lista para enseñarlo: se intenta de nuevo)
  await expect(async () => {
    if (!(await root.locator('.lz-parts').count())) {
      await root.locator('[data-do="lz-nadie"]').click();
      await root.locator('[data-do="lz-preview"]').click();
    }
    await expect(root).toContainText('Esto es lo que se borra de', { timeout: 4000 });
  }).toPass({ timeout: 20000 });
  await expect(root.locator('.lz-part').first()).toBeVisible();
  // con nombre, quién se va
  await expect(root.locator('.lz-gone')).toContainText(name);
  await expect(root).toContainText('No se puede deshacer desde el CRM');
  const borrar = root.locator('[data-do="lz-apply"]');
  await expect(borrar).toBeDisabled();
  const brandName = (await root.locator('.lz-confirm label b').textContent()).trim();
  await root.locator('[data-do="lz-escribir"]').fill('otra cosa');
  await expect(borrar).toBeDisabled();
  await root.locator('[data-do="lz-escribir"]').fill(brandName.toUpperCase());
  // si la marca ya puede tener clientes de verdad (otra prueba le conectó WhatsApp real), además hay que marcar la casilla
  const casilla = root.locator('[data-do="lz-sabe"]');
  if (await casilla.count()) {
    await expect(borrar).toBeDisabled();
    await casilla.click();
  }
  await expect(borrar).toBeEnabled();
  await settled(page, '.lz');
  await expectNiebla(page, 'limpieza-revisar', testInfo);

  // volver no borra nada: la persona sigue en la lista
  await root.locator('[data-do="lz-volver"]').click();
  await expect(root.locator('.lz-row', { hasText: name })).toBeVisible();
  watcher.done();
  await teamContext.close();
  await customerContext.close();
});

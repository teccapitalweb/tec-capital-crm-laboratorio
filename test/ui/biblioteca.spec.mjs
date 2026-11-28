import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, watch } from './helpers.mjs';

// Biblioteca por tarjetas (docs/PLAN_BIBLIOTECA_TARJETAS.md): «¿Qué le mandamos a …?» con tarjetas del catálogo, plantillas
// aprobadas y flyers, la vista previa «Así le llega», el buscador, «Ya enviado», un solo «Enviar al chat» y «Programar para
// después» con el material ya elegido. En computadora y en celular, sin errores y cumpliendo las reglas de diseño.
test('biblioteca: tarjetas, vista previa, buscar, enviar y programar con el material elegido', async ({
  browser,
}, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const celular = testInfo.project.name === 'celular';
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `Biblio ${celular ? 'C' : 'E'} ${tag.slice(-4)}`;

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.biblio.${tag}`, name, password: 'Password-cliente-2026!' },
  });
  const { conversation } = await (
    await customer.post('/api/conversations', { headers, data: { courseId: 'aves', channel: 'whatsapp' } })
  ).json();
  await customer.post(`/api/conversations/${conversation.id}/messages`, {
    headers,
    data: { text: 'Hola, ¿me pasas el precio?', clientRef: randomUUID() },
  });

  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="inbox"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Conversaciones');
  await page.locator(`.thread[data-conversation="${conversation.id}"]`).click();
  await expect(page.locator('#history .message')).not.toHaveCount(0);

  // abre con el nombre de la persona, los grupos y la ficha elegida con su vista previa
  await page.locator('.quick-replies [data-action="cat-materials"]').click();
  const modal = page.locator('#modal');
  await expect(modal.locator('h2')).toHaveText(`¿Qué le mandamos a Biblio?`);
  await expect(modal.locator('.lib-group h3')).toHaveCount(3);
  for (const pick of ['kind:flyer', 'kind:price', 'kind:syllabus', 'kind:schedule'])
    await expect(modal.locator(`.lib-card[data-pick="${pick}"]`)).toBeVisible();
  await expect(modal.locator('.lib-card[data-pick="kind:flyer"]')).toHaveClass(/sel/);
  await expect(modal.locator('#cat-lib-preview .lib-bubble')).toContainText('PLAN SANITARIO PARA AVES', {
    timeout: 10_000,
  });
  await expect(modal.locator('#cat-lib-preview .lib-bubble img')).toBeVisible();
  // los eventos automáticos no aparecen; las plantillas aprobadas sí, con su escenario y sin variables sin resolver
  await expect(modal.locator('.lib-card', { hasText: 'fuera de horario' })).toHaveCount(0);
  const template = modal.locator('.lib-card[data-tone="template"]').first();
  await expect(template).toBeVisible();
  await expect(template.locator('.lib-excerpt')).not.toContainText('{{nombre}}');
  // elegir Precio: la vista previa cambia, el botón dice qué manda, y se envía al chat
  await modal.locator('.lib-card[data-pick="kind:price"]').click();
  await expect(modal.locator('.lib-card[data-pick="kind:price"]')).toHaveClass(/sel/);
  await expect(modal.locator('#cat-lib-preview .lib-bubble')).toContainText('$379.00 MXN', { timeout: 10_000 });
  const send = modal.locator('[data-action="cat-lib-send"]');
  await expect(send).toContainText('Precio');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#history .message.outgoing .bubble').last()).toContainText('$379.00 MXN', {
    timeout: 10_000,
  });
  // al volver, Precio queda marcado como ya enviado; el buscador filtra; Programar abre el panel con el material elegido
  await page.locator('.quick-replies [data-action="cat-materials"]').click();
  await expect(modal.locator('.lib-card[data-pick="kind:price"] .lib-tag.ink')).toHaveText('Ya enviado', {
    timeout: 10_000,
  });
  await modal.locator('#cat-lib-search').fill('temario');
  await expect(modal.locator('.lib-card[data-pick="kind:syllabus"]')).toBeVisible();
  await expect(modal.locator('.lib-card[data-pick="kind:price"]')).toHaveCount(0);
  await modal.locator('#cat-lib-search').fill('');
  await modal.locator('.lib-card[data-pick="kind:syllabus"]').click();
  await expect(modal.locator('#cat-lib-preview .lib-bubble')).toContainText('Esto es lo que verás', {
    timeout: 10_000,
  });
  await expectNiebla(page, 'biblioteca', testInfo);
  await modal.locator('[data-action="cat-lib-schedule"]').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#sch-what')).toHaveValue('kind:syllabus');
  await expect(page.locator('.sch-material strong')).toContainText('Temario');

  watcher.done();
  await teamContext.close();
  await customerContext.close();
});

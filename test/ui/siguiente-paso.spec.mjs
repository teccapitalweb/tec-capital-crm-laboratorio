import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Siguiente paso de venta» (docs/PLAN_SIGUIENTE_PASO.md): en el chat de quien pidió precio y no cerró, bajo la franja de
// «Qué toca ahora» aparece la tarjeta «Siguiente paso» con «Redactar siguiente paso»; al tocarla, con el motor simulado
// no hay IA y lo dice con elegancia (sin texto crudo). En computadora y celular, sin errores y cumpliendo las reglas.
test('conversaciones: la tarjeta «Siguiente paso» aparece y redacta (motor simulado)', async ({
  browser,
}, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `SigPaso ${tag.slice(-4)}`;

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.sp.${tag}`, name, password: 'Password-cliente-2026!' },
  });
  const { conversation } = await (
    await customer.post('/api/conversations', { headers, data: { courseId: 'aves', channel: 'whatsapp' } })
  ).json();
  await customer.post(`/api/conversations/${conversation.id}/messages`, {
    headers,
    data: { text: 'Hola, ¿cuánto cuesta el curso?', clientRef: randomUUID() },
  });

  const teamContext = await adminContext(browser);
  const team = teamContext.request;
  await expect
    .poll(
      async () =>
        (await (await team.get('/api/que-toca?brand=globalvet&limit=100')).json()).items.some(
          i => i.id === conversation.id,
        ),
      { timeout: 15_000 },
    )
    .toBe(true);

  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="inbox"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Conversaciones');

  const block = page.locator('#que-toca .qt');
  await block.locator('.qt-chip[data-kind="price"]').click();
  const listCard = block.locator(`.qt-card[data-id="${conversation.id}"]`);
  if (!(await listCard.isVisible().catch(() => false))) await block.locator('[data-action="qt-more"]').click();
  await listCard.locator('[data-action="qt-open"]').click();

  // bajo la franja, la tarjeta del siguiente paso con el botón de redactar
  const sp = page.locator('#conv-next .sp-card');
  await expect(sp).toBeVisible();
  await expect(sp).toContainText('Siguiente paso');
  await expect(sp.locator('[data-action="qt-sp-draft"]')).toBeVisible();
  await settled(page, '#conv-next');
  await expectNiebla(page, 'inbox-chat', testInfo);

  // redactar: con el motor simulado no hay IA y la tarjeta lo dice (con «Reintentar»), nunca un texto crudo
  await sp.locator('[data-action="qt-sp-draft"]').click();
  await expect(sp).toContainText(/Reintentar|no devolvió|simulad/i, { timeout: 10_000 });
  await expect(sp.locator('[data-action="qt-sp-dismiss"]')).toBeVisible();
  await settled(page, '#conv-next');
  await expectNiebla(page, 'inbox-chat', testInfo);

  watcher.done();
  await teamContext.close();
  await customerContext.close();
});

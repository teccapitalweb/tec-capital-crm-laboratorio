import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Qué toca ahora» (docs/PLAN_QUE_TOCA_AHORA.md): arriba de Conversaciones, el bloque con chips por motivo y tarjetas en
// orden de urgencia; una persona que pidió el precio y no tiene pedido aparece con «Mandar enlace de pago»; tocar la
// tarjeta abre el chat con la misma razón sobre el cuadro de texto; el chip filtra. En computadora y en celular, sin
// errores y cumpliendo las reglas de diseño.
test('conversaciones: «Qué toca ahora» con la persona que pidió precio, su tarjeta abre el chat con la razón', async ({
  browser,
}, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const celular = testInfo.project.name === 'celular';
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `Toca ${celular ? 'C' : 'E'} ${tag.slice(-4)}`;

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.toca.${tag}`, name, password: 'Password-cliente-2026!' },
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
  // la respuesta del asistente deja el precio en la bitácora: desde entonces «pidió precio · sin pedido»
  await expect
    .poll(
      async () =>
        (await (await team.get('/api/que-toca?brand=globalvet&limit=100')).json()).items.some(
          i => i.id === conversation.id,
        ),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);

  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="inbox"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Conversaciones');

  const block = page.locator('#que-toca .qt');
  await expect(block).toContainText('Qué toca ahora');
  const card = block.locator(`.qt-card[data-id="${conversation.id}"]`);
  // puede haber más de seis pendientes de otras pruebas: el chip «Pidió precio» lo acota y «Ver todo» lo despliega
  await block.locator('.qt-chip[data-kind="price"]').click();
  if (!(await card.isVisible().catch(() => false))) await block.locator('[data-action="qt-more"]').click();
  await expect(card).toBeVisible();
  await expect(card.locator('.qt-why')).toContainText('Pidió precio · sin pedido');
  await expect(card.locator('[data-action="qt-act"]')).toHaveText('Mandar enlace de pago');
  await settled(page, '#que-toca');
  await expectNiebla(page, 'inbox-chat', testInfo);

  // tocar la tarjeta abre el chat con la misma razón y sus botones sobre el cuadro de texto
  await card.locator('[data-action="qt-open"]').click();
  await expect(page.locator('#chat .chat-name, #chat h2, #chat').first()).toContainText(name);
  const next = page.locator('#conv-next .qt-next');
  await expect(next).toContainText('Pidió precio · sin pedido');
  await expect(next.locator('[data-action="pay-new"]')).toBeVisible();
  await settled(page, '#conv-next');
  await expectNiebla(page, 'inbox-chat', testInfo);

  watcher.done();
  await teamContext.close();
  await customerContext.close();
});

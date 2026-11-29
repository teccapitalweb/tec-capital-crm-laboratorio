import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// «Cobrar» desde el chat (docs/PLAN_COBRAR_DESDE_EL_CHAT.md): una sola ventana que se lee como un cobro (importe grande,
// plan como tarjetas, cupón plegado, «Así le llega» y un solo «Enviar cobro»); al enviar no hay segunda ventana: el pedido
// queda como tarjeta sobre el cuadro de texto con Copiar enlace, Reenviar y Cancelar (Registrar pago sólo en marca real).
// En computadora y en celular, sin errores y cumpliendo las reglas de diseño.
test('chat: la ventana Cobrar, el envío y la tarjeta del pedido', async ({ browser }, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `Cobro ${testInfo.project.name === 'celular' ? 'C' : 'E'} ${tag.slice(-4)}`;

  const teamContext = await adminContext(browser);
  const team = teamContext.request;
  const { settings } = await (await team.get('/api/payments/settings')).json();
  const gv = settings.find(s => s.brand_id === 'globalvet');
  if (!gv.enabled)
    await team.patch('/api/payments/brands/globalvet', {
      headers,
      data: { enabled: true, linkHours: 48, expectedRevision: gv.revision },
    });

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.cobro.${tag}`, name, password: 'Password-cliente-2026!' },
  });
  const { conversation } = await (
    await customer.post('/api/conversations', { headers, data: { courseId: 'aves', channel: 'whatsapp' } })
  ).json();

  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="inbox"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Conversaciones');
  await page.locator(`.thread[data-conversation="${conversation.id}"]`).click();
  await expect(page.locator('#history')).toBeVisible();

  // la ventana: título con el nombre, importe grande, vista previa con el texto exacto y un solo botón con el importe
  await page.locator('.quick-replies [data-action="pay-new"]').click();
  const form = page.locator('#order-link-form');
  await expect(form).toBeVisible();
  await expect(page.locator('#modal h2')).toContainText('Cobrar a ' + name.split(' ')[0]);
  await expect(form.locator('.co-amount b')).toContainText('$');
  await expect(form.locator('.co-preview .co-bubble p')).toContainText('Pedido TC-');
  await expect(form.locator('details.co-coupon summary')).toHaveText('¿Tiene cupón?');
  const send = form.locator('button[type="submit"]');
  await expect(send).toContainText('Enviar cobro');
  await expect(send.locator('b')).toContainText('$');
  await expect(page.locator('#modal [data-action="pay-coupon-check"]')).toBeHidden(); // el cupón va plegado
  await settled(page, '#order-link-form');
  await expectNiebla(page, 'cobrar', testInfo);

  // el cupón: se despliega y «Aplicar» con un código que no existe lo dice sin cerrar la ventana
  await form.locator('details.co-coupon summary').click();
  await form.locator('[name="coupon"]').fill('NOEXISTE');
  await page.locator('#modal [data-action="pay-coupon-check"]').click();
  await expect(page.locator('#order-coupon-result')).toHaveClass(/coupon-bad/);
  await expect(form).toBeVisible();
  await page.locator('#order-link-form [name="coupon"]').fill('');

  // enviar: sin segunda ventana; el mensaje sale al chat y el pedido queda como tarjeta
  await page.locator('#order-link-form button[type="submit"]').click();
  await expect(page.locator('#modal')).toBeHidden();
  await expect(page.locator('#history')).toContainText('Pedido TC-');
  const card = page.locator('#conv-sale .sale-order');
  await expect(card).toBeVisible();
  await expect(card).toContainText(/Pedido TC-[A-Z0-9]{6} · \$/);
  await expect(card).toContainText('Pendiente de pago');
  await expect(card).toContainText('Curso completo');
  await expect(card).toContainText(/vence el/);
  await expect(card.locator('[data-action="sale-copy"]')).toBeVisible();
  await expect(card.locator('[data-action="sale-resend"]')).toBeVisible();
  await expect(card.locator('[data-action="sale-cancel"]')).toBeVisible();
  await expect(card.locator('[data-action="sale-markpaid"]')).toHaveCount(0); // sólo en una marca real
  const reference = (await card.textContent()).match(/TC-[A-Z0-9]{6}/)[0];
  await settled(page, '#conv-sale');
  await expectNiebla(page, 'inbox-chat', testInfo);

  // volver a tocar Cobrar con el pedido vivo: la ventana lo dice y reenvía el mismo
  await page.locator('.quick-replies [data-action="pay-new"]').click();
  await expect(page.locator('#order-link-form .co-existing')).toContainText(reference);
  await expect(page.locator('#order-link-form button[type="submit"]')).toContainText('Reenviar cobro');
  await page.locator('#modal [data-action="close-modal"]').click();

  // reenviar desde la tarjeta: pide confirmación y el chat recibe el mismo pedido otra vez
  const before = await page
    .locator('#history')
    .locator('text=' + reference)
    .count();
  page.once('dialog', dialog => {
    expect(dialog.message()).toContain(reference);
    dialog.accept();
  });
  await card.locator('[data-action="sale-resend"]').click();
  await expect
    .poll(
      async () =>
        page
          .locator('#history')
          .locator('text=' + reference)
          .count(),
      { timeout: 10000 },
    )
    .toBeGreaterThan(before);

  // cancelar: pide el motivo; la tarjeta desaparece y la persona recibe el aviso
  page.once('dialog', dialog => dialog.accept('Se inscribió por otra vía'));
  await card.locator('[data-action="sale-cancel"]').click();
  await expect(page.locator('#conv-sale .sale-order')).toHaveCount(0);
  await expect(page.locator('#history')).toContainText('se canceló');
  watcher.done();
  await customerContext.close();
  await teamContext.close();
});

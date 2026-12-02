import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext } from './helpers.mjs';

test('una pestaña de pago ya abierta avisa que cambió el precio y al reabrir desaparece el botón', async ({
  browser,
  context,
  page,
}, testInfo) => {
  const team = await adminContext(browser);
  try {
    const headers = { Origin: testInfo.project.use.baseURL };
    const post = (api, path, data) => api.post(path, { headers, data });
    const { settings } = await (await team.request.get('/api/payments/settings')).json();
    const brand = settings.find(s => s.brand_id === 'globalvet');
    if (!brand.enabled)
      await team.request.patch('/api/payments/brands/globalvet', {
        headers,
        data: { enabled: true, expectedRevision: brand.revision },
      });
    await post(context.request, '/api/auth/register', {
      username: 'cotiza.' + randomUUID().slice(0, 8),
      name: 'Alumno de laboratorio',
      password: 'Password-cliente-2026!',
    });
    const { conversation } = await (
      await post(context.request, '/api/conversations', { courseId: 'aves', channel: 'whatsapp' })
    ).json();
    const base = '/api/conversations/' + conversation.id;
    const { order } = await (await post(team.request, base + '/orders', {})).json();
    const url = '/?pay=' + order.id;
    await page.goto(url);
    const button = page.locator('.pg-pay[data-method="card"]');
    await expect(button).toBeVisible();
    const agreed = (order.amount_cents - 5000) / 100;
    const sent = await post(team.request, base + '/messages', {
      asAgent: true,
      clientRef: randomUUID(),
      text: 'Con tu descuento te queda en $' + agreed.toFixed(2) + '.',
    });
    expect(sent.status()).toBe(201);
    await button.click();
    await expect(page.locator('#modal')).toContainText('desactivado por un cambio de tarifa');
    await page.goto(url);
    await expect(page.locator('#modal')).toContainText(/tarifa actualizada/i);
    await expect(button).toHaveCount(0);
  } finally {
    await team.close();
  }
});

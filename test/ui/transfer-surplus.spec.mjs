import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { call, whatsappLab, until } from '../helpers/crm.mjs';
import { metaText } from '../helpers/fake-meta.mjs';

test('Contabilidad ve y concilia el excedente desde la conversación', async ({ page, context }) => {
  let close;
  const lab = await whatsappLab(
    {
      after: fn => {
        close = fn;
      },
    },
    { AI_PROVIDER: '' },
  );
  try {
    const origin = lab.origin();
    const api = (path, body, method, expected = 200) =>
      call(origin, path, { cookie: lab.admin, body, method, expected });
    await api('/api/payments/brands/globalvet', { enabled: true, expectedRevision: 0 }, 'PATCH');
    await api('/api/real-mode/brands/globalvet', { enabled: true, confirm: true, expectedRevision: 0 }, 'PATCH');
    const id = 'wamid.' + randomUUID();
    await metaText(origin, '15550100199', id, 'Hola');
    const { conversation_id: cid } = await until(
      () => lab.db.prepare('SELECT conversation_id FROM messages WHERE provider_ref=?').get(id),
      'chat',
    );
    const base = '/api/conversations/' + cid;
    await api(base + '/orders', {}, 'POST', 201);
    await api(
      base + '/messages',
      { text: 'Te confirmo $329.00 MXN.', asAgent: true, clientRef: randomUUID() },
      'POST',
      201,
    );
    const [name, value] = lab.admin.split('=');
    await context.addCookies([{ name, value, url: origin }]);
    await page.goto(origin + '/crm');
    await page.locator('.nav [data-view="inbox"]').click();
    await page.locator('.thread[data-conversation="' + cid + '"]').click();
    await page.getByRole('button', { name: 'Revisar excedente' }).click();
    const form = page.locator('#pay-surplus-form');
    await expect(form).toContainText('$379.00');
    await expect(form).toContainText('$329.00');
    await expect(form).toContainText('$50.00');
    await form.getByLabel(/Importe abonado/).fill('379');
    await form.getByLabel('Referencia bancaria').fill('ENSAYO-BANCO');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Conciliar e inscribir' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Transferencia conciliada', exact: true })).toBeVisible();
    await expect(dialog).toContainText('$50.00 de saldo a favor pendiente');
    await expect(dialog).toContainText('ENSAYO-BANCO');
    await expect(form).toHaveCount(0);
    const refund = dialog.locator('#pay-return-surplus-form');
    await refund.getByLabel(/Importe devuelto/).fill('50');
    await refund.getByLabel('Referencia de la devolución').fill('REGRESO-ENSAYO');
    await refund.getByRole('checkbox').check();
    await refund.getByRole('button', { name: 'Registrar devolución realizada' }).click();
    await expect(dialog.getByRole('heading', { name: 'Excedente devuelto' })).toBeVisible();
    await expect(dialog).toContainText('$329.00 al curso · $50.00 devueltos');
    await expect(dialog).toContainText('REGRESO-ENSAYO');
    await expect(refund).toHaveCount(0);
  } finally {
    await close();
  }
});

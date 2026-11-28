import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { adminContext, expectNiebla, settled, watch } from './helpers.mjs';

// Notas de voz en el chat del equipo (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md): un audio del cliente se ve con su
// reproductor y una etiqueta que dice de dónde sale el texto; el servidor de pruebas no tiene proveedor de voz a texto,
// así que la nota llega «Sin transcripción» y el equipo puede escribir lo que dice con «Corregir texto». En computadora
// y en celular, sin errores y cumpliendo las reglas de diseño.
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 3)]).toString('base64');

test('chat: nota de voz con reproductor, etiqueta y corrección del texto por el equipo', async ({
  browser,
}, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const headers = { Origin: base };
  const celular = testInfo.project.name === 'celular';
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`;
  const name = `Voz ${celular ? 'C' : 'E'} ${tag.slice(-4)}`;

  const customerContext = await browser.newContext();
  const customer = customerContext.request;
  await customer.post('/api/auth/register', {
    headers,
    data: { username: `cliente.voz.${tag}`, name, password: 'Password-cliente-2026!' },
  });
  const { conversation } = await (
    await customer.post('/api/conversations', { headers, data: { courseId: 'aves', channel: 'whatsapp' } })
  ).json();
  const sent = await customer.post(`/api/conversations/${conversation.id}/messages`, {
    headers,
    data: { text: '', clientRef: randomUUID(), attachment: { name: 'nota.ogg', type: 'audio/ogg', base64: OGG } },
  });
  expect(sent.status(), await sent.text()).toBe(201);
  const { id } = await sent.json();

  const teamContext = await adminContext(browser);
  const page = await teamContext.newPage();
  const watcher = watch(page);
  await page.goto('/crm');
  await page.locator('.nav [data-view="inbox"]').click();
  await expect(page.locator('#breadcrumb-title')).toHaveText('Conversaciones');
  await page.locator(`.thread[data-conversation="${conversation.id}"]`).click();

  const msg = page.locator(`#history .message[data-id="${id}"]`);
  await expect(msg.locator('audio.attachment-audio')).toHaveAttribute('src', /^\/api\/files\//);
  await expect(msg.locator('.msg-transcript-tag')).toHaveText(/Sin transcripción/);
  // el asistente pidió el mensaje por escrito (sin proveedor de voz a texto)
  await expect(page.locator('#history')).toContainText('no puedo abrir audios');
  await settled(page, '#history');
  await expectNiebla(page, 'inbox-chat', testInfo);

  // el equipo escribe lo que dice la nota: queda como el texto del mensaje, con su etiqueta
  page.once('dialog', dialog => dialog.accept('¿Me pasas el precio del curso de aves?'));
  await msg.locator('[data-action="msg-transcript"]').click();
  await expect(msg.locator('.bubble')).toContainText('¿Me pasas el precio del curso de aves?');
  await expect(msg.locator('.msg-transcript-tag')).toHaveText(/Texto corregido por el equipo/);
  await expect(msg.locator('audio.attachment-audio')).toBeVisible();

  watcher.done();
  await teamContext.close();
  await customerContext.close();
});

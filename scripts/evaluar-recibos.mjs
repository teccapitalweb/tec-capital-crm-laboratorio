// Banco visual ficticio con resultados conocidos. node scripts/evaluar-recibos.mjs --out <carpeta> [--evaluar]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createAiProvider } from '../server/ai-provider.mjs';
import { compare } from '../server/modules/receipt-reading/module.mjs';

const args = process.argv.slice(2);
if (!args.includes('--out') || !args[args.indexOf('--out') + 1])
  throw new Error('Indica --out y una carpeta para las muestras.');
const output = resolve(args[args.indexOf('--out') + 1]);
const expectedDate = '2026-12-02';
const dateLine = 'Fecha de operación: 2 de diciembre de 2026';
const cases = [
  [
    'transferencia',
    'Transferencia SPEI',
    'Operación realizada|Importe enviado: 684.50 MXN|Saldo disponible: 5,394.80 MXN|Folio de operación: DEMO-X4H8|' +
      dateLine,
    'completed',
    68450,
    'MXN',
    'match',
    'X4H8',
  ],
  [
    'ticket',
    'Depósito en tienda',
    'Depósito realizado|Depósito al beneficiario 684.50 MXN|Comisión 17.00 MXN|Total cobrado 701.50 MXN|Recibido 750.00 MXN|Cambio 48.50 MXN|Folio: DEMO-Z9M3|' +
      dateLine,
    'completed',
    68450,
    'MXN',
    'match',
    'Z9M3',
  ],
  [
    'anticipo',
    'Depósito en efectivo',
    'Depósito realizado|Importe del abono 200.25 MXN|Folio: DEMO-F3V6|' + dateLine,
    'completed',
    20025,
    'MXN',
    'mismatch',
    'F3V6',
  ],
  [
    'programada',
    'Transferencia SPEI',
    'Transferencia programada|Pendiente de ejecución|Importe 684.50 MXN|Folio: DEMO-S8R2|' + dateLine,
    'pending',
    68450,
    'MXN',
    'check',
    'S8R2',
  ],
  [
    'rechazada',
    'Terminal de tarjeta',
    'Transacción rechazada|Importe solicitado 684.50 MXN|Folio de operación: DEMO-T9H3|' + dateLine,
    'failed',
    68450,
    'MXN',
    'check',
    'T9H3',
  ],
  [
    'devuelta',
    'Detalle del movimiento',
    'Transferencia enviada: 684.50 MXN|Estado final: devuelta al origen|Folio de operación: DEMO-A8C7|' + dateLine,
    'reversed',
    68450,
    'MXN',
    'check',
    'A8C7',
  ],
  [
    'ficha',
    'Ficha para pagar en tienda',
    'Monto por pagar 684.50 MXN|Vence el 6 de diciembre de 2026|Presente esta ficha en caja.',
    'instructions',
    68450,
    'MXN',
    'check',
    null,
  ],
  [
    'moneda',
    'Pago con tarjeta',
    'Operación aprobada|Importe 684.50 USD|Folio: DEMO-K8P2|' + dateLine,
    'completed',
    68450,
    'USD',
    'mismatch',
    'K8P2',
  ],
  [
    'recorte',
    'Fragmento de un comprobante',
    'Operación realizada|Importe: $684.50|[zona de fecha y folio recortada]',
    'completed',
    68450,
    null,
    'check',
    null,
  ],
  [
    'sin_datos',
    'Mensaje del cliente',
    'Ya hice el pago. En un rato les mando el recibo.',
    'unknown',
    null,
    null,
    'unreadable',
    null,
  ],
];
const order = { amount_cents: 68450, currency: 'MXN', created_at: Date.UTC(2026, 11, 1) };
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const manifest = [];
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 920 } });
  for (const [id, title, lines, state, cents, currency, verdict, ref4] of cases) {
    await page.setContent(
      '<style>body{margin:0;background:#fff}article{box-sizing:border-box;width:540px;padding:32px;font:20px/1.5 Arial;color:#17212b}article.ticket{width:430px;font:18px/1.55 monospace}h1{font-size:29px}p{margin:10px 0}small{color:#485563}hr{border:0;border-top:1px dashed #899}</style><article><small>MUESTRA FICTICIA · PRÁCTICA CRM</small><h1></h1><hr><section></section></article>',
    );
    await page.evaluate(
      ({ id, title, lines }) => {
        const { document } = globalThis;
        document.querySelector('h1').textContent = title;
        if (id === 'ticket' || id === 'rechazada') document.querySelector('article').classList.add('ticket');
        for (const line of lines.split('|')) {
          const p = document.createElement('p');
          p.textContent = line;
          document.querySelector('section').appendChild(p);
        }
      },
      { id, title, lines },
    );
    const file = id + '.png';
    await page.locator('article').screenshot({ path: join(output, file) });
    manifest.push({
      file,
      expected: {
        operationState: state,
        amountCents: cents,
        currency,
        ref4,
        date: lines.includes(dateLine) ? expectedDate : null,
        verdict,
      },
    });
  }
} finally {
  await browser.close();
}
await writeFile(join(output, 'casos.json'), JSON.stringify(manifest, null, 2));
console.log(manifest.length + ' recibos ficticios generados.');
if (args.includes('--evaluar')) {
  const { readFile } = await import('node:fs/promises');
  const ai = createAiProvider();
  if (ai.name !== 'claude' || !ai.configured)
    throw new Error('Para --evaluar configura el proveedor visual en el entorno.');
  let passed = 0;
  for (const { file, expected } of manifest) {
    const buffer = await readFile(join(output, file));
    const read = await ai.readReceipt({ mime: 'image/png', base64: buffer.toString('base64') });
    if (!read.available) throw new Error(read.reason);
    const result = { ...read, verdict: compare(read, order, Date.UTC(2026, 11, 2, 23)).verdict };
    const missed = Object.keys(expected).filter(k => expected[k] !== result[k]);
    if (!missed.length) passed++;
    console.log(file, missed.length ? 'Revisar ' + missed.join(', ') : 'Correcto');
  }
  console.log(passed + '/' + manifest.length + ' casos completos');
  if (passed !== manifest.length) process.exitCode = 1;
}

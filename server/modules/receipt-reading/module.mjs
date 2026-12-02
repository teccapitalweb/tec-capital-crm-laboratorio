// Comprobante leído por la IA (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md). Cuando un cliente manda su comprobante y hay
// un pedido vivo, server/payments.mjs lo deja «pending» para que una persona lo valide. Este módulo, FUERA de cualquier
// transacción, le pide a Claude (visión) sólo el importe, la moneda, la fecha, la forma de pago y los últimos cuatro de
// la referencia, lo compara con el pedido y deja el resultado para que la franja del chat lo muestre ya lleno.
// NUNCA confirma ni rechaza un pago: eso sigue siendo de una persona (rutas de pagos de siempre). Sin IA activa, el
// comprobante se valida a mano, como hasta ahora.
//
// Rutas (con sesión del equipo):
//   GET  /api/receipt-reading/receipts/:id         lo leído y su comparación (o null si todavía no)
//   POST /api/receipt-reading/receipts/:id/retry   volver a intentar una lectura fallida o apagada (sales.charge)
// Reloj: cada 2 s toma hasta 2 comprobantes pendientes sin leer (o atascados más de 3 min).
import { readFile } from 'node:fs/promises';
import { STATE_LABELS, receiptDate } from './reader.mjs';
import { receiptEvidence } from './evidence.mjs';
import { resolve } from 'node:path';

const LIMIT = 2;
const STALE_MS = 3 * 60_000;
const BEFORE_MS = 3 * 24 * 3600_000; // un comprobante fechado hasta tres días antes del pedido sigue siendo creíble
const AFTER_MS = 24 * 3600_000;
const ROUTE = /^\/api\/receipt-reading\/receipts\/([a-f0-9-]{36})(\/retry)?$/;
const METHOD = { transferencia: 'Transferencia', deposito: 'Depósito', oxxo: 'OXXO', tarjeta: 'Tarjeta', otro: 'Otro' };

export const money = (cents, currency = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency, minimumFractionDigits: 2 }).format(cents / 100) +
  ' ' +
  currency;
const dateWords = iso => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    Date.UTC(y, m - 1, d),
  );
};

// Compara lo leído con el pedido. Función pura: {checks, verdict, suggestedReason}. verdict: match | mismatch | check | unreadable.
export function compare(read, order, now = Date.now()) {
  const checks = [];
  let verdict = 'match';
  let suggestedReason = '';
  if (!read || read.legible === false) {
    return {
      checks: [{ key: 'amount', label: 'Monto', value: null, ok: null, detail: 'No se alcanza a leer' }],
      verdict: 'unreadable',
      suggestedReason:
        'No alcanzamos a leer tu comprobante. ¿Nos mandas una foto más clara (completa y sin reflejos), por favor?',
    };
  }
  // Monto
  if (read.amountCents === null || read.amountCents === undefined) {
    verdict = 'check';
    checks.push({ key: 'amount', label: 'Monto', value: null, ok: null, detail: 'No se leyó el importe' });
  } else if (!read.currency) {
    verdict = 'check';
    checks.push({
      key: 'amount',
      label: 'Monto',
      value: String(read.amountCents / 100),
      ok: null,
      detail: 'No se leyó la moneda',
    });
  } else {
    const cur = read.currency || order.currency;
    const value = money(read.amountCents, cur);
    if (cur !== order.currency) {
      checks.push({ key: 'amount', label: 'Monto', value, ok: false, detail: 'El pedido es en ' + order.currency });
      verdict = 'mismatch';
      suggestedReason =
        'El comprobante está en ' + cur + ' y el pedido es de ' + money(order.amount_cents, order.currency) + '.';
    } else if (read.amountCents === order.amount_cents)
      checks.push({ key: 'amount', label: 'Monto', value, ok: true, detail: 'Igual al pedido' });
    else if (read.amountCents < order.amount_cents) {
      const missing = order.amount_cents - read.amountCents;
      checks.push({
        key: 'amount',
        label: 'Monto',
        value,
        ok: false,
        detail: 'El pedido es de ' + money(order.amount_cents, cur) + ' · faltan ' + money(missing, cur),
      });
      verdict = 'mismatch';
      suggestedReason =
        'El comprobante muestra ' +
        value +
        ' y el pedido es de ' +
        money(order.amount_cents, cur) +
        ': faltan ' +
        money(missing, cur) +
        '. Si hiciste otro abono, envíanos también ese comprobante para que el equipo revise ambos.';
    } else {
      verdict = 'check';
      checks.push({
        key: 'amount',
        label: 'Monto',
        value,
        ok: null,
        detail: 'Pagó ' + money(read.amountCents - order.amount_cents, cur) + ' de más: revísalo',
      });
    }
  }
  // Fecha
  if (!receiptDate(read.date)) {
    checks.push({ key: 'date', label: 'Fecha', value: null, ok: null, detail: 'Fecha ausente o inválida' });
    if (verdict === 'match') verdict = 'check';
  } else {
    const [y, m, d] = read.date.split('-').map(Number);
    const t = Date.UTC(y, m - 1, d, 12);
    const inRange = t >= order.created_at - BEFORE_MS && t <= now + AFTER_MS;
    checks.push({
      key: 'date',
      label: 'Fecha',
      value: dateWords(read.date),
      ok: inRange,
      detail: inRange ? 'Dentro del plazo del pedido' : 'No corresponde a este pedido',
    });
    if (!inRange && verdict === 'match') {
      verdict = 'check';
      suggestedReason =
        'La fecha del comprobante (' +
        dateWords(read.date) +
        ') no corresponde a este pedido. ¿Nos mandas el comprobante de este pago, por favor?';
    }
  }
  // Forma de pago y referencia: se muestran; no deciden
  checks.push({
    key: 'method',
    label: 'Forma',
    value: read.method ? METHOD[read.method] || read.method : null,
    ok: read.method ? true : null,
    detail: read.method ? 'Aceptada' : 'No se leyó',
  });
  checks.push({
    key: 'ref',
    label: 'Referencia',
    value: read.ref4 ? '•••• ' + read.ref4 : null,
    ok: null,
    detail: read.ref4 ? 'Para buscarla en el banco' : 'No se leyó',
  });
  const state = Object.hasOwn(STATE_LABELS, read.operationState) ? read.operationState : 'unknown';
  checks.push({
    key: 'state',
    label: 'Operación',
    value: STATE_LABELS[state],
    ok: state === 'completed' ? true : null,
    detail: 'Según el documento',
  });
  if (state !== 'completed') {
    verdict = 'check';
    suggestedReason = 'Con este documento aún debemos comprobar el movimiento. El equipo revisará el pago.';
  }
  return { checks, verdict, suggestedReason };
}

export default {
  name: 'receipt-reading',
  create(host) {
    const { db, fail, json, dataDir } = host;
    const ai = () => host.services.aiProvider;
    const evidence = receiptEvidence(db, dataDir);
    host.services.payments.useReceiptEvidence({
      fingerprint: evidence.fingerprint,
      readerActive: () => ai()?.name === 'claude' && ai().configured,
      readingOf,
    });
    const crm = () => host.services.crm;
    let busy = false;
    const parse = s => {
      try {
        return JSON.parse(s || 'null');
      } catch {
        return null;
      }
    };
    function readingOf(receiptId) {
      const r = db
        .prepare(
          'SELECT r.reading_status,r.reading,o.amount_cents,o.currency,o.created_at FROM receipts r JOIN orders o ON o.id=r.order_id WHERE r.id=?',
        )
        .get(receiptId);
      if (!r || !r.reading_status) return null;
      const data = parse(r.reading) || {};
      const comparison = r.reading_status === 'done' ? compare(data, r, data.at) : {};
      return { status: r.reading_status, ...data, ...comparison, startedAt: undefined };
    }
    function pick() {
      return db
        .prepare(
          `SELECT r.id,r.order_id,r.conversation_id,r.attachment_id,r.created_at,r.reading,a.storage_name,a.mime,a.size,
                  o.amount_cents,o.currency,o.created_at order_created,c.brand_id
           FROM receipts r JOIN attachments a ON a.id=r.attachment_id JOIN orders o ON o.id=r.order_id JOIN conversations c ON c.id=r.conversation_id
           WHERE r.status='pending' AND (r.reading_status IS NULL OR (r.reading_status='working' AND COALESCE(json_extract(r.reading,'$.startedAt'),0)<?))
           ORDER BY r.created_at LIMIT ?`,
        )
        .all(Date.now() - STALE_MS, LIMIT);
    }
    const claim = r =>
      db
        .prepare(
          "UPDATE receipts SET reading_status='working',reading=? WHERE id=? AND (reading_status IS NULL OR reading_status='working')",
        )
        .run(JSON.stringify({ startedAt: Date.now() }), r.id).changes > 0;
    function store(r, status, data) {
      db.prepare("UPDATE receipts SET reading_status=?,reading=? WHERE id=? AND reading_status='working'").run(
        status,
        JSON.stringify({ ...data, at: Date.now() }),
        r.id,
      );
      host.broadcast('conversation', r.conversation_id);
      host.realtime.emit('course_access.changed', { brandId: r.brand_id, data: { brandId: r.brand_id } });
    }
    async function one(r) {
      if (!claim(r)) return;
      const provider = ai();
      if (!provider?.readReceipt) return store(r, 'off', { reason: 'Sin proveedor de IA.' });
      let read;
      try {
        const buffer = await readFile(resolve(dataDir, 'uploads', r.storage_name));
        read = await provider.readReceipt({
          mime: r.mime,
          base64: buffer.toString('base64'),
        });
      } catch (e) {
        console.error('Receipt reading failed', e?.name || 'Error');
        return store(r, 'failed', { reason: provider.explain ? provider.explain(e) : 'Error del proveedor.' });
      }
      if (!read?.available) return store(r, 'off', { reason: read?.reason || 'La IA no está activa.' });
      const order = { amount_cents: r.amount_cents, currency: r.currency, created_at: r.order_created };
      const cmp = compare(read, order);
      store(r, 'done', {
        operationState: read.operationState || 'unknown',
        legible: read.legible !== false,
        amountCents: read.amountCents ?? null,
        currency: read.currency ?? null,
        date: read.date ?? null,
        method: read.method ?? null,
        ref4: read.ref4 ?? null,
        note: read.note || '',
        model: read.model || null,
        ...cmp,
      });
    }
    async function tick() {
      if (busy) return;
      busy = true;
      try {
        await evidence.indexOlder();
        for (const r of pick()) await one(r);
      } finally {
        busy = false;
      }
    }
    function receiptFor(user, id) {
      host.requireStaff(user);
      const r = db.prepare('SELECT id,conversation_id,status FROM receipts WHERE id=?').get(id);
      if (!r) throw fail(404, 'Ese comprobante no existe.');
      const c = host.accessConversation(r.conversation_id, user);
      crm().requireBrand(user, c.brand_id);
      return { r, c };
    }
    function retry(user, id) {
      const { r, c } = receiptFor(user, id);
      if (!host.access.can(user, 'sales.payments.confirm', c.brand_id))
        host.access.require(user, 'sales.charge', c.brand_id);
      if (r.status !== 'pending') throw fail(409, 'Este comprobante ya fue revisado.');
      db.prepare(
        "UPDATE receipts SET reading_status=NULL,reading=NULL WHERE id=? AND reading_status IN ('failed','off','done')",
      ).run(id);
      host.audit(user, 'receipt.reading.retry', id);
      return { ok: true };
    }
    return {
      tick,
      readingOf,
      compare,
      async handle(req, res, path, user) {
        const x = path.match(ROUTE);
        if (x && !x[2] && req.method === 'GET') {
          receiptFor(user, x[1]);
          json(res, 200, { reading: readingOf(x[1]) });
          return true;
        }
        if (x && x[2] && req.method === 'POST') {
          json(res, 200, retry(user, x[1]));
          return true;
        }
        if (path.startsWith('/api/receipt-reading')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
  timers: [{ name: 'lectura', everyMs: 2000, testEveryMs: 100, run: api => api.tick() }],
};

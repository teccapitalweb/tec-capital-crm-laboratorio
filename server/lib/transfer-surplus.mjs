import { conversationQuote } from './agreed-price.mjs';
import { isRealBrand } from './real-mode.mjs';
export const PRICE_CHANGED =
  'Este enlace quedó desactivado por un cambio de tarifa. Usa el nuevo enlace que te envíe el asesor.';

export function recordedSurplus(db, orderId) {
  const saved = db
    .prepare(
      `SELECT e.details FROM payment_events e WHERE e.order_id=? AND
    (e.kind='transfer.reconciled' OR (e.kind='manual.recorded' AND json_extract(e.details,'$.excessCents')>0))
    ORDER BY e.seq DESC LIMIT 1`,
    )
    .get(orderId);
  if (!saved) return null;
  const settlement = { ...JSON.parse(saved.details), reconciled: true };
  const refund = db
    .prepare(
      `SELECT e.details,e.created_at,u.name FROM payment_events e
    LEFT JOIN users u ON u.id=e.actor_id WHERE e.order_id=? AND e.kind='surplus.returned' LIMIT 1`,
    )
    .get(settlement.targetId);
  if (refund) {
    settlement.balanceStatus = 'returned';
    settlement.refund = {
      reference: JSON.parse(refund.details).reference,
      recordedAt: refund.created_at,
      recordedBy: refund.name,
    };
  }
  return settlement;
}

// El excedente pertenece al alumno. La venta y las comisiones sólo usan el importe aplicado al curso.
export function transferSurplus(db, order, c) {
  if (order.kind !== 'course' || order.plan !== 'full') return null;
  const saved = recordedSurplus(db, order.id);
  if (saved) return saved;
  if (
    !['review', 'cancelled', 'pending'].includes(order.status) ||
    !isRealBrand(db, order.brand_id) ||
    c.course_id !== order.course_id ||
    c.edition_id !== order.edition_id
  )
    return null;
  const source = db
    .prepare(
      `SELECT o.* FROM orders o JOIN payment_events e ON e.order_id=o.id AND e.kind='quote.revoked'
    WHERE o.conversation_id=? AND o.opportunity_id=? AND o.edition_id=? AND o.plan='full' AND o.kind='course'
    AND o.status IN ('review','cancelled') ORDER BY e.seq DESC LIMIT 1`,
    )
    .get(c.id, order.opportunity_id, order.edition_id);
  if (!source) return null;
  // Sólo se recupera para conciliación la cancelación que causó el cambio de tarifa.
  if (source.status === 'cancelled' && source.note !== PRICE_CHANGED) return null;
  if (db.prepare('SELECT 1 FROM enrollments WHERE opportunity_id=?').get(order.opportunity_id)) return null;
  const quote = conversationQuote(db, c);
  if (
    !Number.isSafeInteger(quote?.total) ||
    quote.total <= 0 ||
    quote.total >= source.amount_cents ||
    quote.plan === 'per_session'
  )
    return null;
  const open = db
    .prepare(
      "SELECT * FROM orders WHERE conversation_id=? AND status IN ('pending','review') ORDER BY created_at DESC LIMIT 1",
    )
    .get(c.id);
  if (
    open &&
    open.id !== source.id &&
    (open.opportunity_id !== source.opportunity_id ||
      open.edition_id !== source.edition_id ||
      open.currency !== source.currency ||
      open.plan !== 'full' ||
      open.kind !== 'course' ||
      open.amount_cents !== quote.total)
  )
    return null;
  if (order.id !== source.id && order.id !== open?.id) return null;
  return {
    reconciled: false,
    sourceId: source.id,
    sourceRevision: source.revision,
    targetId: open && open.id !== source.id ? open.id : null,
    targetRevision: open && open.id !== source.id ? open.revision : null,
    receivedCents: source.amount_cents,
    appliedCents: quote.total,
    excessCents: source.amount_cents - quote.total,
    currency: source.currency,
  };
}

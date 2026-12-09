// «Qué toca ahora» (docs/PLAN_QUE_TOCA_AHORA.md): arriba de Conversaciones, lo que vende primero, en orden de urgencia y
// con el siguiente paso a un toque. No guarda nada: cada regla se lee de lo que el CRM ya tiene (último mensaje sin
// contestar, lo que el asistente detectó en reply_log, pedidos y comprobantes, pagos sin accesos). Nace encendido para
// todas las marcas; una persona ve sólo las marcas donde puede ver la bandeja (inbox.view).
//
// Rutas (con sesión del equipo):
//   GET /api/que-toca?brand=all|<marca>&limit=      {items, counts, total}
//   GET /api/que-toca/conversations/:id              {item} la razón de una conversación (para la franja del chat), o null
//
// Motivos, del más urgente al menos (una conversación sale una sola vez, con el primero que le toque):
//   pay     el pedido tiene un comprobante por revisar
//   access  pagó, está inscrita y los accesos no han salido (la apertura los tiene encendidos)
//   hot     dudó hace poco («está caro», «no puedo a esa hora», «lo pienso»: el aviso de venta caliente,
//           docs/PLAN_AVISO_VENTA_CALIENTE.md), nadie del equipo le ha escrito desde entonces y no hay pedido vivo
//   wait    el último mensaje es de la persona y lleva más de una hora sin respuesta
//   price   el asistente le dio el precio en los últimos 3 días y no hay pedido vivo
//   think   dijo «lo pienso» (objeción o «después») hace 2 días o más, no escribió después y no hay pedido vivo
const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const WAIT_MS = HOUR;
export const PRICE_WINDOW_MS = 3 * DAY;
export const THINK_AFTER_MS = 2 * DAY;
export const THINK_WINDOW_MS = 7 * DAY;
export const HOT_WINDOW_MS = DAY;
const HOT_LABELS = { price: 'Dice que está caro', time: 'No puede en ese horario', thinking: 'Lo está pensando' };
const RECENT_MS = 14 * DAY;
const ORDER = ['pay', 'access', 'hot', 'wait', 'price', 'think'];
const LIVE_ORDER = new Set(['pending', 'review', 'paid']);
const UUID = /^\/api\/que-toca\/conversations\/([a-f0-9-]{36})$/;

// «25 min», «1 h 20 min», «2 días»: para una persona, sin decimales.
export function ago(ms) {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  const d = Math.floor(h / 24);
  return d === 1 ? '1 día' : d + ' días';
}

// Decide el motivo de una conversación con las columnas de la consulta. Función pura: devuelve {kind, label, action,
// actionLabel, since} o null.
export function reasonOf(c, now = Date.now()) {
  const liveOrder = LIVE_ORDER.has(c.order_status);
  if (c.order_status === 'review')
    return {
      kind: 'pay',
      label: 'Comprobante por revisar',
      action: 'review',
      actionLabel: 'Revisar',
      since: c.order_at,
    };
  if (c.access_pending)
    return {
      kind: 'access',
      label: 'Pagó y no tiene sus accesos',
      action: 'access',
      actionLabel: 'Mandar accesos',
      since: c.order_at,
    };
  if (c.hot_at && now - c.hot_at <= HOT_WINDOW_MS && !liveOrder && !(c.last_agent_at && c.last_agent_at >= c.hot_at))
    return {
      kind: 'hot',
      label: HOT_LABELS[String(c.hot_key || '').split(':')[2]] || 'Está dudando',
      action: 'reply',
      actionLabel: 'Entrar a cerrar la venta',
      since: c.hot_at,
    };
  if (c.last_kind === 'customer' && c.last_at && now - c.last_at >= WAIT_MS)
    return {
      kind: 'wait',
      label: 'Lleva ' + ago(now - c.last_at) + ' esperando',
      action: 'reply',
      actionLabel: 'Responder',
      since: c.last_at,
    };
  if (c.price_at && now - c.price_at <= PRICE_WINDOW_MS && !liveOrder)
    return {
      kind: 'price',
      label: 'Pidió precio · sin pedido',
      action: 'charge',
      actionLabel: 'Mandar enlace de pago',
      since: c.price_at,
    };
  if (
    c.think_at &&
    now - c.think_at >= THINK_AFTER_MS &&
    now - c.think_at <= THINK_WINDOW_MS &&
    !liveOrder &&
    !(c.last_customer_at && c.last_customer_at > c.think_at + 60_000)
  )
    return {
      kind: 'think',
      label: 'Dijo «lo pienso» hace ' + ago(now - c.think_at),
      action: 'followup',
      actionLabel: 'Dar seguimiento',
      since: c.think_at,
    };
  return null;
}

export default {
  name: 'que-toca',
  create(host) {
    const { db, fail, json, access } = host;
    const brandsOf = user => access.brandIds(user, 'inbox.view').filter(id => access.can(user, 'inbox.view', id));
    const SQL = `SELECT c.id,c.brand_id,c.course_id,c.channel,c.status,c.bot_enabled,c.assigned_to,c.updated_at,
        u.name customer_name,co.title course_title,b.name brand_name,ag.name agent_name,
        (SELECT m.sender_kind FROM messages m WHERE m.conversation_id=c.id ORDER BY m.seq DESC LIMIT 1) last_kind,
        (SELECT m.created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.seq DESC LIMIT 1) last_at,
        (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id AND m.sender_kind='customer') last_customer_at,
        (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id AND m.sender_kind='agent') last_agent_at,
        (SELECT n.created_at FROM notifications n WHERE n.conversation_id=c.id AND n.kind='hot' ORDER BY n.created_at DESC LIMIT 1) hot_at,
        (SELECT n.event_key FROM notifications n WHERE n.conversation_id=c.id AND n.kind='hot' ORDER BY n.created_at DESC LIMIT 1) hot_key,
        (SELECT o.status FROM orders o WHERE o.conversation_id=c.id ORDER BY o.created_at DESC,o.rowid DESC LIMIT 1) order_status,
        (SELECT o.created_at FROM orders o WHERE o.conversation_id=c.id ORDER BY o.created_at DESC,o.rowid DESC LIMIT 1) order_at,
        (SELECT MAX(r.created_at) FROM reply_log r WHERE r.conversation_id=c.id AND r.intent='price' AND r.action='replied') price_at,
        (SELECT MAX(r.created_at) FROM reply_log r WHERE r.conversation_id=c.id AND r.intent IN ('objection','later')) think_at,
        EXISTS(SELECT 1 FROM enrollments e JOIN orders o ON o.id=e.order_id JOIN course_access a ON a.edition_id=e.edition_id AND a.enabled=1
               WHERE o.conversation_id=c.id AND e.status='enrolled'
               AND NOT EXISTS(SELECT 1 FROM course_access_deliveries d WHERE d.enrollment_id=e.id AND d.status='sent')) access_pending
      FROM conversations c JOIN users u ON u.id=c.customer_id JOIN courses co ON co.id=c.course_id JOIN brands b ON b.id=c.brand_id
      LEFT JOIN users ag ON ag.id=c.assigned_to
      WHERE c.status!='resolved' AND c.updated_at>=? AND c.brand_id IN (%IN%) %ID%
      ORDER BY c.updated_at DESC LIMIT 400`;
    const rows = (brands, id = null) =>
      brands.length
        ? db
            .prepare(SQL.replace('%IN%', brands.map(() => '?').join(',')).replace('%ID%', id ? 'AND c.id=?' : ''))
            .all(Date.now() - RECENT_MS, ...brands, ...(id ? [id] : []))
        : [];
    const itemOf = (c, r) => ({
      id: c.id,
      kind: r.kind,
      label: r.label,
      action: r.action,
      actionLabel: r.actionLabel,
      since: r.since,
      customerName: c.customer_name,
      courseTitle: c.course_title,
      brandId: c.brand_id,
      brandName: c.brand_name,
      channel: c.channel,
      agentName: c.agent_name || null,
      auto: Boolean(c.bot_enabled),
    });
    function list(user, brand, limit) {
      host.requireStaff(user);
      let brands = brandsOf(user);
      if (brand && brand !== 'all') {
        if (!brands.includes(brand)) throw fail(404, 'Marca no disponible.');
        brands = [brand];
      }
      const now = Date.now();
      const items = [];
      for (const c of rows(brands)) {
        const r = reasonOf(c, now);
        if (r) items.push(itemOf(c, r));
      }
      items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.since || 0) - (b.since || 0));
      const counts = { all: items.length };
      for (const k of ORDER) counts[k] = items.filter(i => i.kind === k).length;
      const n = Math.min(100, Math.max(1, Number(limit) || 6));
      return { items: items.slice(0, n), counts, total: items.length, now };
    }
    function one(user, id) {
      host.requireStaff(user);
      const c = host.accessConversation(id, user);
      if (!brandsOf(user).includes(c.brand_id)) throw fail(404, 'Conversación no disponible.');
      const row = rows([c.brand_id], id)[0];
      const r = row ? reasonOf(row) : null;
      return r ? itemOf(row, r) : null;
    }
    return {
      list,
      one,
      async handle(req, res, path, user, url) {
        if (path === '/api/que-toca' && req.method === 'GET') {
          json(res, 200, list(user, url.searchParams.get('brand') || 'all', url.searchParams.get('limit')));
          return true;
        }
        const x = path.match(UUID);
        if (x && req.method === 'GET') {
          json(res, 200, { item: one(user, x[1]) });
          return true;
        }
        if (path.startsWith('/api/que-toca')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};

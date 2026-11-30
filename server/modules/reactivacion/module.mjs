// «Reactivación» (docs/PLAN_REACTIVACION.md): los que pidieron precio o informes y no compraron, retomados solos con una
// secuencia de seguimiento. A quién retomar y lo que se recupera se LEE de lo que ya hay (reply_log, orders,
// sequence_enrollments); inscribir reutiliza las secuencias (`host.module('sequences').enroll`, que respeta consentimiento,
// listas de exclusión, curso ya pagado y «ya está en una secuencia»). Lo único que se guarda es el ajuste de la
// reactivación AUTOMÁTICA por marca. Nada se manda sin que el equipo lo encienda; el reloj inscribe por lotes con tope.
//
// Rutas (con sesión del equipo; alcance por marca):
//   GET  /api/reactivacion?brand=all|<id>     {brand, canRun, pool, sequences, recovered, settings}
//   POST /api/reactivacion/enroll             {conversationIds[], sequenceId, clientRef} → {enrolled[], skipped[]}
//   PUT  /api/reactivacion/settings           {brandId, enabled, sequenceId, minDays, dailyCap, expectedRevision}
// Reloj: cada hora inscribe a los fríos nuevos de las marcas con la reactivación automática encendida (hasta el tope).
import { localParts, dayStart } from '../resumen-diario/module.mjs';

const DAY = 24 * 3600_000;
const MAX_BATCH = 200;
const BOUND_DAYS = 120; // no se retoma a alguien que pidió precio hace más de 4 meses
const SPEAKS = new Set(['templates', 'autonomous']);

// Grupo por antigüedad desde que pidió precio/informes. Función pura.
export function ageBucket(days) {
  if (days < 7) return 'd3_7';
  if (days < 30) return 'd7_30';
  return 'd30';
}
export const BUCKETS = [
  ['d3_7', 'Hace 3–7 días'],
  ['d7_30', 'Hace 7–30 días'],
  ['d30', 'Hace +30 días'],
];

export default {
  name: 'reactivacion',
  create(host) {
    const { db, fail, json, access, audit } = host;
    const sequences = () => host.module('sequences');
    const brandsOf = user => access.brandIds(user, 'inbox.view').filter(id => access.can(user, 'inbox.view', id));
    const tzOf = brandId =>
      db.prepare('SELECT timezone FROM operation_settings WHERE brand_id=?').get(brandId)?.timezone ||
      'America/Mexico_City';
    // El asistente de la marca «habla solo» (hace falta para que una secuencia envíe): automatización encendida y modo
    // plantillas o autónomo. Igual que la condición de las secuencias.
    const canRun = brandId =>
      Boolean(host.services.automation?.enabledFor?.(brandId)) &&
      SPEAKS.has(host.services.replies?.settings?.(brandId)?.mode);
    const brandName = id => db.prepare('SELECT name FROM brands WHERE id=?').get(id)?.name || id;

    const IN = n => Array(n).fill('?').join(',');

    // ---- a quién retomar: pidió precio/informes, sin pedido vivo, sin secuencia viva, conversación dormida y abierta
    function poolRows(brands, minDays, now) {
      if (!brands.length) return [];
      const sql = `SELECT c.id,c.brand_id,c.course_id,c.channel,u.name customer_name,co.title course_title,b.name brand_name,
          (SELECT MAX(r.created_at) FROM reply_log r WHERE r.conversation_id=c.id AND r.intent IN ('price','enroll') AND r.action='replied') cold_at,
          (SELECT r2.intent FROM reply_log r2 WHERE r2.conversation_id=c.id AND r2.intent IN ('price','enroll') AND r2.action='replied' ORDER BY r2.created_at DESC LIMIT 1) cold_intent
        FROM conversations c JOIN users u ON u.id=c.customer_id JOIN courses co ON co.id=c.course_id JOIN brands b ON b.id=c.brand_id
        WHERE c.status!='resolved' AND c.brand_id IN (${IN(brands.length)}) AND c.updated_at<=?
          AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.conversation_id=c.id AND o.status IN ('pending','review','paid'))
          AND NOT EXISTS(SELECT 1 FROM sequence_enrollments se WHERE se.conversation_id=c.id AND se.state IN ('active','paused'))
        ORDER BY c.updated_at ASC LIMIT 600`;
      return db
        .prepare(sql)
        .all(...brands, now - minDays * DAY)
        .filter(r => r.cold_at && now - r.cold_at <= BOUND_DAYS * DAY && now - r.cold_at >= minDays * DAY)
        .map(r => ({
          id: r.id,
          brandId: r.brand_id,
          brandName: r.brand_name,
          customerName: r.customer_name,
          courseTitle: r.course_title,
          channel: r.channel,
          coldAt: r.cold_at,
          days: Math.floor((now - r.cold_at) / DAY),
          bucket: ageBucket(Math.floor((now - r.cold_at) / DAY)),
          intent: r.cold_intent === 'enroll' ? 'pidió inscribirse' : 'pidió precio',
        }));
    }

    function sequencesFor(brands) {
      if (!brands.length) return [];
      return db
        .prepare(
          `SELECT id,title,brand_id FROM sequences WHERE brand_id IN (${IN(brands.length)}) AND enabled=1 AND archived_at IS NULL ORDER BY updated_at DESC`,
        )
        .all(...brands)
        .map(s => ({ id: s.id, title: s.title, brandId: s.brand_id }));
    }

    // ---- lo que se recupera: de los reactivados en los últimos 30 días
    function recovered(brands, now) {
      if (!brands.length)
        return { reactivados: 0, volvieron: 0, inscribirse: 0, pagaron: 0, amountCents: 0, currency: 'MXN' };
      const since = now - 30 * DAY;
      const r = db
        .prepare(
          `SELECT count(*) reactivados,
             COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=e.conversation_id AND m.sender_kind='customer' AND m.created_at>e.started_at) THEN 1 ELSE 0 END),0) volvieron,
             COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM orders o WHERE o.conversation_id=e.conversation_id AND o.created_at>e.started_at AND o.status IN ('pending','review','paid')) THEN 1 ELSE 0 END),0) inscribirse,
             COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM orders o WHERE o.conversation_id=e.conversation_id AND o.status='paid' AND o.paid_at>e.started_at) THEN 1 ELSE 0 END),0) pagaron
           FROM sequence_enrollments e
           WHERE e.brand_id IN (${IN(brands.length)}) AND e.source LIKE 'reactivation%' AND e.started_at>=?`,
        )
        .get(...brands, since);
      const money = db
        .prepare(
          `SELECT COALESCE(SUM(o.amount_cents),0) cents,MAX(o.currency) cur FROM orders o
           WHERE o.status='paid' AND o.brand_id IN (${IN(brands.length)}) AND EXISTS(
             SELECT 1 FROM sequence_enrollments e WHERE e.conversation_id=o.conversation_id AND e.source LIKE 'reactivation%' AND e.started_at>=? AND o.paid_at>e.started_at)`,
        )
        .get(...brands, since);
      return {
        reactivados: r.reactivados,
        volvieron: r.volvieron,
        inscribirse: r.inscribirse,
        pagaron: r.pagaron,
        amountCents: money.cents,
        currency: money.cur || 'MXN',
      };
    }

    // ---- ajuste de la reactivación automática por marca
    const settingsOf = brandId => {
      const s = db.prepare('SELECT * FROM reactivation_settings WHERE brand_id=?').get(brandId);
      return s
        ? { ...s, enabled: Boolean(s.enabled) }
        : { brand_id: brandId, enabled: false, sequence_id: null, min_days: 3, daily_cap: 20, revision: 0 };
    };
    function saveSettings(user, input) {
      host.requireStaff(user);
      const brandId = String(input.brandId || '');
      if (!brandsOf(user).includes(brandId)) throw fail(404, 'Marca no disponible.');
      const cur = settingsOf(brandId);
      if (Number(input.expectedRevision) !== cur.revision)
        throw fail(409, 'Alguien cambió este ajuste mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const enabled = input.enabled === true || input.enabled === 1;
      // Encender la reactivación automática manda mensajes solos a clientes: sólo administración.
      if (enabled && user.role !== 'admin')
        throw fail(403, 'Encender la reactivación automática lo hace administración.', { code: 'admin_only' });
      const minDays = Number(input.minDays ?? cur.min_days);
      if (!Number.isInteger(minDays) || minDays < 1 || minDays > 90)
        throw fail(400, 'Los días deben ir de 1 a 90.', { field: 'minDays' });
      const dailyCap = Number(input.dailyCap ?? cur.daily_cap);
      if (!Number.isInteger(dailyCap) || dailyCap < 1 || dailyCap > 500)
        throw fail(400, 'El tope diario debe ir de 1 a 500.', { field: 'dailyCap' });
      let sequenceId = input.sequenceId === undefined ? cur.sequence_id : input.sequenceId || null;
      if (enabled && !sequenceId) throw fail(400, 'Elige la secuencia con la que retomar.', { field: 'sequenceId' });
      if (sequenceId && !sequencesFor([brandId]).some(s => s.id === sequenceId))
        throw fail(400, 'Elige una secuencia encendida de esta marca.', { field: 'sequenceId' });
      const t = Date.now();
      db.prepare(
        `INSERT INTO reactivation_settings(brand_id,enabled,sequence_id,min_days,daily_cap,revision,updated_by,updated_at) VALUES(?,?,?,?,?,1,?,?)
         ON CONFLICT(brand_id) DO UPDATE SET enabled=excluded.enabled,sequence_id=excluded.sequence_id,min_days=excluded.min_days,daily_cap=excluded.daily_cap,revision=reactivation_settings.revision+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      ).run(brandId, enabled ? 1 : 0, sequenceId, minDays, dailyCap, user.id, t);
      audit(user, 'reactivacion.settings', brandId);
      return settingsOf(brandId);
    }

    // ---- reactivar en lote (manual)
    function enrollMany(user, input, { source = 'reactivation', userId } = {}) {
      const ids = Array.isArray(input.conversationIds) ? input.conversationIds.slice(0, MAX_BATCH) : [];
      const sequenceId = String(input.sequenceId || '');
      const seq = db.prepare('SELECT id,brand_id,enabled,archived_at FROM sequences WHERE id=?').get(sequenceId);
      if (!seq || !seq.enabled || seq.archived_at)
        throw fail(400, 'Elige una secuencia encendida.', { field: 'sequenceId' });
      if (!brandsOf(user).includes(seq.brand_id)) throw fail(404, 'Secuencia no disponible.');
      const ref = String(input.clientRef || '').slice(0, 80);
      const enrolled = [];
      const skipped = [];
      const seqApi = sequences();
      for (const id of ids) {
        let conv;
        try {
          conv = host.accessConversation(id, user);
        } catch {
          skipped.push({ id, reason: 'not_found' });
          continue;
        }
        if (conv.brand_id !== seq.brand_id) {
          skipped.push({ id, reason: 'other_brand' });
          continue;
        }
        const out = seqApi.enroll({ brand_id: conv.brand_id, id: conv.id }, sequenceId, {
          source,
          userId: userId || user.id,
          clientRef: ref ? ref + ':' + id : null,
        });
        if (out.enrollment) enrolled.push(id);
        else skipped.push({ id, reason: out.refused || 'refused' });
      }
      if (userId === undefined) audit(user, 'reactivacion.enroll', seq.brand_id);
      return { enrolled, skipped };
    }

    function view(user, brandParam) {
      host.requireStaff(user);
      const all = brandsOf(user);
      const brands = brandParam && brandParam !== 'all' ? (all.includes(brandParam) ? [brandParam] : []) : all;
      if (brandParam && brandParam !== 'all' && !all.includes(brandParam)) throw fail(404, 'Marca no disponible.');
      const now = Date.now();
      // el umbral de días para el pool: el ajuste de la marca si hay una sola, o 3 por omisión
      const minDays = brands.length === 1 ? settingsOf(brands[0]).min_days : 3;
      const items = poolRows(brands, minDays, now);
      const counts = { all: items.length };
      for (const [k] of BUCKETS) counts[k] = items.filter(i => i.bucket === k).length;
      const single = brands.length === 1 ? brands[0] : null;
      return {
        brand: brandParam || 'all',
        canRun: single ? canRun(single) : brands.some(canRun),
        pool: { items: items.slice(0, 100), counts, total: items.length, minDays },
        sequences: sequencesFor(brands),
        recovered: recovered(brands, now),
        settings: single ? { ...settingsOf(single), brandName: brandName(single), canRun: canRun(single) } : null,
      };
    }

    // ---- reloj: inscribe a los fríos nuevos de las marcas con la reactivación automática encendida
    let busy = false;
    function autoCountToday(brandId, now) {
      const start = dayStart(now, tzOf(brandId));
      return db
        .prepare(
          "SELECT count(*) n FROM sequence_enrollments WHERE brand_id=? AND source='reactivation-auto' AND started_at>=?",
        )
        .get(brandId, start).n;
    }
    async function tick() {
      if (busy) return;
      busy = true;
      try {
        const now = Date.now();
        const rows = db
          .prepare('SELECT brand_id,sequence_id,min_days,daily_cap FROM reactivation_settings WHERE enabled=1')
          .all();
        for (const s of rows) {
          if (!s.sequence_id || !canRun(s.brand_id)) continue;
          const seq = db.prepare('SELECT id,enabled,archived_at FROM sequences WHERE id=?').get(s.sequence_id);
          if (!seq || !seq.enabled || seq.archived_at) continue;
          const left = s.daily_cap - autoCountToday(s.brand_id, now);
          if (left <= 0) continue;
          const pool = poolRows([s.brand_id], s.min_days, now).slice(0, left);
          const seqApi = sequences();
          for (const it of pool) {
            try {
              seqApi.enroll({ brand_id: s.brand_id, id: it.id }, s.sequence_id, {
                source: 'reactivation-auto',
                clientRef: 'react-auto:' + it.id + ':' + localParts(now, tzOf(s.brand_id)).key,
              });
            } catch (e) {
              console.error('Reactivation auto-enroll failed', e?.name || 'Error');
            }
          }
        }
      } finally {
        busy = false;
      }
    }

    return {
      view,
      saveSettings,
      enrollMany,
      recovered,
      poolRows,
      tick,
      async handle(req, res, path, user, url) {
        if (path === '/api/reactivacion' && req.method === 'GET') {
          json(res, 200, view(user, url.searchParams.get('brand') || 'all'));
          return true;
        }
        if (path === '/api/reactivacion/enroll' && req.method === 'POST') {
          json(res, 200, enrollMany(user, await host.body(req)));
          return true;
        }
        if (path === '/api/reactivacion/settings' && req.method === 'PUT') {
          json(res, 200, { settings: saveSettings(user, await host.body(req)) });
          return true;
        }
        if (path.startsWith('/api/reactivacion')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
  timers: [{ name: 'reloj', everyMs: 3600_000, testEveryMs: 400, run: api => api.tick() }],
};

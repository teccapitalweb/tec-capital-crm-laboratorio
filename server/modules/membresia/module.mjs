// Membresía por marca (docs/PLAN_MEMBRESIA.md): la ficha del club o plataforma de cursos grabados de cada consultora.
// El asistente la menciona UNA vez por conversación, al final de una respuesta, en los momentos en que sirve («lo
// pienso», «está caro», «no puedo a esa hora», grabaciones, otros cursos o las gracias de quien ya pagó). Apagada por
// omisión y vacía: los datos los escribe una persona de la empresa; nada se copia de una página ni se inventa. Nunca es
// un envío por su cuenta: sólo acompaña una respuesta a un mensaje del cliente.
//
// Rutas (con sesión del equipo; alcance por marca):
//   GET  /api/membresia                 {canManage, moments, limits, brands[]} · cada marca con su ficha, lo que falta,
//                                       cómo lo diría el asistente y cuántas veces se mencionó en 30 días
//   PUT  /api/membresia/:brandId        {enabled, name, url, summary, monthly, annual, includes, liveDiscountPct, trial,
//                                       expectedRevision} → guarda la ficha (sólo administración)
//   POST /api/membresia/preview         {brandId, moment, …ficha} → {text}: cómo lo diría, sin guardar (administración)
// La lectura de la ficha y las reglas viven en server/lib/membership.mjs; el texto, en server/reply-copy.mjs.
// Tiempo real: 'membresia.changed' {brandId}.
import * as copy from '../../reply-copy.mjs';
import { forBrand } from '../../lib/real-mode.mjs';
import {
  LIMITS,
  MOMENTS,
  cleanMembership,
  isFieldError,
  membershipMissing,
  membershipOf,
  membershipReady,
} from '../../lib/membership.mjs';

const BRAND_ID = /^\/api\/membresia\/([A-Za-z0-9_-]{1,64})$/;
const MONTH = 30 * 24 * 3600_000;

export default {
  name: 'membresia',
  create(host) {
    const { db, fail, json, body, audit } = host;
    const { crm } = host.services;
    const isAdmin = user => user?.role === 'admin';
    const brandsOf = user => crm.brandsFor(user);
    const scope = (user, brandId) => {
      const brand = brandsOf(user).find(b => b.id === brandId);
      if (!brand) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      return brand;
    };
    // El estilo con el que habla el asistente de esa marca (emojis y tono), para que la vista previa sea la de verdad.
    const styleOf = brandId => {
      const s = host.services.replies?.settings?.(brandId) || {};
      return {
        style: { emojis: s.emojis !== 0 && s.emojis !== false, tone: s.tone === 'sereno' ? 'sereno' : 'vendedor' },
      };
    };
    const say = (brandId, m, moment) =>
      membershipReady(m) ? forBrand(db, brandId, copy.membership(styleOf(brandId), m, moment)) : '';
    const mentions = brandId => {
      try {
        return db
          .prepare(
            `SELECT count(*) n FROM reply_log WHERE brand_id=? AND action='replied' AND created_at>=? AND sources LIKE '%"type":"membership"%'`,
          )
          .get(brandId, Date.now() - MONTH).n;
      } catch {
        return 0;
      }
    };
    const emit = brandId => {
      try {
        host.realtime.emit('membresia.changed', { brandId, data: { brandId } });
      } catch {}
    };

    function card(brand) {
      const m = membershipOf(db, brand.id);
      return {
        brandId: brand.id,
        brandName: brand.name,
        enabled: m.enabled === 1,
        name: m.name,
        url: m.url,
        summary: m.summary,
        monthly: m.monthly_cents ? m.monthly_cents / 100 : null,
        annual: m.annual_cents ? m.annual_cents / 100 : null,
        currency: m.currency || 'MXN',
        includes: m.includes,
        liveDiscountPct: m.live_discount_pct,
        trial: m.trial,
        revision: m.revision,
        updatedAt: m.updated_at || null,
        updatedByName: m.updated_by
          ? db.prepare('SELECT name FROM users WHERE id=?').get(m.updated_by)?.name || null
          : null,
        ready: membershipReady(m),
        missing: membershipMissing(m),
        preview: say(brand.id, m, 'later'),
        mentions30: mentions(brand.id),
      };
    }

    function view(user) {
      host.requireStaff(user);
      return {
        canManage: isAdmin(user),
        moments: Object.entries(MOMENTS).map(([id, label]) => ({ id, label })),
        limits: LIMITS,
        brands: brandsOf(user).map(card),
      };
    }

    const cleaned = input => {
      try {
        return cleanMembership(input);
      } catch (e) {
        if (isFieldError(e)) throw fail(400, e.message, { field: e.field, code: 'invalid_field' });
        throw e;
      }
    };

    function save(user, brandId, input) {
      host.requireAdmin(user);
      const brand = scope(user, brandId);
      const current = membershipOf(db, brandId);
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision !== current.revision)
        throw fail(409, 'Alguien cambió esta ficha mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const m = cleaned(input);
      if (m.enabled && !membershipReady(m))
        throw fail(400, 'Para que el asistente la mencione falta ' + membershipMissing(m).join(' y ') + '.', {
          code: 'not_ready',
          field: m.name ? 'url' : 'name',
        });
      const t = Date.now();
      db.prepare(
        `INSERT INTO brand_memberships(brand_id,enabled,name,url,summary,monthly_cents,annual_cents,currency,includes,live_discount_pct,trial,revision,updated_by,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)
         ON CONFLICT(brand_id) DO UPDATE SET enabled=excluded.enabled,name=excluded.name,url=excluded.url,summary=excluded.summary,
           monthly_cents=excluded.monthly_cents,annual_cents=excluded.annual_cents,currency=excluded.currency,includes=excluded.includes,
           live_discount_pct=excluded.live_discount_pct,trial=excluded.trial,revision=brand_memberships.revision+1,
           updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      ).run(
        brandId,
        m.enabled,
        m.name,
        m.url,
        m.summary,
        m.monthly_cents,
        m.annual_cents,
        m.currency,
        m.includes,
        m.live_discount_pct,
        m.trial,
        user.id,
        t,
      );
      audit(user, m.enabled ? 'membresia.on' : 'membresia.saved', brandId);
      emit(brandId);
      return card(brand);
    }

    function preview(user, input) {
      host.requireAdmin(user);
      const brand = scope(user, String(input.brandId || ''));
      const moment = Object.hasOwn(MOMENTS, input.moment) ? input.moment : 'later';
      const m = cleaned(input);
      return { text: say(brand.id, m, moment), missing: membershipMissing(m) };
    }

    return {
      view,
      save,
      async handle(req, res, path, user, url) {
        void url;
        if (path === '/api/membresia' && req.method === 'GET') {
          json(res, 200, view(user));
          return true;
        }
        if (path === '/api/membresia/preview' && req.method === 'POST') {
          json(res, 200, preview(user, await body(req)));
          return true;
        }
        const m = path.match(BRAND_ID);
        if (m && req.method === 'PUT') {
          json(res, 200, { brand: save(user, m[1], await body(req)) });
          return true;
        }
        if (path.startsWith('/api/membresia')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};

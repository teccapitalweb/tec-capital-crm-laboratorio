// «Mi meta» (docs/PLAN_MI_META.md): el tablero del vendedor. Sumando las marcas que la persona puede ver (inbox.view),
// cómo va este mes contra su meta: inscripciones (pedidos pagados) y monto, el embudo del mes (conversaciones →
// pidieron precio → pidieron inscribirse → inscritos) y «Para llegar a la meta» (los tres chats más cerca de venderse,
// de «Qué toca ahora»). La meta la pone cada persona por marca; es mensual y permanente. Nada de esto sale a clientes.
//
// Las cifras usan las MISMAS definiciones de Analítica, del resumen de la semana y del resumen diario; aquí sólo cambia
// la ventana a «el mes en curso» en la zona de cada marca. No se guarda ninguna cifra: se lee de orders, conversations y
// reply_log al pedir el tablero. Lo único que se guarda es la meta (sales_goals).
//
// Rutas (con sesión del equipo; cada persona ve y edita sólo lo suyo):
//   GET   /api/metas              {month, totals, brands[], funnel, todo[]}
//   PUT   /api/metas/:brandId     {enrollments, amount, expectedRevision} → guarda la meta de esa marca
import { localParts, dayStart } from '../resumen-diario/module.mjs';

const DAY = 24 * 3600_000;
const BRAND_ID = /^\/api\/metas\/([A-Za-z0-9_-]{1,64})$/;
const MAX_ENROLL = 100_000;
const MAX_AMOUNT_CENTS = 100_000_000_00; // 100 millones de pesos

// Inicio del mes local (en ms) del instante dado, en la zona tz. Paso a paso por día para no tropezar con el horario
// de verano (cada paso se realinea a la medianoche local).
export function monthStart(now, tz) {
  let t = dayStart(now, tz);
  let guard = 40;
  while (localParts(t, tz).d !== 1 && guard-- > 0) t = dayStart(t - DAY, tz);
  return t;
}
// Datos del mes en curso: inicio, etiqueta, día del mes, días del mes y los que quedan (hoy incluido no, resto sí).
export function monthWindow(now, tz) {
  const p = localParts(now, tz);
  const daysInMonth = new Date(Date.UTC(p.y, p.m, 0)).getUTCDate();
  let label;
  try {
    label = new Intl.DateTimeFormat('es-MX', { timeZone: tz, month: 'long' }).format(now);
  } catch {
    label = new Intl.DateTimeFormat('es-MX', { month: 'long' }).format(now);
  }
  return { from: monthStart(now, tz), label, day: p.d, daysInMonth, remaining: Math.max(0, daysInMonth - p.d) };
}
// Cómo va el avance contra la meta. Función pura.
//   state: 'none' (sin meta) · 'done' (ya la alcanzó) · 'ok' (proyecta llegar) · 'warn' (a medias) · 'bad' (muy atrás)
//   perDay: inscripciones por día hasta hoy · projected: a ese ritmo, cuántas al cerrar el mes
//   needPerDay: cuántas por día hacen falta en lo que queda para llegar
export function paceOf(done, goal, day, daysInMonth) {
  const perDay = day > 0 ? done / day : 0;
  const projected = perDay * daysInMonth;
  const remainingDays = Math.max(1, daysInMonth - day);
  const needPerDay = goal > 0 ? Math.max(0, (goal - done) / remainingDays) : 0;
  let state = 'none';
  if (goal > 0)
    state = done >= goal ? 'done' : projected >= goal * 0.95 ? 'ok' : projected >= goal * 0.6 ? 'warn' : 'bad';
  return { state, perDay, projected, needPerDay };
}

export default {
  name: 'metas',
  create(host) {
    const { db, fail, json, access, audit } = host;
    const queToca = () => host.module('que-toca');
    const brandsOf = user => access.brandIds(user, 'inbox.view').filter(id => access.can(user, 'inbox.view', id));
    const tzOf = brandId =>
      db.prepare('SELECT timezone FROM operation_settings WHERE brand_id=?').get(brandId)?.timezone ||
      'America/Mexico_City';
    const goalOf = (userId, brandId) =>
      db
        .prepare('SELECT goal_enrollments, goal_amount_cents, revision FROM sales_goals WHERE user_id=? AND brand_id=?')
        .get(userId, brandId) || { goal_enrollments: 0, goal_amount_cents: 0, revision: 0 };

    // Cifras del mes en curso de una marca (mismas definiciones que el resumen; ventana = el mes).
    function monthMetrics(brandId, now = Date.now()) {
      const tz = tzOf(brandId);
      const w = monthWindow(now, tz);
      const conversations = db
        .prepare('SELECT count(*) n FROM conversations WHERE brand_id=? AND created_at>=? AND created_at<?')
        .get(brandId, w.from, now).n;
      const logs = db
        .prepare('SELECT conversation_id,intent FROM reply_log WHERE brand_id=? AND created_at>=? AND created_at<?')
        .all(brandId, w.from, now);
      const distinct = intent => new Set(logs.filter(r => r.intent === intent).map(r => r.conversation_id)).size;
      const pay = db
        .prepare(
          "SELECT count(*) n,COALESCE(SUM(amount_cents),0) cents,MAX(currency) cur FROM orders WHERE brand_id=? AND status='paid' AND paid_at>=? AND paid_at<?",
        )
        .get(brandId, w.from, now);
      return {
        tz,
        window: w,
        conversations,
        price: distinct('price'),
        enroll: distinct('enroll'),
        inscritos: pay.n,
        amountCents: pay.cents,
        currency: pay.cur || 'MXN',
      };
    }

    function brandRow(user, brandId, now) {
      const brand = db.prepare('SELECT id,name FROM brands WHERE id=?').get(brandId);
      const m = monthMetrics(brandId, now);
      const g = goalOf(user.id, brandId);
      const pace = paceOf(m.inscritos, g.goal_enrollments, m.window.day, m.window.daysInMonth);
      return {
        id: brandId,
        name: brand?.name || brandId,
        inscritos: m.inscritos,
        amountCents: m.amountCents,
        currency: m.currency,
        goalEnrollments: g.goal_enrollments,
        goalAmountCents: g.goal_amount_cents,
        revision: g.revision,
        state: pace.state,
        needPerDay: Math.round(pace.needPerDay * 10) / 10,
        price: m.price,
        enroll: m.enroll,
        conversations: m.conversations,
      };
    }

    function view(user, now = Date.now()) {
      host.requireStaff(user);
      const brands = brandsOf(user);
      const primaryTz = brands.length ? tzOf(brands[0]) : 'America/Mexico_City';
      const month = monthWindow(now, primaryTz);
      const rows = brands.map(id => brandRow(user, id, now));
      const sum = k => rows.reduce((n, r) => n + (r[k] || 0), 0);
      const totalGoal = sum('goalEnrollments');
      const totalDone = sum('inscritos');
      const pace = paceOf(totalDone, totalGoal, month.day, month.daysInMonth);
      const totals = {
        inscritos: totalDone,
        amountCents: sum('amountCents'),
        currency: rows[0]?.currency || 'MXN',
        goalEnrollments: totalGoal,
        goalAmountCents: sum('goalAmountCents'),
        state: pace.state,
        perDay: Math.round(pace.perDay * 10) / 10,
        projected: Math.round(pace.projected),
        needPerDay: Math.round(pace.needPerDay * 10) / 10,
      };
      const funnel = {
        conversations: sum('conversations'),
        price: sum('price'),
        enroll: sum('enroll'),
        inscritos: totalDone,
      };
      let todo = [];
      const qt = queToca();
      if (qt) {
        try {
          todo = qt.list(user, 'all', 3).items.map(i => ({
            id: i.id,
            customerName: i.customerName,
            courseTitle: i.courseTitle,
            brandName: i.brandName,
            brandId: i.brandId,
            channel: i.channel,
            label: i.label,
            action: i.action,
            actionLabel: i.actionLabel,
          }));
        } catch {
          todo = [];
        }
      }
      return { month, totals, brands: rows, funnel, todo };
    }

    function save(user, brandId, input) {
      host.requireStaff(user);
      if (!brandsOf(user).includes(brandId)) throw fail(404, 'Marca no disponible.');
      const cur = goalOf(user.id, brandId);
      if (Number(input.expectedRevision) !== cur.revision)
        throw fail(409, 'Alguien cambió esta meta mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const enroll = Number(input.enrollments);
      if (!Number.isInteger(enroll) || enroll < 0 || enroll > MAX_ENROLL)
        throw fail(400, 'La meta de inscripciones debe ser un número entero de 0 a 100 000.', { field: 'enrollments' });
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) > MAX_AMOUNT_CENTS)
        throw fail(400, 'La meta de monto no es válida.', { field: 'amount' });
      const amountCents = Math.round(amount * 100);
      const t = Date.now();
      db.prepare(
        `INSERT INTO sales_goals(user_id,brand_id,goal_enrollments,goal_amount_cents,revision,updated_at) VALUES(?,?,?,?,1,?)
         ON CONFLICT(user_id,brand_id) DO UPDATE SET goal_enrollments=excluded.goal_enrollments,goal_amount_cents=excluded.goal_amount_cents,revision=sales_goals.revision+1,updated_at=excluded.updated_at`,
      ).run(user.id, brandId, enroll, amountCents, t);
      audit(user, 'metas.goal', brandId);
      return brandRow(user, brandId, t);
    }

    return {
      view,
      save,
      monthMetrics,
      async handle(req, res, path, user, url) {
        void url;
        if (path === '/api/metas' && req.method === 'GET') {
          json(res, 200, view(user));
          return true;
        }
        const m = path.match(BRAND_ID);
        if (m && req.method === 'PUT') {
          json(res, 200, { brand: save(user, m[1], await host.body(req)) });
          return true;
        }
        if (path.startsWith('/api/metas')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};

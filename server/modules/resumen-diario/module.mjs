// Resumen diario (docs/PLAN_RESUMEN_DIARIO.md): cada noche, a la hora que elige cada persona del equipo, le llega cómo le
// fue al día a cada marca (conversaciones, precio e inscripción, pagos, cuánto contestó el asistente solo, sin respuesta
// ahora) y «qué toca mañana» (los tres chats más urgentes de «Qué toca ahora»). Nada sale a clientes. Las cifras usan
// las mismas definiciones de Analítica y del resumen de la semana; aquí sólo se cambia la ventana (hoy contra ayer).
//
// Cómo llega: 'app' = un aviso en la lista de avisos del CRM (y push si la persona lo activó) con el texto completo
// guardado aquí; 'whatsapp' = la plantilla aprobada «resumen_diario» (8 datos) por el número real de la marca al
// teléfono que la persona guardó. Sin plantilla aprobada o sin número real, ese día llega como aviso en la app y se
// dice por qué. Un resumen por persona, marca y día: un reinicio no lo repite.
//
// Rutas (con sesión del equipo; cada persona configura sólo el suyo):
//   GET  /api/resumen-diario                 {settings, brands, template, runs, preview}
//   PUT  /api/resumen-diario                 {enabled, hour, minute, scope, brandId, parts, channel, phone, expectedRevision}
//   POST /api/resumen-diario/send-now        {clientRef} → manda ahora el resumen de hoy (hasta este momento)
//   GET  /api/resumen-diario/preview?brand=  {text} cómo quedaría ahora mismo
// Reloj: cada minuto revisa a quién le toca.
import { randomUUID } from 'node:crypto';

const DAY = 24 * 3600_000;
export const TEMPLATE_NAME = 'resumen_diario';
// El cuerpo que la marca debe dar de alta en Conectores → Plantillas (categoría utilidad). Los datos van sin saltos de línea.
export const TEMPLATE_BODY =
  '📋 Resumen de hoy · {{1}} ({{2}})\n💬 {{3}}\n💲 {{4}}\n💳 {{5}}\n🤖 {{6}}\n⏱ Sin respuesta ahora: {{7}}\nQué toca mañana: {{8}}';
export const DEFAULT_PARTS = Object.freeze({
  conversations: true,
  intents: true,
  payments: true,
  assistant: true,
  waiting: true,
  next: true,
  compare: true,
});
const SCOPES = new Set(['per_brand', 'single', 'brand']);
const CHANNELS = new Set(['app', 'whatsapp']);
const REF = /^[A-Za-z0-9_:-]{1,120}$/;

const money = (cents, currency = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency, minimumFractionDigits: 2 }).format(cents / 100) +
  ' ' +
  currency;
// Partes de un instante en una zona: {y, m, d, h, min, s, key 'AAAA-MM-DD'}.
export function localParts(t, tz) {
  let f;
  try {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, x.value]));
  const y = Number(p.year),
    m = Number(p.month),
    d = Number(p.day),
    h = Number(p.hour) % 24,
    min = Number(p.minute),
    s = Number(p.second);
  return { y, m, d, h, min, s, key: `${p.year}-${p.month}-${p.day}` };
}
// Inicio del día local (en ms) del instante dado.
export const dayStart = (t, tz) => {
  const p = localParts(t, tz);
  return t - ((p.h * 60 + p.min) * 60 + p.s) * 1000 - (t % 1000);
};
export const dayWords = (t, tz) => {
  try {
    return new Intl.DateTimeFormat('es-MX', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(t);
  } catch {
    return new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }).format(t);
  }
};
const arrow = (now, prev) => (now > prev ? '↑' : now < prev ? '↓' : '=');
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

// El texto del resumen (WhatsApp: negritas con *). Función pura sobre las cifras.
export function digestText(d, parts = DEFAULT_PARTS) {
  const p = { ...DEFAULT_PARTS, ...(parts || {}) };
  const cmp = (now, prev) =>
    p.compare && prev !== null && prev !== undefined ? ` (ayer ${prev} ${arrow(now, prev)})` : '';
  const lines = [`📋 *Resumen de hoy · ${d.brandName}*`, d.dayLabel, ''];
  if (p.conversations)
    lines.push(`💬 *${d.conversations}* conversaciones nuevas${cmp(d.conversations, d.prev?.conversations)}`);
  if (p.intents) lines.push(`💲 *${d.price}* pidieron precio · *${d.enroll}* quisieron inscribirse`);
  if (p.payments)
    lines.push(
      d.payments
        ? `💳 *${plural(d.payments, 'pago confirmado', 'pagos confirmados')}* · *${money(d.amountCents, d.currency)}*`
        : '💳 Sin pagos hoy',
    );
  if (p.assistant)
    lines.push(
      d.handled
        ? `🤖 El asistente contestó solo *${d.autoReplies} de ${d.handled}*`
        : '🤖 Sin conversaciones atendidas hoy',
    );
  if (p.waiting) lines.push(`⏱ Sin respuesta ahora: *${d.waiting}*`);
  if (p.next) {
    lines.push('', '*Qué toca mañana*');
    if (d.next.length) d.next.forEach((n, i) => lines.push(`${['1️⃣', '2️⃣', '3️⃣'][i] || '•'} ${n.who} · ${n.why}`));
    else lines.push('Nada urgente para mañana ✅');
  }
  return lines.join('\n').trim();
}
// Los 8 datos de la plantilla (sin saltos de línea).
export function templateParams(d, parts = DEFAULT_PARTS) {
  const p = { ...DEFAULT_PARTS, ...(parts || {}) };
  const cmp = (now, prev) =>
    p.compare && prev !== null && prev !== undefined ? ` (ayer ${prev} ${arrow(now, prev)})` : '';
  return [
    d.brandName,
    d.dayLabel,
    p.conversations ? `${d.conversations} conversaciones nuevas${cmp(d.conversations, d.prev?.conversations)}` : '—',
    p.intents ? `${d.price} pidieron precio, ${d.enroll} quisieron inscribirse` : '—',
    p.payments
      ? d.payments
        ? `${plural(d.payments, 'pago confirmado', 'pagos confirmados')}, ${money(d.amountCents, d.currency)}`
        : 'Sin pagos hoy'
      : '—',
    p.assistant
      ? d.handled
        ? `El asistente contestó solo ${d.autoReplies} de ${d.handled}`
        : 'Sin conversaciones atendidas hoy'
      : '—',
    p.waiting ? String(d.waiting) : '—',
    p.next
      ? d.next.length
        ? d.next.map((n, i) => `${i + 1}. ${n.who} (${n.why})`).join(' · ')
        : 'Nada urgente ✅'
      : '—',
  ].map(s =>
    String(s)
      .replace(/[\r\n\t]+/g, ' ')
      .slice(0, 1024),
  );
}
// La línea corta del aviso en la app.
export const digestTitle = d =>
  `Resumen de hoy · ${d.brandName}: ${d.conversations} conversaciones · ${d.payments ? plural(d.payments, 'pago', 'pagos') + ' (' + money(d.amountCents, d.currency) + ')' : 'sin pagos'} · ${d.waiting} sin respuesta`;

export default {
  name: 'resumen-diario',
  create(host) {
    const { db, fail, json, access, audit } = host;
    const connectors = () => host.services.connectors;
    const queToca = () => host.module('que-toca');
    let busy = false;
    const parse = (s, fallback) => {
      try {
        return JSON.parse(s) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const isAi = r => /^Proveedor de IA:/.test(r.reason || '');
    const tzOf = brandId =>
      db.prepare('SELECT timezone FROM operation_settings WHERE brand_id=?').get(brandId)?.timezone ||
      'America/Mexico_City';
    const brandsOf = user => access.brandIds(user, 'inbox.view').filter(id => access.can(user, 'inbox.view', id));
    const userRow = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);

    // ---- cifras de una marca: hoy (hasta ahora) contra ayer completo
    function metrics(brandId, now = Date.now()) {
      const tz = tzOf(brandId),
        start = dayStart(now, tz),
        prevStart = start - DAY;
      const win = (from, upto) => {
        const conversations = db
          .prepare('SELECT count(*) n FROM conversations WHERE brand_id=? AND created_at>=? AND created_at<?')
          .get(brandId, from, upto).n;
        const logs = db
          .prepare(
            'SELECT conversation_id,intent,action,reason FROM reply_log WHERE brand_id=? AND created_at>=? AND created_at<?',
          )
          .all(brandId, from, upto);
        const distinct = intent => new Set(logs.filter(r => r.intent === intent).map(r => r.conversation_id)).size;
        const rules = logs.filter(r => r.action === 'replied' && !isAi(r)).length,
          ai = logs.filter(r => r.action === 'replied' && isAi(r)).length,
          person = logs.filter(r => r.action === 'escalated').length;
        const pay = db
          .prepare(
            "SELECT count(*) n,COALESCE(SUM(amount_cents),0) cents,MAX(currency) cur FROM orders WHERE brand_id=? AND status='paid' AND paid_at>=? AND paid_at<?",
          )
          .get(brandId, from, upto);
        return {
          conversations,
          price: distinct('price'),
          enroll: distinct('enroll'),
          payments: pay.n,
          amountCents: pay.cents,
          currency: pay.cur || 'MXN',
          autoReplies: rules + ai,
          handled: rules + ai + person,
        };
      };
      return { tz, start, now: win(start, now), prev: win(prevStart, start) };
    }
    function digestFor(user, brandId, now = Date.now()) {
      const brand = db.prepare('SELECT id,name FROM brands WHERE id=?').get(brandId);
      if (!brand) throw fail(404, 'Marca no disponible.');
      const m = metrics(brandId, now);
      let next = [],
        waiting = 0;
      const qt = queToca();
      if (qt) {
        const list = qt.list(user, brandId, 100);
        waiting = list.counts.wait || 0;
        next = list.items
          .slice(0, 3)
          .map(i => ({ who: i.customerName, why: i.label.charAt(0).toLowerCase() + i.label.slice(1) }));
      }
      return {
        brandId,
        brandName: brand.name,
        dayLabel: dayWords(now, m.tz),
        tz: m.tz,
        ...m.now,
        prev: m.prev,
        waiting,
        next,
      };
    }
    // Un solo resumen con todas las marcas sumadas.
    function digestAll(user, brands, now = Date.now()) {
      const all = brands.map(b => digestFor(user, b, now));
      if (all.length === 1) return all[0];
      const sum = k => all.reduce((n, d) => n + (d[k] || 0), 0);
      return {
        brandId: null,
        brandName: 'Todas las marcas',
        dayLabel: all[0]?.dayLabel || dayWords(now, 'America/Mexico_City'),
        tz: all[0]?.tz,
        conversations: sum('conversations'),
        price: sum('price'),
        enroll: sum('enroll'),
        payments: sum('payments'),
        amountCents: sum('amountCents'),
        currency: all[0]?.currency || 'MXN',
        autoReplies: sum('autoReplies'),
        handled: sum('handled'),
        prev: { conversations: all.reduce((n, d) => n + (d.prev?.conversations || 0), 0) },
        waiting: sum('waiting'),
        next: all.flatMap(d => d.next.map(n => ({ ...n, who: n.who + ' (' + d.brandName + ')' }))).slice(0, 3),
      };
    }

    // ---- ajustes de cada persona
    const settingsOf = userId => {
      const r = db.prepare('SELECT * FROM digest_recipients WHERE user_id=?').get(userId);
      return r
        ? {
            ...r,
            enabled: Boolean(r.enabled),
            parts: { ...DEFAULT_PARTS, ...parse(r.parts, {}) },
            phoneMasked: mask(r.phone),
          }
        : {
            user_id: userId,
            enabled: false,
            hour: 21,
            minute: 0,
            scope: 'per_brand',
            brand_id: null,
            parts: { ...DEFAULT_PARTS },
            channel: 'app',
            phone: '',
            phoneMasked: '',
            revision: 0,
          };
    };
    const mask = phone => (phone ? '+' + phone.slice(0, 2) + ' ••• ••• ' + phone.slice(-4) : '');
    function save(user, input) {
      host.requireStaff(user);
      const cur = settingsOf(user.id);
      if (Number(input.expectedRevision) !== cur.revision)
        throw fail(409, 'Alguien cambió estos ajustes mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const enabled = input.enabled === true || input.enabled === 1;
      const hour = Number(input.hour),
        minute = Number(input.minute ?? 0);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23)
        throw fail(400, 'Elige una hora de 0 a 23.', { field: 'hour' });
      if (!Number.isInteger(minute) || minute < 0 || minute > 59)
        throw fail(400, 'Elige los minutos (0 a 59).', { field: 'minute' });
      const scope = SCOPES.has(input.scope) ? input.scope : 'per_brand';
      let brandId = null;
      if (scope === 'brand') {
        brandId = String(input.brandId || '');
        if (!brandsOf(user).includes(brandId)) throw fail(400, 'Elige una de tus marcas.', { field: 'brandId' });
      }
      const channel = CHANNELS.has(input.channel) ? input.channel : 'app';
      // Por WhatsApp sale desde el número real de la marca hacia un teléfono que el CRM no puede comprobar: sólo administración.
      if (channel === 'whatsapp' && user.role !== 'admin')
        throw fail(403, 'El resumen por WhatsApp lo configura administración; el tuyo llega como aviso en la app.', {
          code: 'admin_only',
        });
      const phone = String(input.phone ?? cur.phone ?? '').replace(/\D/g, '');
      if (channel === 'whatsapp' && !/^\d{10,15}$/.test(phone))
        throw fail(400, 'Escribe tu número de WhatsApp con clave de país (10 a 15 dígitos).', { field: 'phone' });
      if (phone && !/^\d{10,15}$/.test(phone))
        throw fail(400, 'El número debe tener de 10 a 15 dígitos.', { field: 'phone' });
      const parts = {};
      for (const k of Object.keys(DEFAULT_PARTS))
        parts[k] = input.parts && k in input.parts ? Boolean(input.parts[k]) : DEFAULT_PARTS[k];
      const t = Date.now();
      db.prepare(
        `INSERT INTO digest_recipients(user_id,enabled,hour,minute,scope,brand_id,parts,channel,phone,revision,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)
         ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,hour=excluded.hour,minute=excluded.minute,scope=excluded.scope,brand_id=excluded.brand_id,parts=excluded.parts,channel=excluded.channel,phone=excluded.phone,revision=digest_recipients.revision+1,updated_at=excluded.updated_at`,
      ).run(user.id, enabled ? 1 : 0, hour, minute, scope, brandId, JSON.stringify(parts), channel, phone, t);
      audit(user, 'digest.settings', user.id);
      return settingsOf(user.id);
    }

    // ---- envío
    function approvedTemplate(brandId) {
      return (
        db
          .prepare(
            "SELECT id,name,language,variables FROM wa_templates WHERE brand_id=? AND name=? AND status='approved' ORDER BY revision DESC LIMIT 1",
          )
          .get(brandId, TEMPLATE_NAME) || null
      );
    }
    const realNumber = brandId =>
      db
        .prepare('SELECT phone_number_id FROM wa_numbers WHERE brand_id=? AND enabled=1 ORDER BY revision DESC LIMIT 1')
        .get(brandId)?.phone_number_id || null;
    function templateStatus(brandIds) {
      return brandIds.map(id => ({
        brandId: id,
        brandName: db.prepare('SELECT name FROM brands WHERE id=?').get(id)?.name || id,
        approved: Boolean(approvedTemplate(id)),
        realNumber: Boolean(realNumber(id)),
        live: Boolean(connectors()?.metaLive?.()),
      }));
    }
    async function deliver(user, s, d, runKey, forDay) {
      const text = digestText(d, s.parts);
      let channel = s.channel,
        status = 'sent',
        detail = '';
      if (channel === 'whatsapp' && user.role !== 'admin') {
        channel = 'app';
        detail = 'El envío por WhatsApp es sólo de administración: llegó como aviso en la app.';
      } else if (channel === 'whatsapp') {
        const brandForNumber = d.brandId || brandsOf(user)[0];
        const tpl = brandForNumber ? approvedTemplate(brandForNumber) : null,
          from = brandForNumber ? realNumber(brandForNumber) : null,
          meta = connectors()?.adapters?.channel?.meta;
        if (!tpl || !from || !connectors()?.metaLive?.() || !meta?.send) {
          channel = 'app';
          detail = !tpl
            ? 'Sin plantilla «resumen_diario» aprobada: llegó como aviso en la app.'
            : !from
              ? 'La marca no tiene número real activo: llegó como aviso en la app.'
              : 'WhatsApp real no está activo: llegó como aviso en la app.';
        } else {
          try {
            const r = await meta.send({
              from,
              to: s.phone,
              template: { name: tpl.name, language: tpl.language || 'es_MX', params: templateParams(d, s.parts) },
            });
            detail = 'Enviado por WhatsApp (' + String(r?.providerRef || '').slice(0, 60) + ').';
          } catch (e) {
            status = 'failed';
            detail =
              'WhatsApp no lo entregó: ' +
              String(e?.message || e)
                .replace(/EAA[A-Za-z0-9]+/g, '[token]')
                .slice(0, 200);
          }
        }
      }
      const id = randomUUID(),
        t = Date.now();
      if (channel === 'app' && status === 'sent') {
        db.prepare(
          'INSERT OR IGNORE INTO notifications(id,user_id,brand_id,conversation_id,kind,title,event_key,read_at,created_at) VALUES(?,?,?,NULL,?,?,?,NULL,?)',
        ).run(
          randomUUID(),
          user.id,
          d.brandId || brandsOf(user)[0],
          'digest',
          digestTitle(d).slice(0, 200),
          'digest:' + runKey,
          t,
        );
      }
      db.prepare(
        'INSERT OR IGNORE INTO digest_runs(id,user_id,brand_id,for_day,run_key,channel,status,detail,text,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      ).run(id, user.id, d.brandId, forDay, runKey, channel, status, detail, text, t);
      host.broadcast('crm', null, { brandId: d.brandId || brandsOf(user)[0] });
      return { id, channel, status, detail, text };
    }
    // Los resúmenes que le tocan a una persona ahora (uno por marca, o uno solo), con su clave para no repetir.
    function plan(user, s, now, manual = false) {
      const brands = brandsOf(user);
      if (!brands.length) return [];
      const chosen = s.scope === 'brand' && s.brand_id && brands.includes(s.brand_id) ? [s.brand_id] : brands;
      const stamp = manual ? ':manual:' + now : ':scheduled';
      if (s.scope === 'single')
        return [
          {
            brands: chosen,
            key: user.id + ':all:' + localParts(now, tzOf(chosen[0])).key + stamp,
            forDay: localParts(now, tzOf(chosen[0])).key,
          },
        ];
      return chosen.map(b => ({
        brands: [b],
        key: user.id + ':' + b + ':' + localParts(now, tzOf(b)).key + stamp,
        forDay: localParts(now, tzOf(b)).key,
      }));
    }
    async function sendNow(user, input) {
      host.requireStaff(user);
      if (!REF.test(String(input.clientRef || ''))) throw fail(400, 'Referencia no válida.');
      const s = settingsOf(user.id),
        now = Date.now(),
        out = [];
      const seen = db
        .prepare('SELECT id FROM digest_runs WHERE run_key LIKE ? AND created_at>?')
        .get(user.id + ':%:manual:%', now - 10_000);
      if (seen) throw fail(429, 'Acabas de pedir uno; espera unos segundos.');
      for (const p of plan(user, s, now, true)) {
        const d = p.brands.length > 1 ? digestAll(user, p.brands, now) : digestFor(user, p.brands[0], now);
        out.push(await deliver(user, s, d, p.key, p.forDay));
      }
      audit(user, 'digest.send_now', user.id);
      return { sent: out };
    }
    async function tick() {
      if (busy) return;
      busy = true;
      try {
        const now = Date.now();
        for (const r of db.prepare('SELECT * FROM digest_recipients WHERE enabled=1').all()) {
          const user = userRow(r.user_id);
          if (!user || user.disabled || !['agent', 'admin'].includes(user.role)) continue;
          const s = settingsOf(user.id);
          for (const p of plan(user, s, now)) {
            const tz = tzOf(p.brands[0]),
              lp = localParts(now, tz);
            if (lp.h * 60 + lp.min < r.hour * 60 + r.minute) continue;
            if (db.prepare('SELECT 1 FROM digest_runs WHERE run_key=?').get(p.key)) continue;
            try {
              const d = p.brands.length > 1 ? digestAll(user, p.brands, now) : digestFor(user, p.brands[0], now);
              await deliver(user, s, d, p.key, p.forDay);
            } catch (e) {
              console.error('Daily digest failed', e?.name || 'Error');
              db.prepare(
                'INSERT OR IGNORE INTO digest_runs(id,user_id,brand_id,for_day,run_key,channel,status,detail,text,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
              ).run(
                randomUUID(),
                user.id,
                p.brands.length > 1 ? null : p.brands[0],
                p.forDay,
                p.key,
                s.channel,
                'failed',
                String(e?.message || e).slice(0, 200),
                '',
                now,
              );
            }
          }
        }
      } finally {
        busy = false;
      }
    }
    function view(user) {
      host.requireStaff(user);
      const brands = brandsOf(user).map(id => ({
        id,
        name: db.prepare('SELECT name FROM brands WHERE id=?').get(id)?.name || id,
      }));
      const s = settingsOf(user.id);
      const runs = db
        .prepare(
          'SELECT id,brand_id,for_day,channel,status,detail,text,created_at FROM digest_runs WHERE user_id=? ORDER BY created_at DESC LIMIT 10',
        )
        .all(user.id)
        .map(r => ({
          ...r,
          brandName: r.brand_id ? brands.find(b => b.id === r.brand_id)?.name || r.brand_id : 'Todas las marcas',
        }));
      // la vista previa toma la marca elegida o, si no, la que más conversaciones tuvo hoy (una vacía no enseña nada)
      const busiest = [...brands].sort((a, b) => metrics(b.id).now.conversations - metrics(a.id).now.conversations)[0]
        ?.id;
      const first = s.scope === 'brand' && s.brand_id ? s.brand_id : busiest;
      const preview = first
        ? digestText(
            s.scope === 'single' && brands.length > 1
              ? digestAll(
                  user,
                  brands.map(b => b.id),
                )
              : digestFor(user, first),
            s.parts,
          )
        : '';
      return {
        settings: { ...s, phone: undefined },
        brands,
        template: { name: TEMPLATE_NAME, body: TEMPLATE_BODY, brands: templateStatus(brands.map(b => b.id)) },
        runs,
        preview,
      };
    }
    return {
      tick,
      view,
      save,
      sendNow,
      digestFor,
      metrics,
      async handle(req, res, path, user, url) {
        if (path === '/api/resumen-diario' && req.method === 'GET') {
          json(res, 200, view(user));
          return true;
        }
        if (path === '/api/resumen-diario' && req.method === 'PUT') {
          json(res, 200, { settings: { ...save(user, await host.body(req)), phone: undefined } });
          return true;
        }
        if (path === '/api/resumen-diario/send-now' && req.method === 'POST') {
          json(res, 200, await sendNow(user, await host.body(req)));
          return true;
        }
        if (path === '/api/resumen-diario/preview' && req.method === 'GET') {
          host.requireStaff(user);
          const brand = url.searchParams.get('brand') || '';
          const brands = brandsOf(user);
          if (brand && !brands.includes(brand)) throw fail(404, 'Marca no disponible.');
          const s = settingsOf(user.id);
          json(res, 200, { text: digestText(brand ? digestFor(user, brand) : digestAll(user, brands), s.parts) });
          return true;
        }
        if (path.startsWith('/api/resumen-diario')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
  timers: [{ name: 'reloj', everyMs: 60_000, testEveryMs: 200, run: api => api.tick() }],
};

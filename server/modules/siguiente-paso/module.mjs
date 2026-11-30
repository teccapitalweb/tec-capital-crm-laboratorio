// «Siguiente paso de venta» (docs/PLAN_SIGUIENTE_PASO.md): para un cliente que se quedó callado (de «Qué toca ahora»:
// pidió precio sin pedido, dijo «lo pienso», o lleva rato esperando), la IA redacta EL MENSAJE exacto para retomarlo,
// fundamentado con el precio, la promoción y las fechas del catálogo y lo que la persona escribió. El equipo lo revisa y
// lo envía de un toque (o lo edita). La IA nunca inventa datos ni confirma pagos; el envío lo hace el compositor de
// siempre (una persona). Reutiliza `aiProvider.act` (respeta el tope mensual y registra el gasto). No guarda nada en la
// base: el borrador vive en memoria mientras no cambie la conversación.
//
// Rutas (con sesión del equipo; alcance por marca vía que-toca.one):
//   GET  /api/siguiente-paso/conversations/:id          {eligible, reason, customerName, draft|null, dismissed}
//   POST /api/siguiente-paso/conversations/:id/draft     {draft|null, detail?} → redacta (cuesta IA) y lo guarda en caché
//   POST /api/siguiente-paso/conversations/:id/dismiss   {ok} → oculta el borrador de esta conversación
import { templateValues } from '../../catalogue.mjs';

const UUID = /^\/api\/siguiente-paso\/conversations\/([a-f0-9-]{36})(\/draft|\/dismiss)?$/;
// Motivos para los que tiene sentido redactar un siguiente paso de venta. «pay»/«access» son del cobro y la entrega
// (los atiende la franja de la venta), no un mensaje de venta.
export const KINDS = new Set(['price', 'think', 'wait']);
const REASON_TEXT = {
  price: 'pidió el precio y no ha vuelto a escribir',
  think: 'quedó en pensarlo y no volvió a escribir',
  wait: 'escribió y sigue esperando respuesta',
};
const firstName = name =>
  String(name || '')
    .trim()
    .split(/\s+/)[0] || '';
// La fecha de inicio sólo se da a la IA si está en el futuro: un seguimiento no debe citar una fecha de inicio que ya
// pasó (ni inventar otra). Si ya pasó o no hay, se deja vacío y la ficha no incluye el renglón de fechas.
export const upcomingDate = (fecha, startsAt, now = Date.now()) => (startsAt && Number(startsAt) > now ? fecha : '');

// La ficha de datos ciertos para la IA, sólo con lo que el catálogo confirma (sin renglones vacíos ni «Por confirmar»).
export function factsBlock(facts) {
  const lines = [`Curso: ${facts.curso}`];
  if (facts.edicion) lines.push(`Edición: ${facts.edicion}`);
  const hayPromo = facts.promocion && facts.promocion !== 'Sin promoción vigente';
  if (hayPromo) {
    lines.push(`Precio regular: ${facts.precio_regular}`);
    lines.push(`Precio con la promoción «${facts.promocion}»: ${facts.precio} (vigente hasta ${facts.vigencia})`);
  } else {
    lines.push(`Precio: ${facts.precio}`);
  }
  if (facts.fecha && !/por confirmar/i.test(facts.fecha)) lines.push(`Fechas: ${facts.fecha}`);
  if (facts.modalidad) lines.push(`Modalidad: ${facts.modalidad}`);
  if (facts.docente && !/por confirmar/i.test(facts.docente)) lines.push(`Docente: ${facts.docente}`);
  if (facts.cupo && !/por confirmar/i.test(facts.cupo)) lines.push(`Lugares disponibles: ${facts.cupo}`);
  return lines.join('\n');
}

// El sistema: las reglas y los datos ciertos. Función pura.
export function buildSystem({ brandName, tone, facts }) {
  const vendedor = tone === 'vendedor';
  return [
    `Eres quien atiende las ventas de ${brandName}, una consultora de cursos en México. Escribes por WhatsApp.`,
    'Tu tarea: redactar UN solo mensaje corto para retomar a una persona que se quedó callada, e invitarla a seguir sin presionar.',
    '',
    'Datos que puedes usar (son los únicos ciertos; no inventes ni cambies ninguno):',
    factsBlock(facts),
    '',
    'Reglas:',
    '- Usa SÓLO los datos de arriba y lo que la persona haya escrito. Nunca inventes precios, descuentos, fechas ni promociones.',
    '- Si no hay una promoción vigente en los datos, no menciones ninguna promoción ni descuento.',
    '- NUNCA confirmes un pago, ni digas que algo ya está pagado, apartado o inscrito. Eso lo hace una persona.',
    '- No pidas datos personales ni de tarjeta. No mandes enlaces que no estén en los datos.',
    `- Tono ${vendedor ? 'cálido y vendedor (con gancho, pero honesto)' : 'sereno y claro'}.`,
    '- Negritas de WhatsApp con *asteriscos* en el nombre del curso y en lo más importante. Como mucho un par de emojis.',
    '- Un mensaje breve (2 a 5 renglones). Termina con una pregunta o una invitación suave.',
    '',
    'Devuelve SÓLO el texto del mensaje, sin comillas ni explicaciones.',
  ].join('\n');
}

// El turno del usuario: el historial reciente y la instrucción con el nombre y el motivo. Función pura.
export function buildUser({ history, customerName, kind }) {
  const name = firstName(customerName) || 'la persona';
  const transcript = (history || []).map(m => `${m.role === 'customer' ? name : 'Nosotros'}: ${m.text}`).join('\n');
  return [
    'Conversación hasta ahora:',
    transcript || '(sin mensajes previos)',
    '',
    `${name} ${REASON_TEXT[kind] || 'necesita seguimiento'}. Escribe el siguiente mensaje para retomarla.`,
  ].join('\n');
}

const sanitize = text =>
  String(text || '')
    .trim()
    .replace(/^["'«»]+|["'«»]+$/g, '')
    .slice(0, 900)
    .trim();
// Un mensaje de WhatsApp nunca es un objeto JSON; si el proveedor devuelve algo así (p. ej. el esquema de otra
// herramienta), no es un mensaje para enviar y se rechaza antes de mostrarlo.
export const looksLikeJson = t => /^\{[\s\S]*\}$/.test(String(t).trim()) && /"[\w-]+"\s*:/.test(String(t));

export default {
  name: 'siguiente-paso',
  create(host) {
    const { db, fail, json, audit } = host;
    const queToca = () => host.module('que-toca');
    const catalogue = () => host.services.catalogue;
    const aiProvider = () => host.services.aiProvider;
    // Borrador en memoria por conversación: {signature, text, model, at, dismissed}. Un reinicio lo pierde (es una
    // sugerencia, no un dato): se vuelve a redactar cuando alguien lo pida.
    const cache = new Map();

    const lastSeq = id => db.prepare('SELECT MAX(seq) s FROM messages WHERE conversation_id=?').get(id).s || 0;
    const signature = (id, kind) => id + ':' + lastSeq(id) + ':' + kind;
    const brandTone = brandId =>
      db.prepare('SELECT tone FROM reply_settings WHERE brand_id=?').get(brandId)?.tone === 'sereno'
        ? 'sereno'
        : 'vendedor';
    const history = id =>
      db
        .prepare(
          "SELECT sender_kind, text FROM messages WHERE conversation_id=? AND text IS NOT NULL AND text!='' ORDER BY seq DESC LIMIT 8",
        )
        .all(id)
        .reverse()
        .map(m => ({ role: m.sender_kind === 'customer' ? 'customer' : 'team', text: m.text }));

    // El motivo (y el alcance por marca) lo da que-toca.one; null si no hay motivo o no es accesible.
    function reasonFor(user, id) {
      const qt = queToca();
      if (!qt) return null;
      const item = qt.one(user, id);
      return item && KINDS.has(item.kind) ? item : null;
    }

    function view(user, id) {
      host.requireStaff(user);
      const item = reasonFor(user, id);
      if (!item) return { eligible: false };
      const conv = host.accessConversation(id, user);
      const sig = signature(id, item.kind);
      const c = cache.get(id);
      const fresh = c && c.signature === sig;
      return {
        eligible: true,
        reason: { kind: item.kind, label: item.label },
        customerName: item.customerName,
        courseTitle: item.courseTitle,
        brandName: db.prepare('SELECT name FROM brands WHERE id=?').get(conv.brand_id)?.name || null,
        draft: fresh && !c.dismissed ? { text: c.text, model: c.model } : null,
        dismissed: Boolean(fresh && c.dismissed),
      };
    }

    async function makeDraft(user, id) {
      host.requireStaff(user);
      const item = reasonFor(user, id);
      if (!item) throw fail(409, 'Esta conversación ya no necesita un siguiente paso.', { code: 'not_eligible' });
      const conv = host.accessConversation(id, user);
      let ctx;
      try {
        ctx = catalogue().info(conv.course_id, conv.edition_id || null);
      } catch {
        return { draft: null, detail: 'No pude leer la ficha del curso para fundamentar el mensaje.' };
      }
      const facts = templateValues(ctx, firstName(item.customerName));
      facts.fecha = upcomingDate(facts.fecha, ctx.edition.starts_at); // no citar una fecha de inicio ya pasada
      const system = buildSystem({ brandName: ctx.brand.name, tone: brandTone(conv.brand_id), facts });
      const user2 = buildUser({ history: history(id), customerName: item.customerName, kind: item.kind });
      // Llamada de red FUERA de cualquier transacción (regla del proyecto). act() respeta el tope mensual y lo registra.
      const r = await aiProvider().act({
        system,
        messages: [{ role: 'user', content: user2 }],
        maxTokens: 320,
        kind: 'siguiente-paso',
      });
      if (!r || !r.text) {
        return { draft: null, detail: r?.reason || 'La IA no dejó un mensaje.', budget: Boolean(r?.budget) };
      }
      const text = sanitize(r.text);
      if (!text || looksLikeJson(text))
        return { draft: null, detail: 'La IA no devolvió un mensaje para enviar. Prueba «Otra versión».' };
      cache.set(id, { signature: signature(id, item.kind), text, model: r.model, at: Date.now(), dismissed: false });
      audit(user, 'siguiente-paso.draft', id);
      return { draft: { text, model: r.model }, reason: { kind: item.kind, label: item.label } };
    }

    function dismiss(user, id) {
      host.requireStaff(user);
      const item = reasonFor(user, id);
      if (!item) return { ok: true };
      const sig = signature(id, item.kind);
      const c = cache.get(id);
      cache.set(id, { ...(c && c.signature === sig ? c : { signature: sig }), signature: sig, dismissed: true });
      audit(user, 'siguiente-paso.dismiss', id);
      return { ok: true };
    }

    return {
      view,
      makeDraft,
      dismiss,
      async handle(req, res, path, user) {
        const m = path.match(UUID);
        if (!m) {
          if (path.startsWith('/api/siguiente-paso')) throw fail(404, 'No encontrado.');
          return false;
        }
        const id = m[1];
        if (!m[2] && req.method === 'GET') {
          json(res, 200, view(user, id));
          return true;
        }
        if (m[2] === '/draft' && req.method === 'POST') {
          await host.body(req); // drena el cuerpo aunque no lo use
          json(res, 200, await makeDraft(user, id));
          return true;
        }
        if (m[2] === '/dismiss' && req.method === 'POST') {
          await host.body(req);
          json(res, 200, dismiss(user, id));
          return true;
        }
        throw fail(405, 'Método no permitido.');
      },
    };
  },
};

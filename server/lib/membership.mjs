// Membresía por marca (docs/PLAN_MEMBRESIA.md): la ficha del club o plataforma de cursos grabados de una consultora y
// cuándo la menciona el asistente. Aquí sólo hay funciones: leer la ficha, limpiar lo que escribe una persona, decidir
// si un mensaje es «un buen momento» y saber si ya se mencionó en la conversación. El texto que ve el cliente vive en
// server/reply-copy.mjs (`membership`); las rutas y la pantalla, en server/modules/membresia/.
//
// Reglas:
//  · Apagada por omisión y vacía: sin fila, o con enabled=0, el asistente no dice nada.
//  · Nada se inventa: el precio, lo que incluye y el descuento los escribe una persona; un dato vacío no se menciona.
//  · Una sola vez por conversación y sólo al contestar un mensaje del cliente: nunca es un envío por su cuenta.
import { LAB_WORDING } from './real-mode.mjs';

export const EMPTY = Object.freeze({
  enabled: 0,
  name: '',
  url: '',
  summary: '',
  monthly_cents: null,
  annual_cents: null,
  currency: 'MXN',
  includes: '',
  live_discount_pct: 0,
  trial: '',
  revision: 0,
  updated_by: null,
  updated_at: null,
});
export const LIMITS = Object.freeze({
  name: 60,
  url: 200,
  summary: 160,
  includesLines: 6,
  includesLine: 90,
  trial: 120,
  maxPesos: 1_000_000,
  maxDiscount: 90,
});

// La ficha de una marca. Sin la tabla (base a medio migrar en una prueba) o sin fila, la ficha vacía y apagada.
export function membershipOf(db, brandId) {
  try {
    const row = db.prepare('SELECT * FROM brand_memberships WHERE brand_id=?').get(brandId);
    return row ? { ...row } : { ...EMPTY, brand_id: brandId };
  } catch {
    return { ...EMPTY, brand_id: brandId };
  }
}

// Lo mínimo para poder mencionarla: cómo se llama y dónde se ve.
export const membershipReady = m => Boolean(String(m?.name || '').trim() && String(m?.url || '').trim());
export function membershipMissing(m) {
  const out = [];
  if (!String(m?.name || '').trim()) out.push('el nombre de la membresía');
  if (!String(m?.url || '').trim()) out.push('el enlace donde se ve');
  return out;
}

// Los momentos en que sirve mencionarla. La llave es el momento; el valor, cómo se le explica al equipo.
export const MOMENTS = Object.freeze({
  later: 'Dice «lo pienso» o «luego te aviso»',
  price: 'Dice que está caro',
  time: 'No puede a esa hora o no tiene tiempo',
  recording: 'Pregunta si queda grabado',
  courses: 'Pregunta por otros cursos',
  bought: 'Da las gracias después de pagar',
});

// ¿Es este mensaje un buen momento? `intent` es la intención con la que se contestó, `timeObjection` si la objeción fue
// de horario, y `bought` si la persona ya pagó o tiene un pago en revisión en esta conversación. Función pura.
export function membershipMoment({ intent, timeObjection = false, bought = false } = {}) {
  if (intent === 'later') return 'later';
  if (intent === 'objection') return timeObjection ? 'time' : 'price';
  if (intent === 'recording') return 'recording';
  if (intent === 'courses') return 'courses';
  if (intent === 'thanks' && bought) return 'bought';
  return null;
}

// ¿La respuesta termina preguntándole algo a la persona? Entonces la pregunta tiene que ser lo último que lea y la
// membresía espera a otro momento. Se mira el último párrafo, sin contar una nota entre paréntesis. Función pura.
export function endsAsking(reply) {
  const paragraphs = String(reply || '')
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(p => p && !/^\([^()]*\)$/.test(p));
  return /[?¿]/.test(paragraphs.at(-1) || '');
}

// ¿Ya se le mencionó en esta conversación? Cuenta la respuesta que salió sola con la membresía y cualquier mensaje ya
// enviado que lleve su enlace.
export function membershipMentioned(db, conversationId, url = '') {
  try {
    const replied = db
      .prepare(
        `SELECT 1 FROM reply_log WHERE conversation_id=? AND action='replied' AND sources LIKE '%"type":"membership"%' LIMIT 1`,
      )
      .get(conversationId);
    if (replied) return true;
    // En nivel «Sugerir» quien la manda es una persona (y puede haberla mandado por su cuenta): si el enlace ya está
    // en algo que se le envió a la persona, ya se le mencionó.
    return Boolean(
      url &&
      db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind!='customer' AND instr(text,?)>0 LIMIT 1",
        )
        .get(conversationId, url),
    );
  } catch {
    return false;
  }
}

// ---- lo que escribe una persona en la ficha -------------------------------------------------------------------------
class FieldError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}
const oneLine = v =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const noLab = (text, field, label) => {
  if (LAB_WORDING.test(text))
    throw new FieldError(label + ' no puede decir que es una prueba o un ejemplo: lo lee un cliente.', field);
};

function pesos(value, field, label) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) throw new FieldError(label + ' debe ser un número, por ejemplo 199.', field);
  if (n > LIMITS.maxPesos) throw new FieldError(label + ' es demasiado alto.', field);
  const cents = Math.round(n * 100);
  return cents > 0 ? cents : null;
}

function link(value) {
  const raw = oneLine(value);
  if (!raw) return '';
  if (raw.length > LIMITS.url) throw new FieldError('El enlace admite hasta ' + LIMITS.url + ' caracteres.', 'url');
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
  } catch {
    throw new FieldError('El enlace no parece una dirección web. Ejemplo: https://club.tumarca.com', 'url');
  }
  if (u.protocol !== 'https:') throw new FieldError('El enlace debe empezar con https://', 'url');
  if (u.username || u.password) throw new FieldError('El enlace no puede llevar usuario ni contraseña.', 'url');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) || /^(\d+\.){3}\d+$/.test(u.hostname))
    throw new FieldError('El enlace debe ser la dirección pública de la membresía.', 'url');
  return u.pathname === '/' && !u.search && !u.hash ? u.origin : u.href;
}

// Limpia y valida lo que llega de la pantalla. Devuelve la ficha lista para guardar o lanza un error con `field`.
export function cleanMembership(input = {}) {
  const name = oneLine(input.name);
  if (name.length > LIMITS.name) throw new FieldError('El nombre admite hasta ' + LIMITS.name + ' caracteres.', 'name');
  noLab(name, 'name', 'El nombre');
  const url = link(input.url);
  const summary = oneLine(input.summary).replace(/[.\s]+$/, '');
  if (summary.length > LIMITS.summary)
    throw new FieldError('«Qué es» admite hasta ' + LIMITS.summary + ' caracteres.', 'summary');
  noLab(summary, 'summary', '«Qué es»');
  const lines = String(input.includes ?? '')
    .split(/\r?\n/)
    .map(l => oneLine(l).replace(/^[-•*✅·]+\s*/u, ''))
    .filter(Boolean);
  if (lines.length > LIMITS.includesLines)
    throw new FieldError('«Qué incluye» admite hasta ' + LIMITS.includesLines + ' renglones.', 'includes');
  const long = lines.find(l => l.length > LIMITS.includesLine);
  if (long)
    throw new FieldError(
      'Cada renglón de «Qué incluye» admite hasta ' + LIMITS.includesLine + ' caracteres.',
      'includes',
    );
  const includes = lines.join('\n');
  noLab(includes, 'includes', '«Qué incluye»');
  const trial = oneLine(input.trial).replace(/[.\s]+$/, '');
  if (trial.length > LIMITS.trial)
    throw new FieldError('La prueba gratis admite hasta ' + LIMITS.trial + ' caracteres.', 'trial');
  noLab(trial, 'trial', 'La prueba gratis');
  const pct = input.liveDiscountPct === '' || input.liveDiscountPct == null ? 0 : Number(input.liveDiscountPct);
  if (!Number.isInteger(pct) || pct < 0 || pct > LIMITS.maxDiscount)
    throw new FieldError(
      'El descuento en cursos en vivo es un número entero de 0 a ' + LIMITS.maxDiscount + ' (0 = no se menciona).',
      'liveDiscountPct',
    );
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean')
    throw new FieldError('Indica si el asistente la menciona (sí o no).', 'enabled');
  return {
    enabled: input.enabled === true ? 1 : 0,
    name,
    url,
    summary,
    monthly_cents: pesos(input.monthly, 'monthly', 'El precio mensual'),
    annual_cents: pesos(input.annual, 'annual', 'El precio anual'),
    currency: 'MXN',
    includes,
    live_discount_pct: pct,
    trial,
  };
}
export const isFieldError = e => e instanceof FieldError;

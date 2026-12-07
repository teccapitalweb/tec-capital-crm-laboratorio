// Reglas de la puerta única de envíos (docs/PLAN_PUERTA_DE_ENVIOS.md). Funciones puras: sin base, sin red, sin reloj.
//
// La puerta mira sólo lo que INICIA EL NEGOCIO, que en WhatsApp es toda plantilla (marketing o utilidad): difusiones,
// secuencias y reactivación fuera de la ventana, la plantilla de aviso, «Enviar plantilla» del chat y el resumen
// diario. Lo que se contesta dentro de la ventana de 24 horas (una persona del equipo o el asistente) no pasa por
// estas reglas: es un mensaje de servicio y frenarlo dejaría a un cliente sin respuesta.
//
//   decide({category, optedOut, health, counts, caps, exempt}) → {ok:true} | {ok:false, code, message}
//
// Orden: primero la baja (es de la persona y no cambia sola), luego la salud del número (es de todos; sólo detiene
// promociones) y al final el tope por persona. Así el motivo que se anota es siempre el más estable.
export const CATEGORIES = Object.freeze(['marketing', 'utility']);

// Topes por persona, sumando TODAS las vías y TODAS las marcas. 0 = sin tope.
export const DEFAULT_CAPS = Object.freeze({
  marketingPerDay: 2, // promociones a una misma persona en 24 horas
  marketingPerWeek: 6, // promociones a una misma persona en 7 días
  templatesPerDay: 8, // cualquier plantilla (promoción o utilidad) en 24 horas: freno de un bucle
});

const whole = (value, fallback) => {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 10_000 ? n : fallback;
};
// Los topes salen del entorno (SEND_GATE_MARKETING_PER_DAY, SEND_GATE_MARKETING_PER_WEEK, SEND_GATE_TEMPLATES_PER_DAY);
// un valor que no es un entero de 0 a 10 000 se ignora y queda el de fábrica.
export function capsFrom(env = {}) {
  return {
    marketingPerDay: whole(env.SEND_GATE_MARKETING_PER_DAY, DEFAULT_CAPS.marketingPerDay),
    marketingPerWeek: whole(env.SEND_GATE_MARKETING_PER_WEEK, DEFAULT_CAPS.marketingPerWeek),
    templatesPerDay: whole(env.SEND_GATE_TEMPLATES_PER_DAY, DEFAULT_CAPS.templatesPerDay),
  };
}
// Apagado de emergencia: SEND_GATE=0 (o «off»). Con cualquier otro valor, o sin la variable, la puerta trabaja.
export const gateEnabled = (env = {}) =>
  !['0', 'off', 'false', 'no'].includes(
    String(env.SEND_GATE ?? '')
      .trim()
      .toLowerCase(),
  );

// Qué motivos de la salud detienen las PROMOCIONES. Los avisos de utilidad nunca se frenan por la salud: lo que el
// CRM sabe de la cuenta llega por avisos de Meta y puede quedar viejo (una restricción que ya se levantó, un pago que
// ya se arregló y que sólo se da por bueno cuando un mensaje cobrado se entrega); frenar un aviso con ese dato lo
// dejaría sin salida, y si el problema es cierto Meta lo rechaza igual. Lo que no está aquí se deja pasar también
// para las promociones: un dato atrasado (número sin dato, pendiente, sin conexión, en pausa en el CRM) y el límite
// diario del número, que es una cuenta aproximada que Meta aplica por su lado (las difusiones ya lo respetan en su
// propia puerta, antes de tomar a cada persona).
const HEALTH_STOPS = Object.freeze([
  'number_banned',
  'number_restricted',
  'account_banned',
  'account_restricted',
  'account_review',
  'payment_missing',
  'quality_low',
]);
// Los frenos que son del momento y no de la persona: quien envía en lote los reintenta en vez de darlos por fallidos.
export const isHealthStop = code => HEALTH_STOPS.includes(String(code ?? ''));

export const MESSAGES = Object.freeze({
  opted_out: 'No salió: la persona pidió dejar de recibir promociones.',
  number_banned: 'No salió: Meta bloqueó este número de WhatsApp y las promociones quedan en pausa.',
  number_restricted: 'No salió: Meta restringió este número de WhatsApp y las promociones quedan en pausa.',
  account_banned: 'No salió: Meta bloqueó la cuenta de WhatsApp Business y las promociones quedan en pausa.',
  account_restricted:
    'No salió: la cuenta de WhatsApp Business está restringida por Meta y las promociones quedan en pausa.',
  account_review:
    'No salió: la cuenta de WhatsApp Business está en revisión de Meta y las promociones quedan en pausa mientras tanto.',
  payment_missing:
    'No salió: Meta reporta un problema con el método de pago y las promociones quedan en pausa hasta que se resuelva.',
  quality_low: 'No salió: la calidad del número está en rojo y las promociones quedan en pausa hasta que se recupere.',
  person_marketing_day: 'No salió: esta persona ya recibió hoy las promociones que permite el tope por persona.',
  person_marketing_week:
    'No salió: esta persona ya recibió esta semana las promociones que permite el tope por persona.',
  person_templates_day: 'No salió: esta persona ya recibió hoy demasiados mensajes iniciados por el negocio.',
});
const no = code => ({ ok: false, code, message: MESSAGES[code] });

export function decide({
  category,
  optedOut = false,
  health = null,
  counts = {},
  caps = DEFAULT_CAPS,
  exempt = false,
}) {
  const marketing = category !== 'utility'; // lo que no se sabe qué es se trata como promoción
  if (marketing && optedOut) return no('opted_out');
  if (marketing && health && health.ok === false && isHealthStop(health.reason)) return no(health.reason);
  if (exempt) return { ok: true }; // teléfonos del propio equipo: sin tope por persona (sí la baja y la salud)
  const n = key => Math.max(0, Number(counts[key]) || 0);
  if (marketing && caps.marketingPerDay > 0 && n('marketingDay') >= caps.marketingPerDay)
    return no('person_marketing_day');
  if (marketing && caps.marketingPerWeek > 0 && n('marketingWeek') >= caps.marketingPerWeek)
    return no('person_marketing_week');
  if (caps.templatesPerDay > 0 && n('templatesDay') >= caps.templatesPerDay) return no('person_templates_day');
  return { ok: true };
}

// El texto con el que se explican las reglas vigentes (pantalla, conector y documentación dicen lo mismo).
export function describeRules(caps = DEFAULT_CAPS, enabled = true) {
  if (!enabled) return ['La puerta de envíos está apagada (SEND_GATE=0): no se aplica ninguna de estas reglas.'];
  const cap = (n, text) => (n > 0 ? text.replace('{n}', n) : null);
  return [
    'Aplica a todo lo que inicia el negocio (plantillas): difusiones, secuencias, reactivación, avisos y «Enviar plantilla». Lo que se contesta dentro de las 24 horas no se frena.',
    'Baja: a quien pidió dejar de recibir promociones (en el chat, en su ficha o desde el propio WhatsApp) no le sale ninguna promoción.',
    'Salud: con el número o la cuenta bloqueados, restringidos o en revisión de Meta, la calidad del número en rojo o un problema con el método de pago se detienen las promociones; los avisos de utilidad no se frenan por la salud (Meta decide).',
    cap(
      caps.marketingPerDay,
      'Tope por persona: hasta {n} promociones en 24 horas, sumando todas las vías y todas las marcas.',
    ),
    cap(caps.marketingPerWeek, 'Tope por persona: hasta {n} promociones en 7 días.'),
    cap(caps.templatesPerDay, 'Tope por persona: hasta {n} plantillas de cualquier tipo en 24 horas.'),
    'Los teléfonos del propio equipo (número de prueba y resumen diario) no cuentan para el tope por persona.',
  ].filter(Boolean);
}

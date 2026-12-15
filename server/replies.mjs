import { randomUUID } from 'node:crypto';
import { transaction } from './database.mjs';
import { normalize, bestMatch, similarity, validateDraft, tokens, stem, linkKeys } from './ai-provider.mjs';
import { redactContact } from './lib/redact.mjs';
import { seedBrandKnowledge } from './replies-schema.mjs';
import { isOpen, openingLabel } from './service-hours.mjs';
import { priorTurns, replyContext } from './lib/reply-context.mjs';
import { distinctKnowledge, fitKnowledge, rankKnowledge } from './retrieval.mjs';
import { replyIsStale } from './lib/reply-rhythm.mjs';
import { customerMemory } from './memory.mjs';
import * as copy from './reply-copy.mjs';
import { forBrand, isRealBrand } from './lib/real-mode.mjs';
import {
  brandCourses,
  correctedCourse,
  courseMentions,
  matchCourse,
  byNumber,
  candidates,
  chosenIndex,
} from './course-match.mjs';
import * as sales from './lib/sales-replies.mjs';
import { decideDiscount, discountAudience, matchesDiscountPolicy } from './lib/discount-policy.mjs';
import { requestsStudentDocument } from './lib/student-document.mjs';
import { simulateReplyThread } from './lib/simulate-reply-thread.mjs';
import { awaitingChangedCourseRate, requestedStudentRate } from './lib/agreed-price.mjs';
import { recordedSurplus } from './lib/transfer-surplus.mjs';
import { durationPerClass, skillTrace } from './lib/reply-skills.mjs';
import { fixTypos } from './lib/typos.mjs';
import { conversationFollowup, followupQuestions, recordingTermEntry } from './lib/conversation-followup.mjs';
import { endsAsking, membershipMentioned, membershipMoment, membershipOf, membershipReady } from './lib/membership.mjs';
import {
  AREA_ID,
  COURSE_ID,
  areaGroups,
  areaInteractive,
  areaMenuInteractive,
  nextStart,
  pickArea,
  tappedId,
  welcomeFor,
} from './lib/course-areas.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const incompleteAnswer = answer => /^\s*por completar\b/i.test(answer);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const MODES = ['off', 'suggest', 'templates', 'autonomous'];
export const INTENTS = [
  'opt_out',
  'human',
  'refund',
  'enroll',
  'payment',
  'price',
  'schedule',
  'syllabus',
  'certificate',
  'requirements',
  'modality',
  'recording',
  'duration',
  'greeting',
  'thanks',
  'identity',
  'decline',
  'objection',
  'seats',
  'courses',
  'affirm',
  'later',
  'bye',
  'help',
  'menu',
  'choose_course',
  'choose_area',
  'access',
  'cert_data',
  'after_pay',
  'recap',
  'unknown',
];
// Mensajes de trato (saludo, gracias, «sí», «no», «espera», «¿sigues ahí?»…): se contestan con un texto fijo y NO cuentan como pregunta sin respuesta.
export const SOFT_INTENTS = [
  'greeting',
  'thanks',
  'affirm',
  'decline',
  'later',
  'bye',
  'help',
  'menu',
  'identity',
  'choose_course',
  'choose_area',
  'recap',
];
// Con el primer mensaje de una conversación estas intenciones se contestan tal cual; las demás de trato reciben la bienvenida.
const DIRECT_INTENTS = ['seats', 'courses', 'identity', 'objection'];
// Respuestas cortas que se leen contra el último mensaje del asistente («sí» después de «¿Quieres apartar tu lugar?»).
const FOLLOW_UP = ['affirm', 'thanks', 'greeting', 'decline'];
const YES =
  /^(si+|sip|simon|claro|claro que si|por supuesto|desde luego|si claro|por favor|porfa|porfavor|si por favor|si porfa|quiero|si quiero|lo quiero|si lo quiero|me interesa|si me interesa|adelante|dale|va|sale|sale va|orale|bueno|andale|juega|si gracias|hagamoslo|de acuerdo|esta bien|ok|okey|okay|oki|vale)$/;
const STRONG_YES =
  /^(si+|sip|simon|claro que si|por supuesto|si claro|si por favor|si porfa|quiero|si quiero|lo quiero|si lo quiero|me interesa|si me interesa|adelante|dale|hagamoslo|si gracias)$/;
// La IA siempre vende (docs/PLAN_IA_SIEMPRE_VENDE.md): ningún botón ofrece un asesor; quien lo quiera lo escribe.
const OPTIONS = ['Precio', 'Temario', 'Fechas'],
  SELL = ['Precio', 'Fechas', 'Quiero inscribirme'];
// Texto para las reglas: minúsculas, sin acentos ni signos, y con las faltas de dedo de las palabras clave corregidas
// («inscibirme», «holaaa»; server/lib/typos.mjs).
const clean = raw => fixTypos(normalize(raw).replace(/\s+/g, ' ').trim());
const HELLO_START = new Set(['hola', 'holaa', 'holaaa', 'ola', 'holi', 'buenas', 'buenos', 'buen', 'hey', 'saludos']);
const HELLO_WORDS = new Set([
  ...HELLO_START,
  'dia',
  'dias',
  'tarde',
  'tardes',
  'noche',
  'noches',
  'que',
  'tal',
  'como',
  'estas',
  'esta',
]);
const TOPIC_INTENTS = ['certificate', 'payment', 'requirements', 'modality', 'recording', 'duration'];
// «¿Qué pasa si un día no puedo conectarme a la sesión?» menciona palabras de horario pero pregunta por una SITUACIÓN: se contesta con
// el conocimiento aprobado (o la IA), no con la ficha de fechas del catálogo.
const SITUATION = /\b(que pasa si|y si|si no puedo|no puedo|no alcanzo|no me deja|se me|problema)\b/;
const CATALOGUE_INTENTS = ['schedule', 'syllabus', 'duration'];
// La otra pregunta de un mensaje con una situación: «¿a qué hora son? ¿y si no puedo entrar?» se parte en sus preguntas y
// se busca una de horario o de temario que no sea la situación. Sólo horario o temario: son datos del catálogo.
const besideSituation = raw => {
  for (const part of String(raw || '').split(/[?¿]|\b(?:y|pero|o) si\b/i)) {
    const t = normalize(part).trim();
    if (!t || SITUATION.test(t)) continue;
    const found = classifyText(part).intent;
    if (found === 'schedule' || found === 'syllabus') return found;
  }
  return null;
};
// Una respuesta aprobada sale tal cual sólo si se parece de verdad a la pregunta (desde 0.7). Por debajo, la IA redacta con
// ella; sin IA sale igual, pero sin el «Sí.» o «No.» con que empieza, que contestaba otra pregunta.
export const FIT = 0.7;
export const softenYesNo = answer => {
  const t = String(answer || '');
  const m = t.match(/^\s*(?:s[ií]|no)\s*[.,!:]\s+(\S)/i);
  return m ? m[1].toUpperCase() + t.slice(m.index + m[0].length) : t;
};
// Lo que cierra un mensaje («👉 Responde…», la pregunta final, la nota del precio de ejemplo): una respuesta que se agrega va
// ANTES del cierre, no debajo de él (prueba de GlobalVet, 10 dic 2026: el certificado salía después de «Quiero inscribirme»).
const CLOSER = /^(👉|¿|\(Precio de ejemplo|Si quieres apartar|Responde |Escribe |Cuando quieras)/;
export const beforeClose = (reply, extra) => {
  const paras = String(reply).split('\n\n');
  let i = paras.length;
  while (i > 1 && paras[i - 1].length < 260 && CLOSER.test(paras[i - 1].trim())) i--;
  return [...paras.slice(0, i), extra, ...paras.slice(i)].join('\n\n');
};
// Una respuesta aprobada que acompaña a otra no pide lo que ya se le dio: «escribe «temario»» debajo del temario, «escribe
// «fechas»» debajo de las fechas.
const ASKS_FOR = { syllabus: 'temario', schedule: 'fechas' };
export const withoutGiven = (answer, given) => {
  const words = given.map(i => ASKS_FOR[i]).filter(Boolean);
  if (!words.length) return answer;
  const re = new RegExp('\\s*[^.!?\\n]*escrib\\w* «(?:' + words.join('|') + ')»[^.!?\\n]*[.!?]?', 'gi');
  return String(answer).replace(re, '').trim();
};
// «Soy de Colombia, ¿a qué hora sería para mí?»: se le dice que sí puede (es en línea) y la hora de inicio en su país, calculada
// con la fecha del catálogo. Sólo países con una sola zona horaria y nombrados como origen («soy de», «estoy en», «desde»).
const COUNTRIES = {
  colombia: ['Colombia', 'America/Bogota'],
  peru: ['Perú', 'America/Lima'],
  ecuador: ['Ecuador', 'America/Guayaquil'],
  chile: ['Chile', 'America/Santiago'],
  argentina: ['Argentina', 'America/Argentina/Buenos_Aires'],
  venezuela: ['Venezuela', 'America/Caracas'],
  bolivia: ['Bolivia', 'America/La_Paz'],
  paraguay: ['Paraguay', 'America/Asuncion'],
  uruguay: ['Uruguay', 'America/Montevideo'],
  guatemala: ['Guatemala', 'America/Guatemala'],
  honduras: ['Honduras', 'America/Tegucigalpa'],
  'el salvador': ['El Salvador', 'America/El_Salvador'],
  nicaragua: ['Nicaragua', 'America/Managua'],
  'costa rica': ['Costa Rica', 'America/Costa_Rica'],
  panama: ['Panamá', 'America/Panama'],
  'republica dominicana': ['República Dominicana', 'America/Santo_Domingo'],
  'puerto rico': ['Puerto Rico', 'America/Puerto_Rico'],
  espana: ['España', 'Europe/Madrid'],
};
const FROM_COUNTRY = new RegExp(
  '\\b(?:soy de|estoy en|vivo en|desde|radico en|me encuentro en|aqui en)\\s+(' +
    Object.keys(COUNTRIES).join('|') +
    ')\\b',
);
// «¿A qué hora es en Argentina?»: pregunta la hora de su país sin decir «soy de» (prueba de GlobalVet del 11 dic 2026).
const HOUR_IN_COUNTRY = new RegExp(
  '\\bhora(?:s|rio)?\\b.{0,25}\\b(?:en|de|para)\\s+(' + Object.keys(COUNTRIES).join('|') + ')\\b',
);
export const countryOf = said => {
  const t = normalize(String(said || ''));
  const m = FROM_COUNTRY.exec(t) || HOUR_IN_COUNTRY.exec(t);
  return m ? COUNTRIES[m[1]] : null;
};
// Un primer mensaje con una pregunta concreta merece respuesta, no sólo la bienvenida.
const looksLikeQuestion = raw => /[?¿]/.test(raw) || normalize(raw).split(' ').filter(Boolean).length >= 6;
// Cada regla: [intención, expresión, confianza, condición opcional sobre el texto normalizado]. El orden importa: gana la primera que coincide.
// Una regla demasiado amplia contesta MAL sin costo («¿vale la pena?» no es una pregunta de precio; «¿qué sabré hacer cuando termine?» no es de
// fechas): ante la duda, la pregunta debe caer en «unknown» y resolverse con el conocimiento aprobado o la IA, no con la ficha equivocada.
const words = t => t.split(' ').filter(Boolean).length;
const PATTERNS = [
  // «¿Eres un bot?» pregunta con quién habla; no pide un asesor (salvo que además lo pida: «quiero hablar con una persona real»).
  [
    'identity',
    /\b(eres|es|hablo con|estoy hablando con|me atiende|me contesta|esto es) (un |una |el |la )?(bot|robot|maquina|persona|humano|humana|ia|inteligencia artificial|asistente virtual|alguien real|persona real)\b|\bquien (eres|me atiende|me contesta|habla|escribe)\b|\bcon quien (hablo|estoy hablando|tengo el gusto)\b|^(bot|robot)$/,
    0.85,
    t =>
      !/\b(quiero|necesito|prefiero|mejor|asesor|asesora|agente|ponme|dame|pasame|pasa|pasas|pasen|comunicame|comunica|comunicas|comuniquen)\b/.test(
        t,
      ),
  ],
  // «persona» y «alguien» sueltos no piden un asesor («¿aplica para alguien que apenas empieza?»): sólo cuando se pide que alguien atienda.
  [
    'human',
    /\b(asesor|asesora|humano|atencion|hablar con|persona real|(con|a) (una|alguna) persona|una persona del equipo|(atienda|atiende|responda|conteste|ayude|escriba|llame) (una|alguna) persona|con alguien|alguien (que )?(me )?(atienda|ayude|llame|explique|responda|conteste)|alguien me (puede|podria)|llamenme|llamame|llamada|(pueden|podrian|puedes|podria|puede) (llamar|marcar)(me)?)\b/,
    0.9,
  ],
  [
    'refund',
    /\b(reembolso|devolucion|devolver|devuelv|queja|molest|pesimo|fraude|engan)|\b(regres\w*|quiero|y|de vuelta) mi dinero\b|\bmi dinero de (vuelta|regreso)\b|\bcancel\w* (mi |el |la )?(pedido|inscripcion|compra|lugar)\b/,
    0.9,
  ],
  // «No», «no gracias», «ya no me interesa», «no quiero inscribirme»: se despide sin insistir. Va antes de «enroll» y de «greeting» («me interesa»).
  [
    'decline',
    /^(no+|nel|nop|nope|no gracias|no muchas gracias|gracias no|gracias pero no|no por ahora|por ahora no|ahorita no|ahora no|no de momento|de momento no|por el momento no|no por el momento|no por le momento|por le momento no|mejor no|no quiero|ya no|no ya no|ya no gracias)$|\b(ya no|no) me interesa\b|\bno estoy interesad[oa]\b|\bya no (lo )?quiero\b|\b(no|ya no|todavia no|aun no) (me )?(quiero|voy a|pienso) (inscribir|registrar|apuntar|anotar)/,
    0.8,
    (t, raw) => words(t) <= 7 && !/[?¿]/.test(raw),
  ],
  // ---- Venta y posventa (docs/PLAN_RESPUESTAS_DE_VENTA.md). Busca trabajo, no un curso: no es una pregunta de cupo («vacante»).
  ['help', sales.JOBS, 0.8],
  // Datos para la constancia («mi nombre completo para la constancia es…», «les paso mis datos»): no son una pregunta del
  // certificado ni una inscripción nueva. Un correo o un nombre sueltos se reconocen en plan(), sólo si ya hay un pedido.
  ['cert_data', /\S/, 0.8, (t, raw) => sales.certDataSignal(t, raw)],
  // Qué pasa DESPUÉS de pagar, dicho antes de pagar: «cuando pague, ¿me mandan los accesos?», «si me inscribo hoy, ¿cuándo me
  // llega la info para entrar?». Antes «pague» se leía como «cómo pago» y «info» como «mándame la ficha» (GlobalVet, 9 dic 2026).
  ['after_pay', /\S/, 0.85, t => sales.isAfterPay(t)],
  // Accesos después de pagar («¿dónde entro?», «no me llegó el enlace», «no me han agregado al grupo»).
  // Sólo con una inscripción activa o un pedido pagado o en revisión (plan() la vuelve a leer sin esta regla si no los hay).
  ['access', /\S/, 0.8, t => sales.isAccess(t)],
  // «Ya realicé el pago de mi inscripción»: avisar de un pago gana siempre a la inscripción (antes creaba otro pedido).
  ['payment', /\S/, 0.85, t => sales.claimsPaid(t)],
  // «¿Ya quedó mi inscripción?»: pregunta el estado de su pedido, no pide otro.
  ['payment', /\b((ya )?quedo (mi |la )?(inscripcion|lugar)|ya estoy inscrit[oa]|ya tengo (mi )?lugar)\b/, 0.8],
  // «Ya me inscribí», «gracias, ya me registré»: avisa que ya lo hizo. «Ya me inscribí a otro» se despide: no entra aquí.
  ['payment', /\bya me (inscribi|registre)\b/, 0.8, t => words(t) <= 8 && !/\b(otr[oa]s?|no pude|no puedo)\b/.test(t)],
  // «no me llegó la confirmación»: algo que no le llegó; lo ve una persona (sin decir que se revisa un pago)
  [
    'payment',
    /\b(no|nunca|todavia no|aun no)( me)? (llego|llega|ha llegado) (la|el|mi) (confirmacion|recibo|correo de confirmacion)\b/,
    0.8,
  ],
  // «¿Hasta qué día me puedo registrar?» pregunta un plazo: no pide crear un pedido todavía.
  ['schedule', sales.DEADLINE, 0.8],
  [
    'enroll',
    /\b(inscrib|registr|apuntar|apuntarme|apunto|anotarme|quiero el curso|quiero entrar|quiero tomarlo|me anoto|como me inscribo)/,
    0.85,
    t =>
      !/\b(no|ya no|todavia no|aun no) (me )?(quiero|voy a|pienso|deseo) (inscribir|registrar|apuntar|anotar|el curso|entrar|tomarlo)/.test(
        t,
      ) &&
      // «me registré pero no me llegó nada», «ya me inscribí»: dice que ya lo hizo, no pide un pedido nuevo
      !/\b(ya )?(me )?(registre|inscribi|apunte|anote)\b/.test(t) &&
      // «aún no me inscribo, ¿hay cupo?», «si me inscribo hoy, ¿me dan descuento?»: preguntan otra cosa
      !/\b(no|aun no|todavia no) me (inscribo|registro|apunto)\b|\bsi me (inscribo|registro|apunto)\b/.test(t) &&
      // «quiero información del registro»: pide información, no un pedido
      !/\b(informacion|info|informes)\b/.test(t),
  ],
  // Inscripción dicha como sustantivo o decisión: «el proceso de inscripción», «apartar mi lugar», «lo tomo», «me apunto».
  [
    'enroll',
    /\b(inscripcion|apartar (mi |el |un )?lugar|aparto (mi )?lugar|aparta(me|r)? (mi |un )?lugar|quiero (mi|un) lugar|lo tomo|la tomo|lo quiero tomar|quiero tomar(lo)?|me apunto|estoy interesad[oa] en (tomarlo|tomar|inscribirme|el curso))\b/,
    0.8,
    // «¿qué incluye la inscripción?» y «gracias, lo tomo en cuenta» no piden un pedido
    // Sólo una decisión dicha sin pregunta (revisión, M1): «¿la inscripción es en línea?», «si lo tomo, ¿me dan constancia?»
    // y «¿ya quedó mi inscripción?» piden información, no un pedido.
    (t, raw) =>
      !/[?¿]/.test(String(raw || '')) &&
      !/\b(cuanto|costo|precio|cuesta|requisitos?|cierran|hasta|incluye|incluyen|en cuenta|si lo tomo|si la tomo|ya quedo|quedo|en linea|constancia|certificado)\b|\bno (quiero|voy a|pienso)\b/.test(
        t,
      ),
  ],
  // «Está caro», «no me alcanza»: no es una pregunta de pago ni de precio; se contesta con el precio vigente, lo que incluye y la invitación a inscribirse (docs/PLAN_IA_SIEMPRE_VENDE.md).
  [
    'objection',
    /\b(caro|cara|carisimo|carisima|costoso|costosa|no me alcanza|no tengo (dinero|presupuesto|para pagar(lo)?)|no puedo pagar(lo)?|fuera de mi presupuesto|es mucho dinero|mas barato|mas economico|rebaja)\b/,
    0.75,
    // «No tengo dinero, ¿el próximo mes hay otro?» pregunta por otra fecha: no es «está caro»
    t => !/comprobante|pague|transferi|deposite|\btiempo\b/.test(t) && !sales.NEXT.test(t),
  ],
  // «No tengo tiempo», «estoy de guardia»: tampoco es una pregunta de fechas (antes recibía otra vez la ficha de fechas).
  [
    'objection',
    sales.TIME_OBJECTION,
    0.75,
    (t, raw) =>
      !/\b(grabaci\w*|grabad[oa]s?|repeticion|ver despues|verlo despues|verla despues)\b/.test(t) &&
      !(/[?¿]/.test(raw) && /\b(a que hora|que hora|cuando|que dias?|horario)\b/.test(t)), // «¿a qué hora es? salgo tarde» pregunta la hora
  ],
  // «¿Cuánto hay que pagar?» pregunta el precio, no una forma de pago: va antes que «payment».
  [
    'price',
    /\bcuanto (se |hay que |tengo que |debo |voy a |seria para |quedaria para |es lo que hay que |es lo que voy a |es lo que debo )?(pag(a|ar|o)|cobran|transferir|depositar)\b/,
    0.85,
  ],
  [
    'payment',
    /\b(comprobante|pague|pago|pagos|pagar|transferencia|transferi|transfiero|deposito|deposite|depositar|tarjeta|oxxo|spei|factura|facturan?|facturar|cfdi|iva|meses sin intereses|msi|parcialidades|mensualidades|en (dos|2|tres|3) (partes|pagos)|numero de cuenta|cuenta bancaria|clabe|voucher|baucher|bauche|donde (se )?pag(a|o|an)|a que cuenta|a cual cuenta|(los )?datos (de pago|bancarios|para (el |la )?(pago|deposito|transferencia|transferir|depositar))|paypal|transferir(les|te|lo)?|en efectivo|mercado ?pago)\b/,
    0.85,
    // «¿hay descuento si pago de contado?» pregunta por un descuento: lo contesta el precio
    // y «¿si lo pago hoy me llega la constancia?» pregunta por la constancia
    t =>
      !/\b(descuentos?|promos?|promocion|promociones|ofertas?)\b/.test(t) &&
      (sales.claimsPaid(t) || !/\b(constancia|certificado|diploma)\b/.test(t)),
  ],
  // Duración va antes que precio: «¿cuánto dura?» no es una pregunta de precio. «¿Cuánto tiempo tengo para…?» tampoco es de duración.
  [
    'duration',
    /\b(duracion|cuanto duran?|cuantas (horas|sesiones|clases|semanas)|cuantos minutos dura|cuanto tiempo (dura|es|son|tarda|lleva|toma)|cuantos dias (es|son|dura)|cuantos dias$|que tiempo dura|por cuanto tiempo|cuantos meses|(es )?solo (es )?(un|1) dia|(es )?una sola (clase|sesion))\b/,
    0.8,
    t => !(/\bpor cuanto tiempo\b/.test(t) && /\b(grab\w*|videos?|accesos?|disponibles?|ver)\b/.test(t)),
  ],
  [
    'price',
    /\b(precio|precios|cuestan?|costo|costos|inversion|es gratis|gratuito|promo|promos|promocion|promociones|descuento|descuentos|oferta|cupon|cupones|cuanto (cuestan?|valen?|salen?|es|seria|cobran|me queda|queda)|en cuanto|que vale|queda en \d+)\b|^cuanto$/,
    0.85,
  ],
  // Otra fecha («¿va a haber otra fecha?», «avísame de la siguiente»): ni la ficha de siempre ni una pregunta sin respuesta.
  [
    'schedule',
    /\S/,
    0.8,
    t => sales.NEXT.test(t) || (sales.NOTIFY.test(t) && /\b(siguiente|proxima|otra|vuelv\w*|abrir|abran)\b/.test(t)),
  ],
  // «¿Hay repetición?» o «¿lo veo después?» preguntan por la grabación aunque mencionen el horario.
  [
    'recording',
    /\b(repeticion|se graban?|quedan? grabad[oa]s?|lo veo despues|verlo despues|verla despues|ver despues|grabacion|grabaciones|grabad[oa]s?)\b/,
    0.8,
  ],
  // «Trabajo a esa hora, si no puedo entrar en vivo, ¿cómo le hago?» pregunta qué pasa si no se conecta: lo contesta la grabación,
  // no la modalidad (prueba de GlobalVet, 10 dic 2026). «¿Es en vivo?» sigue siendo modalidad.
  [
    'recording',
    /\b(si no (puedo|pudiera|podria|alcanzo a) (entrar|conectarme|estar|asistir|llegar)|no (puedo|podre|podria|alcanzo a) (entrar|conectarme|asistir|estar) en vivo|(me )?(pierdo|pierda|perdi) (una|la|alguna|algun|un) (clase|sesion|dia)|si falto|(regreso|vuelvo|llego) de (mis )?(vacaciones|viaje)|(estoy|estare|ando|andare|voy a estar) de (vacaciones|viaje)|(salgo|me voy) de (vacaciones|viaje)|no (voy a|podre|podria) estar|no estare)\b/,
    0.8,
  ],
  [
    'schedule',
    /\b(fecha|fechas|horario|horarios|calendario|empieza|empiezan|inicia|inician|comienza|comienzan|arranca|a que hora|que hora|(que|cual|primer|ultimo|proximo) dias?|cuando (es|son|seria|empieza|empiezan|inicia|inician|comienza|comienzan|arranca|abren|hay|toca)|para cuando|quien (lo |la |los |las |nos )?(da|dara|imparte|impartira|ensena|va a dar|va a impartir)|quien es (el|la) (doctor|doctora|ponente|maestr[oa]|profe|profesor|profesora|docente)|(doctor|doctora|ponente|maestr[oa]|profe) que (lo|la) (da|imparte|va a dar)|(son|es|seran|sera|hay clases?|dan clases?) (de |el |los |en )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?|(lunes|martes|miercoles|jueves|viernes|sabado|domingo)s? (a|y) (lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?|(son|es|seran|hay clases?|dan clases?) (entre semana|(en |el |los )?fin(es)? de semana)|docente|docentes|profesor|profesora|profesores|maestro|maestra|maestros|instructor|instructores|ponentes?|expositor(es)?|(es|son|sera|seria) (en la|por la|de) (noche|tarde|manana)|hoy (es|hay) (la )?clase|es hoy|ya empezo|ya inicio|ya comenzo|ya arranco|q dias?|a q hora|q hora|a que hr|que hr|a q hr)\b|^cuando$/,
    0.8,
  ],
  [
    'syllabus',
    /\b(temario|incluye|temas?|contenido|que voy a aprender|programa|de que (se )?trata|que (se )?(ve|vera|veremos|ensenan)|que es (esto|eso|el curso)|en que consiste|de que es)\b/,
    0.8,
  ],
  // Validez oficial, SEP, cédula, valor curricular: se contesta sólo lo que consta (ver plan()), nunca «Sí».
  ['certificate', /\S/, 0.85, t => sales.isValidity(t)],
  // «diplomados» no es «diploma»: «¿manejan diplomados?» pregunta por otros cursos.
  ['certificate', /\b(certificad|constancia|diplomas?\b|aval|validez|reconocimiento)/, 0.85],
  [
    'requirements',
    // «requisitos?»: con «\b» tras «requisito» el plural no entraba (lo mostraron los chats reales de GlobalVet, 1 dic 2026);
    // «sin ser veterinaria», «puedo tomarlo sin…»: pregunta si le sirve sin el perfil.
    /\b(requisitos?|conocimientos previos|necesito saber|que necesito|(necesito|ocupo|se necesita|se ocupa|hay que (tener|prender)|debo (tener|prender)|tengo que (tener|prender)) (una |la |mi )?(camara|microfono|audifonos|bocinas|computadora|laptop|compu)|sin ser (veterinari[oa]s?|medic[oa]s?|profesional|tecnic[oa]s?|doctor[a]?)|(puedo|podria|se puede) tomar(lo|la)? sin|(desde|con|en) (el|mi|un) (celular|cel|telefono|tablet)|(es|son|sera) (solo |solamente |unicamente |exclusivo |exclusivamente )?para (medicos |puros |solo )?(veterinari[oa]s?|estudiantes|profesionales|cualquier persona|cualquiera|todo publico|(el )?publico en general)|solo (es )?para (medicos )?veterinari[oa]s?|(es necesario|necesito|tengo que|hay que|debo|se necesita|se requiere) ser (medic[oa] )?(veterinari[oa]|estudiante|profesional|mvz)|no soy (medic[oa] )?veterinari[oa]|publico en general|todo publico|(a|para) quien(es)? (esta|va) dirigido|solo (es )?(para|por) (mvz|vets?|medicos)|conocimientos? previos?|previo conocimiento|que escolaridad|no importa (que|si) no (sea|soy)|limite de edad|(desde|a partir de) que edad|menor de edad|si soy \w+ puedo (tomar|entrar|inscribirme))\b/,
    0.8,
  ],
  [
    'modality',
    /\b(modalidad|en linea|online|presencial|virtual|(hacen|tienen|hay|dan|manejan|ofrecen|son|seran) (cursos |clases |sesiones )?(presenciales|virtuales)|zoom|meet|plataforma|donde es|donde se imparte|donde me conecto|como me conecto|por donde (es|son|se da|dan|imparten|se imparte|se imparten|se dan)|en vivo|ubicad[oa]s?|ubicacion|sucursal|sucursales|direccion|donde (estan|se encuentran?|quedan|se ubican?|son)|de donde (son|es)|donde se toma|donde es la clase|donde son las clases|como son las clases|donde seria|como entro a la clase|como ingreso a la clase|como entro a las clases)\b/,
    0.8,
  ],
  ['recording', /\b(grabaci|grabad|graban?\b|grabar\b|no puedo asistir|repeticion|ver despues)/, 0.8],
  // «¿Aún está disponible?», «¿todavía se puede?», «¿sigue abierto?»: pregunta si todavía puede entrar (chats reales, 8 dic 2026).
  [
    'seats',
    /\b(aun|todavia|sigue|siguen)\b.{0,30}\b(disponibles?|disponibilidad|se puede|puedo|me puedo|abiert[oa]s?|vigentes?|hay (lugar|lugares|cupo))\b|\bhay disponibilidad\b|^(aun|todavia|si aun|se puede)$/,
    0.75,
    t =>
      words(t) <= 9 &&
      !/\b(no|pagar|pago|pagarlo|descuento|promo\w*|precio|grabad\w*|grabaci\w*|soy|estudiantes?|prepa)\b/.test(t),
  ],
  // Cupo y otros cursos: datos del catálogo.
  [
    'seats',
    /\b(cupos?|lugar|lugares|vacantes?|lleno|espacio|espacios)\b/,
    0.8,
    t =>
      /\b(hay|queda|quedan|cuantos|todavia|aun|tienen|lleno|disponibles?|cupos?)\b/.test(t) &&
      !/\b(estacion\w*|parking|auto|autos|carro|coche|lugar de (la clase|reunion))\b/.test(t), // «¿hay espacio para estacionarse?»
  ],
  // Pide una recomendación o nombra una especie o un tema («¿cuál me recomiendas?», «tengo un rancho», «¿tienen algo de
  // cirugía?»): se contesta con los cursos de la marca que coinciden (plan()), sin IA.
  ['courses', sales.RECOMMEND, 0.8],
  [
    'courses',
    // «¿tiene alguna lista de sus cursos?», «catálogo de cursos» (chats reales de GlobalVet, 1 dic 2026).
    /\b(otros?|mas|cuales|que) (cursos|diplomados|talleres)\b|\b(cursos|diplomados|talleres) (tienen|hay|manejan|ofrecen|dan|imparten)\b|\botro (curso|diplomado|taller)\b|\b(manejan|tienen|hay|ofrecen|dan|imparten) (otros? )?(cursos|diplomados|talleres)\b|\b(lista|listado|catalogo|oferta) de (sus |los |tus |todos los )?(cursos|diplomados|talleres)\b|\bque (servicios|cursos) (ofrecen|tienen|manejan|dan)\b|^cuales (tienen|hay|manejan)$/,
    0.8,
  ],
  // ---- Mensajes de trato. Casi todos exigen que el mensaje sea SÓLO eso, para no robarle una pregunta de verdad al conocimiento o a la IA.
  // «¿Cómo quedamos?», «¿en qué quedamos?»: pide en qué va la plática; antes recibía otra vez la ficha completa.
  ['recap', sales.RECAP, 0.75, t => words(t) <= 10],
  [
    'menu',
    /^(ver )?(las )?(opciones|menu)$|^el menu$|\bque (puedes|sabes|pueden) (hacer|responder|decirme)\b|\ben que (me )?(puedes|pueden) ayudar\b/,
    0.8,
  ],
  [
    'affirm',
    /^(si+|sip|simon|claro|claro que si|por supuesto|desde luego|si claro|por favor|porfa|porfavor|si por favor|si porfa|quiero|si quiero|lo quiero|si lo quiero|adelante|dale|va|sale|sale va|orale|bueno|andale|juega|si gracias|hagamoslo|de favor|si de favor|si me gustaria|me gustaria|si deseo|asi es|correcto|es correcto|cierto|si claro que si|si x favor|x favor|yo quiero|si quiero mi lugar)$/,
    0.6,
  ],
  [
    'later',
    /\b(espera|esperame|espereme|un momento|un momentito|un segundo|dame chance|dame un momento|permiteme|dejame (pensarlo|verlo|checarlo|revisarlo|consultarlo|platicarlo)|deja lo (pienso|checo|reviso|consulto|platico)|lo (voy a|tengo que|quiero) (pensar|consultar|checar|platicar|revisar)|lo (pienso|consulto|checo|platico)|voy a pensarlo|tengo que pensarlo|(luego|despues|manana|al rato|mas tarde|ahorita|en la tarde|en la noche|la proxima semana|en la quincena) (te|les|le) (aviso|digo|confirmo|escribo|marco)|te aviso|les aviso|cuando (cobre|me paguen)|mas adelante|en otra ocasion|para la proxima)\b/,
    0.6,
    (t, raw) => words(t) <= 12 && !/[?¿]/.test(raw) && !SITUATION.test(t),
  ],
  [
    'bye',
    /^(bye|bay|adios|hasta luego|hasta pronto|hasta manana|nos vemos|chao|chau|cuidate|cuidense)\b|\bque (tengas?|tengan|pases?|pasen) (un )?(buen|bonito|lindo|excelente|buena|bonita|linda)\b/,
    0.6,
    t => words(t) <= 6,
  ],
  [
    'help',
    /^(disculpa|disculpe|disculpen|perdon|perdona|oye|oiga|oigan|hey|ey|eh|m+|h+m+|que|como|a ver|dime|digame|mande|ayuda|ayudame|una pregunta|una duda|una consulta|tengo una (duda|pregunta|consulta)|tengo dudas|me (puedes|pueden|podrias|podrian) ayudar|necesito ayuda|siguen ahi|sigues ahi|estan ahi|hay alguien|nadie contesta|nadie responde|que mas|y luego|y ahora|como le hago|que hago|otra vez|repite|repiteme|como dices|que dices|duda|pregunta|tengo duda|que sigue|que procede|ahora que procede|que prosigue|cual es el siguiente paso|siguiente paso|que puedo hacer|como funciona|que paso|que pasa|contesta|contesten|no (te |le |les )?(entiendo|entendi|comprendo))( una pregunta| una duda| una consulta| por favor| porfa)?$/,
    0.6,
  ],
  [
    'greeting',
    /\b(hola|buen[oa]s?|buen dia|que tal|como estas?|informacion|info|inf|informes|detalles|datos del curso|flyer|imagen|me interesa|interesa|(estoy|sigo) (muy )?interesad[oa]|saludos|saber mas|cuentame|platicame|explicame)\b/,
    0.6,
    // «no me interesa, gracias, soy ama de casa» no pide información (los mensajes cortos ya los atendió «decline»)
    t => !/\b(ya no|no) (me )?interesa\b|\bno estoy interesad[oa]\b/.test(t),
  ],
  // «Bonita tarde» sola saluda; con «gracias» delante es una despedida y la atiende el agradecimiento.
  ['greeting', /\bbonit[oa] (dia|tarde|noche)\b/, 0.6, t => !/\bgracias\b/.test(t)],
  // Un agradecimiento no es una pregunta: «¿el curso vale la pena?» debe resolverse con conocimiento o IA, no con «¡con gusto!».
  [
    'thanks',
    /\b(gracias|perfecto|ok|vale|listo|entendido)\b/,
    0.5,
    (t, raw) => !/vale la pena/.test(t) && (words(t) <= 4 || !/[?¿]/.test(raw)),
  ],
  // Acuses cortos: «okey», «entiendo», «de acuerdo», «eso es todo», «jaja».
  [
    'thanks',
    /\b(okey|okay|oki|okis|va|sale|claro|excelente|genial|super|de acuerdo|esta bien|muy bien|que bien|ah ya|ya vi|ya entendi|entiendo|enterad[oa]|eso es todo|es todo|nada mas|y ya|ja(ja)+|je(je)+|quedo (al )?pendiente|quedo atent[oa]|no se preocupe|no te preocupes|no hay problema|(le|te|se lo|les) agradezco( mucho)?|una disculpa|enseguida|bien|amen)\b/,
    0.5,
    (t, raw) => words(t) <= 4 && !/[?¿]/.test(raw),
  ],
];

// ---- La IA lee el mensaje que las reglas no entendieron (docs/PLAN_IA_LEE_EL_MENSAJE.md) ----
// Lista CERRADA de lo que la IA puede decir que la persona quiso. Cada clave trae la frase con la que el motor vuelve a
// armar la respuesta («say»): la frase debe caer en la regla correcta (test/ia-lee-el-mensaje.test.mjs lo comprueba).
// La CLAVE acota lo que puede pasar, no sólo la frase:
//  · «may»: lo único que esa lectura puede provocar además de contestar («order» = armar el pedido, «handoff» = pasar a una
//    persona). Sin «may», la lectura sólo puede terminar en una respuesta. Ninguna lectura cambia la conversación de curso.
//  · «strict»: las claves con efecto piden más confianza (READ_STRICT).
//  · «free»: «sí» y «no» se leen contra el último mensaje del asistente, así que su intención final no es fija.
//  · «restate»: sólo aquí se usa la pregunta bien escrita por la IA (conserva el tema que la persona mencionó).
// «otra» no trae frase: se usa la pregunta bien escrita, sólo para buscar en el conocimiento aprobado. «baja» tampoco:
// una lectura NUNCA da de baja; se le dice a la persona cómo pedirla.
export const READ_KEYS = [
  {
    key: 'inscribirse',
    say: 'Quiero inscribirme',
    hint: 'decide inscribirse, apartar su lugar o comprar el curso (no si sólo lo está pensando)',
    may: ['order', 'handoff'],
    strict: true,
  },
  { key: 'precio', say: '¿Cuál es el precio?', hint: 'pregunta cuánto cuesta o si hay promoción' },
  {
    key: 'fechas',
    say: '¿Qué fechas y horario tiene?',
    hint: 'cuándo empieza, qué días, a qué hora o quién lo imparte',
  },
  { key: 'temario', say: '¿Cuál es el temario?', hint: 'qué temas se ven o de qué trata' },
  { key: 'duracion', say: '¿Cuánto dura el curso?', hint: 'cuánto dura o cuántas sesiones son' },
  {
    key: 'modalidad',
    say: '¿Es en línea o presencial?',
    hint: 'si es en línea o presencial, dónde es o por qué plataforma',
  },
  { key: 'grabacion', say: '¿Las clases quedan grabadas?', hint: 'si puede verlo después o si queda grabado' },
  { key: 'certificado', say: '¿Entregan constancia?', hint: 'constancia, certificado, diploma o su validez' },
  {
    key: 'requisitos',
    say: '¿Cuáles son los requisitos?',
    hint: 'a quién va dirigido, qué necesita o si le sirve sin ser del área',
  },
  { key: 'cupo', say: '¿Todavía hay lugares?', hint: 'si todavía hay lugar o si aún puede entrar' },
  {
    key: 'cursos',
    say: '¿Qué otros cursos tienen?',
    hint: 'pide otros cursos, o uno de cierto tema o especie',
    restate: true,
  },
  {
    key: 'como_pagar',
    say: '¿Cómo puedo pagar?',
    hint: 'formas de pago, a qué cuenta depositar o cómo se paga',
  },
  {
    key: 'ya_pague',
    say: 'Ya realicé el pago',
    hint: 'afirma que YA pagó o que ya mandó su comprobante (no si dice que va a pagar)',
    may: ['handoff'],
    strict: true,
  },
  {
    key: 'persona',
    say: 'Quiero hablar con un asesor',
    hint: 'pide que lo atienda una persona',
    may: ['handoff'],
    strict: true,
  },
  {
    key: 'queja',
    say: 'Tengo una queja',
    hint: 'está molesto, reclama o pide que le devuelvan su dinero',
    may: ['handoff'],
    strict: true,
  },
  { key: 'info', say: 'Quiero información', hint: 'saluda o pide información en general' },
  { key: 'caro', say: 'Está caro', hint: 'dice que es caro o que no le alcanza' },
  { key: 'luego', say: 'Lo voy a pensar', hint: 'lo va a pensar o avisa después' },
  {
    key: 'si',
    say: 'Sí',
    hint: 'acepta lo que el asistente le acaba de proponer en su último mensaje',
    may: ['order', 'handoff'],
    strict: true,
    free: true,
  },
  {
    key: 'no',
    say: 'No, gracias',
    hint: 'rechaza lo que se le propuso o dice que el curso ya no le interesa (si pide que no le escriban más, es «baja»)',
    strict: true,
    free: true,
  },
  {
    key: 'baja',
    say: null,
    hint: 'pide que ya no le escriban, que lo quiten de la lista o no recibir más mensajes',
  },
  { key: 'gracias', say: 'Gracias', hint: 'sólo agradece o se despide' },
  { key: 'otra', say: null, hint: 'una pregunta de verdad sobre el curso que no es ninguna de las anteriores' },
  {
    key: 'nada',
    say: null,
    hint: 'no pregunta ni pide nada: un dato suelto, un nombre, algo sin sentido o un tema ajeno a los cursos',
  },
];
const READ_MIN = 0.6; // confianza mínima de la lectura
const READ_STRICT = 0.85; // …y la de las claves que pueden armar un pedido o pasar a una persona
const READ_MARK = 'La IA leyó el mensaje'; // así empieza la nota en la bitácora; con ella se cuentan las lecturas de un chat
// Lo que una lectura de la IA nunca decide por la persona: la baja y guardar datos para la constancia.
const READ_DENY = ['opt_out', 'cert_data'];
// Con «otra», la pregunta reescrita sólo puede acabar en una respuesta informativa (catálogo o conocimiento aprobado).
const READ_INFO = [
  'price',
  'schedule',
  'syllabus',
  'duration',
  'modality',
  'recording',
  'certificate',
  'requirements',
  'seats',
  'courses',
];
// ¿Vale la pena leerlo? Algo con palabras; no un número, un emoji o un texto enorme.
const readable = raw => {
  const t = normalize(raw).replace(/\s+/g, ' ').trim();
  return t.length >= 3 && t.length <= 600 && /[a-zñ]{3,}/.test(t);
};
// La pregunta reescrita por la IA, sólo si es corta y no trae contactos, enlaces ni números largos.
const restatement = q => {
  const t = redactContact(String(q || ''))
    .replace(/\s+/g, ' ')
    .trim();
  return !t || t.length > 200 || linkKeys(t).length || /\d{5,}/.test(t) || /[<>{}]/.test(t) ? null : t;
};

// La intención de un mensaje según las reglas, sin base de datos (la baja «opt_out» la decide classify(), que sí la
// tiene). La usan classify() y las herramientas que miden el banco de frases.
export function classifyText(raw, { skip = [] } = {}) {
  const t = clean(raw);
  if (!t)
    return /[?¿]/.test(String(raw || ''))
      ? { intent: 'help', confidence: 0.6 }
      : /\p{Extended_Pictographic}/u.test(String(raw || ''))
        ? { intent: 'thanks', confidence: 0.5 }
        : { intent: 'unknown', confidence: 0 };
  for (const [intent, re, confidence, when] of PATTERNS)
    if (!skip.includes(intent) && re.test(t) && (!when || when(t, String(raw || '')))) return { intent, confidence };
  return { intent: 'unknown', confidence: 0 };
}

// Motor de respuestas v2. Reglas del proyecto que cumple: precios/fechas/cupos sólo del catálogo; nunca confirma pagos ni
// inscripciones; cada decisión queda en reply_log con intención, fuentes y motivo; las llamadas al proveedor de IA van fuera
// de las transacciones (plan() y commit() son síncronos; el proveedor se consulta entre ambos).
export function createReplies({
  db,
  catalogue,
  crm,
  contacts,
  operations,
  insertMessage,
  provider,
  payments = null,
  content = null,
  flows = null,
  now = Date.now,
  env = process.env,
}) {
  const TOP_K = Math.max(1, Math.min(20, Number(env.AI_KB_TOP_K) || 6)); // entradas de conocimiento que recibe la IA por llamada
  // Lecturas de la IA (docs/PLAN_IA_LEE_EL_MENSAJE.md): cuántas por conversación en 24 horas (AI_READ_MAX_PER_CHAT; 0 las apaga).
  const READ_CAP =
    env.AI_READ_MAX_PER_CHAT === undefined || env.AI_READ_MAX_PER_CHAT === ''
      ? 5
      : Math.max(0, Math.min(50, Math.floor(Number(env.AI_READ_MAX_PER_CHAT)) || 0));
  const recentReads = id =>
    db
      .prepare('SELECT count(*) n FROM reply_log WHERE conversation_id=? AND created_at>? AND reason LIKE ?')
      .get(id, now() - 86400000, '%' + READ_MARK + '%').n;
  const defaults = brandId => ({
    brand_id: brandId,
    mode: 'templates',
    provider_enabled: 0,
    max_unknown: 2,
    emojis: 1,
    flyer: 1,
    tone: 'vendedor',
    revision: 0,
    updated_by: null,
    updated_at: null,
  });
  const settings = brandId =>
    db.prepare('SELECT * FROM reply_settings WHERE brand_id=?').get(brandId) || defaults(brandId);
  // La imagen «Datos de pago» que la marca subió en Modo real (brand_real_mode.payment_image_file_id), o null. Es un
  // archivo de su biblioteca: aquí sólo viaja el id; ningún dato de cuenta pasa por el texto del asistente.
  const paymentImageOf = brandId => {
    try {
      return db.prepare('SELECT payment_image_file_id f FROM brand_real_mode WHERE brand_id=?').get(brandId)?.f || null;
    } catch {
      return null;
    }
  };
  const entry = id =>
    typeof id === 'string' ? db.prepare('SELECT * FROM knowledge_entries WHERE id=?').get(id) : null;
  const view = e => e && { ...e, variants: JSON.parse(e.variants) };
  const approved = (brandId, courseId) =>
    db
      .prepare(
        "SELECT * FROM knowledge_entries WHERE brand_id=? AND status='approved' AND (course_id IS NULL OR course_id=?) ORDER BY course_id IS NULL,updated_at DESC",
      )
      .all(brandId, courseId)
      .map(view);

  // La ficha de cada curso: el conocimiento aprobado ligado a ese curso. Sus variantes son palabras parecidas (alias) para
  // recomendar aunque la persona no use el nombre técnico; su pregunta y respuesta cuentan como parte del temario.
  const courseNotes = brandId => {
    const map = new Map();
    for (const e of db
      .prepare(
        "SELECT course_id,question,variants,answer FROM knowledge_entries WHERE brand_id=? AND status='approved' AND course_id IS NOT NULL",
      )
      .all(brandId)) {
      if (incompleteAnswer(e.answer)) continue;
      const n = map.get(e.course_id) || { aliases: [], text: '' };
      n.aliases.push(...JSON.parse(e.variants));
      n.text += '\n' + e.question + '\n' + e.answer;
      map.set(e.course_id, n);
    }
    return map;
  };
  const withNotes = (k, notes) =>
    k && {
      ...k,
      syllabus: (k.syllabus || '') + (notes.get(k.id)?.text || ''),
      aliases: notes.get(k.id)?.aliases || [],
    };

  // `skip`: intenciones que no aplican a esta conversación (p. ej. 'access' sin inscripción ni pedido pagado).
  function classify(raw, { skip = [] } = {}) {
    if (contacts.isOptOutText(raw)) return { intent: 'opt_out', confidence: 0.95 };
    return classifyText(raw, { skip });
  }
  // Todas las intenciones que aparecen en el mensaje, en el orden de las reglas (para contestar varias preguntas a la vez).
  function classifyAll(raw) {
    const t = clean(raw),
      found = [];
    for (const [intent, re, , when] of PATTERNS)
      if (!found.includes(intent) && re.test(t) && (!when || when(t, String(raw || '')))) found.push(intent);
    return found;
  }
  // Respuestas seguidas SIN contestar: intención desconocida y ninguna fuente de conocimiento (ni aprobado ni usado por la IA). Una pregunta que
  // el conocimiento o la IA sí contestaron no cuenta, y los mensajes de trato («ok», «¿sigues ahí?») ni suman ni reinician la cuenta.
  const unanswered = r => {
    if (r.intent !== 'unknown') return false;
    try {
      // Elegir o cambiar de curso («2» tras la lista) sí se atendió: recibió la ficha del curso nuevo. No cuenta.
      return !JSON.parse(r.sources).some(s => s.type === 'knowledge' || s.type === 'course_switch');
    } catch {
      return true;
    }
  };
  const unknownStreak = conversationId => {
    let n = 0;
    for (const r of db
      .prepare(
        "SELECT intent,sources,action FROM reply_log WHERE conversation_id=? AND action IN ('replied','suggested','escalated') ORDER BY created_at DESC,rowid DESC LIMIT 10",
      )
      .all(conversationId)) {
      if (r.action === 'escalated') break;
      if (r.intent !== 'menu' && SOFT_INTENTS.includes(r.intent)) continue;
      if (unanswered(r)) n++;
      else break;
    }
    return n;
  }; // pedir las opciones (o decir «no» a la persona) reinicia la cuenta
  // Último mensaje que recibió la persona, si fue del asistente: su texto y si era la propuesta de pasar con una persona.
  const lastBot = (conversationId, cycleId = null) => {
    const m = db
      .prepare(
        "SELECT id,text,sender_kind FROM messages WHERE conversation_id=? AND sender_kind!='customer' AND created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0) ORDER BY seq DESC LIMIT 1",
      )
      .get(conversationId, cycleId);
    if (!m || m.sender_kind !== 'automation') return null;
    const r = db
      .prepare('SELECT intent,sources FROM reply_log WHERE conversation_id=? AND reply_message_id=?')
      .get(conversationId, m.id);
    return {
      text: String(m.text || ''),
      intent: r?.intent || null,
      choices:
        r?.intent === 'choose_course' ? JSON.parse(r.sources || '[]').find(s => s.type === 'course_choices') : null,
      // las áreas que se le mostraron («¿Qué área te interesa?»), en ese orden (docs/PLAN_CARRUSEL_POR_AREA.md)
      areas:
        r?.intent === 'choose_area'
          ? JSON.parse(r.sources || '[]').find(s => s.type === 'area_choices')?.names || null
          : null,
      offer: Boolean(r && r.sources.includes('"kind":"offer_human"')),
    };
  };
  // Las áreas de la última lista «¿Qué área te interesa?» de esta atención, aunque después hayan llegado otros mensajes:
  // en WhatsApp la persona puede volver a tocar un renglón de una lista anterior (docs/PLAN_CARRUSEL_POR_AREA.md).
  const lastAreaMenu = (conversationId, cycleId = null) => {
    const r = db
      .prepare(
        "SELECT sources FROM reply_log WHERE conversation_id=? AND intent='choose_area' AND action IN ('replied','suggested') AND created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0) ORDER BY created_at DESC,rowid DESC LIMIT 1",
      )
      .get(conversationId, cycleId);
    return r ? JSON.parse(r.sources || '[]').find(s => s.type === 'area_choices')?.names || null : null;
  };
  // Sólo mensajes anteriores del mismo curso y ciclo para recomendar desde lo que contó el alumno.
  const saidBefore = (c, trigger, changed) =>
    priorTurns(db, c, trigger, { changed })
      .filter(m => m.role === 'customer')
      .slice(0, 30)
      .map(m => m.text)
      .reverse();
  // ¿Lo último que dijo el asistente fue preguntar «¿Qué tema te interesa?» (la recomendación sin tema)?
  const askedTopic = shown =>
    Boolean(shown && shown.intent === 'courses' && /¿Qué tema te interesa\?/.test(shown.text));
  // ---- Número de WhatsApp que atiende toda la marca (docs/PLAN_NUMERO_POR_CONSULTORA.md). Decide, sin escribir nada, si este mensaje elige o cambia el
  // curso de la conversación: por el número de la lista que se le acaba de ofrecer o porque nombra un curso de la marca. Con el curso todavía por elegir
  // basta una palabra propia del curso; a media conversación hace falta además una señal («el de aves», «también…»), y un pedido vigente lo impide.
  // ¿Se puede pasar la conversación al curso `hit`? 'same' (ya es su curso), 'taken' (la persona ya tiene otra conversación abierta de ese curso en
  // el mismo canal), 'blocked' (tiene un pedido vigente del curso actual: no se cambia solo) u 'ok'. Sólo lee: quien cambia es crm.moveConversation.
  function courseSwitch(c, hit) {
    const pending = Boolean(c.course_pending);
    if (!pending && hit.id === c.course_id) return 'same';
    if (
      db
        .prepare(
          "SELECT 1 FROM conversations WHERE customer_id=? AND course_id=? AND edition_id=? AND channel=? AND status!='resolved' AND id!=?",
        )
        .get(c.customer_id, hit.id, hit.editionId, c.channel, c.id)
    )
      return 'taken';
    if (!pending && payments?.openOrder(c.id)) return 'blocked';
    return 'ok';
  }
  // El curso que nombra una respuesta: el número de la lista que se le mostró (`titles`, en el orden en que salieron) o el nombre del curso. La misma
  // lectura que route() hace con la lista del asistente; `strict` pide además una señal («el de…», «curso») cuando la persona no está eligiendo.
  const pickCourse = (list, text, { titles = null, strict = false } = {}) =>
    (titles?.length && byNumber(list, text, titles.map((t, i) => i + 1 + '. ' + t).join('\n'))) ||
    matchCourse(list, text, { strict });
  // Devuelve null si no aplica (laboratorio, o número de un solo curso); si no, {list, pending, course? | ask? | blocked?}.
  function route(c, trigger) {
    if (!c.wa_number && !c.social_account) return null;
    // Instagram y Messenger (docs/PLAN_INSTAGRAM_MESSENGER.md): la página o cuenta también puede atender toda la marca.
    const number = c.wa_number
        ? db.prepare('SELECT multi FROM wa_numbers WHERE phone_number_id=?').get(c.wa_number)
        : db.prepare('SELECT multi FROM social_accounts WHERE account_id=?').get(c.social_account),
      pending = Boolean(c.course_pending);
    if (!number?.multi && !pending) return null;
    const list = brandCourses(db, catalogue, c.brand_id),
      base = { multi: true, list, pending };
    if (pending && list.length === 1) return { ...base, course: list[0] };
    // «Cambio de Citología a Dermatología» nombra ambos cursos, pero el destino es explícito.
    const words = clean(trigger.text);
    // Un saludo suelto («Hola», «buenas tardes») vuelve a empezar: se le muestra el menú otra vez y no cuenta como
    // respuesta que no se entendió (docs/PLAN_CARRUSEL_POR_AREA.md).
    if (words && words.split(' ').every(w => HELLO_WORDS.has(w)) && words.split(' ').some(w => HELLO_START.has(w)))
      base.hello = true;
    const shown = lastBot(c.id, c.cycle_id);
    if (!pending && !shown?.choices && /\bno (?:me cambio|(?:quiero|voy a) cambiar(?:me)?)\b/.test(words)) return base;
    const change =
      !pending &&
      !/\bno (?:me cambio|(?:quiero|voy a) cambiar(?:me)?)\b/.test(words) &&
      /\b(?:cambio|cambiar(?:me)?|cambiame) de (.+?) (?:a|al|por) (.+)/.exec(words);
    const destination = change && matchCourse(list, change[1])?.id === c.course_id && matchCourse(list, change[2]);
    const { named, plain } = courseMentions(list, trigger.text);
    // Lo que tocó en WhatsApp (docs/PLAN_CARRUSEL_POR_AREA.md): «Ver curso» de una tarjeta del carrusel o un renglón de
    // la lista de cursos de un área llevan `course:<id>`; un renglón de la lista de áreas, `area:<n>`.
    const tapped = tappedId(db, trigger.id);
    const tappedCourse = list.find(k => k.id === COURSE_ID.exec(tapped || '')?.[1]) || null;
    if (tappedCourse) base.tapped = true;
    // Contesta «¿Qué área te interesa?»: un área de varios cursos se le muestra (carrusel o lista); la de un solo curso
    // lo elige; «Ver todos» pide la lista completa.
    let areaHit = null;
    // Un renglón tocado de una lista de áreas anterior también cuenta (sólo el toque, no el texto escrito).
    const areaMenu =
      shown?.areas || (!tappedCourse && AREA_ID.test(tapped || '') ? lastAreaMenu(c.id, c.cycle_id) : null);
    if (areaMenu && !tappedCourse) {
      const picked = pickArea(areaGroups(db, list, c.brand_id), areaMenu, shown?.areas ? trigger.text : '', tapped);
      if (picked === 'all') return { ...base, ask: true, all: true };
      if (picked?.courses.length > 1) return { ...base, ask: true, narrow: picked.courses, area: picked.name };
      if (picked) {
        areaHit = picked.courses[0];
        base.tapped = true;
      }
    }
    const explicit = tappedCourse || areaHit || destination || correctedCourse(list, trigger.text);
    const choices = shown?.choices?.ids.map(id => list.find(k => k.id === id)).filter(Boolean);
    // «el 3» a una lista de 2 cursos: no es una pregunta sin respuesta; se le dice que esa opción no está y se le vuelve a
    // mostrar la misma lista (prueba de GlobalVet, 10 dic 2026: recibía «Esa pregunta todavía no la tengo a la mano»).
    if (!explicit && shown?.intent === 'choose_course') {
      const lines = [...String(shown.text || '').matchAll(/^(\d{1,2})\. (.+)$/gm)];
      const n = lines.length ? chosenIndex(trigger.text, lines.length) : null;
      const again = lines.map(l => list.find(k => k.title === l[2].trim())).filter(Boolean);
      if (n > lines.length && again.length >= 2) return { ...base, ask: true, narrow: again, missed: n };
    }
    const safeSelection = !/\b(?:no|excepto|menos|descarto)\b/.test(plain);
    const wantsStudent = () =>
      Boolean(
        shown?.choices?.student ||
        discountAudience(trigger.text, () => false) === 'estudiante' ||
        requestedStudentRate(db, c, trigger.seq),
      );
    // «No sé si A o B» sigue siendo una elección pendiente. Una negación no elige un curso.
    if (!explicit && named.length > 1)
      return { ...base, ask: true, narrow: named, clarify: true, studentChoice: wantsStudent() };
    const selection =
      safeSelection &&
      named.length === 1 &&
      (choices ||
        pending ||
        /\b(?:intere[sz]a|mejor|quiero|precio|cuesta|descuento|descueto|inscribirme|pagar)\b/.test(plain)) &&
      named[0];
    const hit =
      explicit ||
      (shown && byNumber(list, trigger.text, shown.text)) ||
      selection ||
      (!choices &&
        !/\bno (?:me interesa|quiero|busco)\b/.test(plain) &&
        matchCourse(list, trigger.text, { strict: !pending }));
    if (choices && !hit && list.length < 2) return { ...base, clarificationHandoff: true };
    if (choices && !hit)
      return {
        ...base,
        ask: true,
        narrow: choices.length >= 2 ? choices : list,
        clarify: true,
        studentChoice: wantsStudent(),
      };
    if (choices && hit && wantsStudent()) base.confirmStudent = true;
    if (hit && (pending || hit.id !== c.course_id)) {
      const verdict = courseSwitch(c, hit);
      if (verdict === 'taken' && choices) return { ...base, clarificationHandoff: true };
      if (verdict === 'taken') return { ...base, ask: pending && list.length > 1 };
      if (verdict === 'blocked') return { ...base, blocked: hit };
      return { ...base, course: hit };
    }
    // Contesta la lista que el asistente acaba de mostrar («2», «el segundo», el nombre) eligiendo el curso que YA es el de la
    // conversación: no cambia nada, pero sí es una elección y recibe la ficha de ese curso (prueba con teléfonos propios, 10 dic 2026).
    if (hit && !pending && hit.id === c.course_id && shown?.intent === 'choose_course') return { ...base, same: hit };
    // Nombró algo que comparten varios cursos y ninguno gana: se le preguntará sólo por ésos (sin cambiar nada todavía).
    const narrow = hit ? [] : candidates(list, trigger.text, { strict: !pending });
    return { ...base, ask: pending && list.length > 1, narrow: narrow.length ? narrow : null };
  }
  // Cuántas veces seguidas se le preguntó el curso (o el área). Mostrar los cursos del área que eligió también cuenta,
  // pero ahí termina la cuenta: elegir un área fue avanzar (docs/PLAN_CARRUSEL_POR_AREA.md).
  const askedStreak = (conversationId, cycleId) => {
    let n = 0;
    for (const r of db
      .prepare(
        "SELECT intent,sources FROM reply_log WHERE conversation_id=? AND action IN ('replied','suggested') AND created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0) ORDER BY created_at DESC,rowid DESC LIMIT 4",
      )
      .all(conversationId, cycleId ?? null)) {
      if (r.intent !== 'choose_course' && r.intent !== 'choose_area') break;
      // mostrar los cursos del área que eligió fue avanzar: ahí empieza la cuenta y no cuenta
      if (String(r.sources || '').includes('"type":"area_pick"')) break;
      n++;
    }
    return n;
  };
  // Otros cursos activos de la MISMA marca con una edición disponible (sólo títulos).
  const otherCourses = c =>
    db
      .prepare('SELECT id,title FROM courses WHERE brand_id=? AND active=1 AND id!=? ORDER BY title LIMIT 20')
      .all(c.brand_id, c.course_id)
      .filter(k => {
        try {
          return !catalogue.info(k.id).reason;
        } catch {
          return false;
        }
      })
      .slice(0, 6)
      .map(k => k.title);
  // ---- Venta y posventa (docs/PLAN_RESPUESTAS_DE_VENTA.md). Sólo leen.
  // El pedido más reciente del CURSO de la conversación (cualquier estado) y su inscripción viva: tras cambiar de curso, lo
  // del curso anterior no cuenta (revisión, A1).
  const lastOrder = c =>
    db
      .prepare(
        "SELECT * FROM orders WHERE conversation_id=? AND course_id=? AND COALESCE(kind,'course')='course' ORDER BY created_at DESC,rowid DESC LIMIT 1",
      )
      .get(c.id, c.course_id);
  const enrolledHere = c =>
    Boolean(
      db
        .prepare(
          "SELECT 1 FROM enrollments n JOIN orders o ON o.id=n.order_id WHERE o.conversation_id=? AND n.course_id=? AND n.status='enrolled' LIMIT 1",
        )
        .get(c.id, c.course_id),
    );
  const sessionsOf = editionId =>
    db.prepare("SELECT count(*) n FROM edition_sessions WHERE edition_id=? AND status!='cancelled'").get(editionId).n;
  // Quien emite el certificado de la marca, sólo si la marca configuró sus certificados (Certificados → ajustes). Sin eso no
  // se afirma emisor ni formato (revisión, M6).
  const issuerOf = brandId =>
    String(
      db.prepare('SELECT issuer_name FROM certificate_settings WHERE brand_id=?').get(brandId)?.issuer_name || '',
    ).trim();
  // Accesos del curso (server/modules/course-access): el módulo se registra al crearse. Sin él, nadie reenvía accesos.
  let accessApi = null;
  const useAccess = api => {
    accessApi = api;
  };

  // Ningún fallo del asistente deja a la persona sin respuesta ni sin pase (docs/PLAN_RESPUESTAS_DE_VENTA.md): si armar la
  // respuesta falla (un dato del catálogo que ya no existe, una consulta que lanza), se contesta que una persona la atiende y
  // se pasa la conversación. El error queda en la bitácora del servidor.
  function plan(c, trigger, opts = {}) {
    try {
      return planOrThrow(c, trigger, opts);
    } catch (error) {
      console.error('Reply plan failed', error?.name, String(error?.message || '').slice(0, 160));
      return {
        mode: settings(c.brand_id).mode,
        intent: 'unknown',
        confidence: 0,
        reply: copy.oneMoment,
        sources: [],
        stage: null,
        handoff: false,
        task: { kind: 'stuck' },
        prepared: null,
        reason: 'No se pudo armar la respuesta automática: se pide un momento y se avisa por dentro al equipo.',
        needsProvider: false,
        knowledge: [],
        buttons: null,
        order: false,
        course: { courseId: c.course_id, editionId: c.edition_id },
      };
    }
  }
  function needsStudentRequote(c, trigger, routed) {
    if (c.id === 'simulacion') return false;
    if (routed?.confirmStudent && !routed.blocked) return true;
    if (routed?.course && !routed.pending)
      return requestedStudentRate(db, c, trigger.seq) || discountAudience(trigger.text, () => false) === 'estudiante';
    return awaitingChangedCourseRate(db, c);
  }

  // Plan síncrono: decide intención, texto, fuentes y si hace falta el proveedor. No escribe nada.
  // `opts.noFlow`: hay un recorrido en curso (docs/PLAN_RECORRIDOS.md); el flujo de bienvenida no decora esta respuesta.
  // `opts.forcedIntent`: la persona pulsó una opción del recorrido que contesta el asistente (precio, temario…).
  function planOrThrow(c, trigger, opts = {}) {
    // El curso de ESTE mensaje: si lo elige o lo cambia, todo lo demás (catálogo, conocimiento, ficha) se planea ya con el curso nuevo; commit() lo guarda.
    const routed = route(c, trigger);
    if (routed?.course)
      c = { ...c, course_id: routed.course.id, edition_id: routed.course.editionId, course_pending: 0 };
    const s = settings(c.brand_id),
      user = db.prepare('SELECT name FROM users WHERE id=?').get(c.customer_id),
      first = (user?.name || '').split(' ')[0];
    // Flujo de bienvenida de la marca (server/flows.mjs): si la persona pulsó un botón del paso en el que va, ese botón manda. Un botón de acción
    // (precio, temario, fechas, inscribirse, asesor) equivale a pedirlo con esas palabras: se responde por el camino de siempre.
    const flow = (!opts?.noFlow && flows?.active(c.brand_id)) || null,
      pressed = flow ? flows.pressed(flow, c.id, trigger.text) : null,
      forced =
        (INTENTS.includes(opts?.forcedIntent) && opts.forcedIntent) ||
        (pressed?.kind === 'action' ? pressed.target : null);
    // Posventa sólo para quien ya compró: inscripción activa o pedido pagado o en revisión en esta conversación. Sin eso,
    // «¿me pasas el link para pagar?» o «¿me mandan información?» se leen como siempre (pago, ficha, temario…).
    const bought = c.id !== 'simulacion' && (enrolledHere(c) || ['paid', 'review'].includes(lastOrder(c)?.status));
    // Con un pedido pendiente, «¿cómo entro a la clase?» recibe que los accesos llegan al confirmarse el pago (sin pase).
    const pendingOrder = c.id !== 'simulacion' && lastOrder(c)?.status === 'pending';
    const ctx = {
        ...catalogue.info(c.course_id, c.edition_id),
        style: { emojis: Boolean(s.emojis), tone: s.tone === 'sereno' ? 'sereno' : 'vendedor' },
        real: isRealBrand(db, c.brand_id),
      },
      course = ctx.course,
      cls = forced
        ? { intent: forced, confidence: 1 }
        : // «me inscribí pero no me llegó nada» sin compra en este chat: igual es posventa (lo revisa una persona)
          classify(trigger.text, {
            skip: bought || pendingOrder || sales.NOTHING_ARRIVED.test(clean(trigger.text)) ? [] : ['access'],
          }),
      situational =
        !forced &&
        CATALOGUE_INTENTS.includes(cls.intent) &&
        SITUATION.test(normalize(trigger.text)) &&
        !/\b(siguiente|proxima|otra fecha|vuelv\w* a abrir|hasta (que|cuando)|alcanzo a)\b/.test(clean(trigger.text)); // «no alcanzo esta vez, avísame de la siguiente» sí es de fechas
    let intent = situational ? 'unknown' : cls.intent,
      confidence = situational ? 0.3 : cls.confidence;
    // «Hola, quiero el curso de aves» como primer mensaje a un número que atiende toda la marca ELIGE el curso; no es todavía una inscripción:
    // recibe la ficha. Con «inscribirme», «registrarme» o «apuntarme» sí sigue el camino de la inscripción.
    if (
      routed?.course &&
      routed.pending &&
      intent === 'enroll' &&
      !forced &&
      !/inscrib|registr|apunt|anot/.test(clean(trigger.text))
    ) {
      intent = 'greeting';
      confidence = 0.6;
    }
    // Tocó «Ver curso» (o el renglón de un curso): eligió ese curso y recibe su ficha, aunque «Ver curso» se parezca a
    // «ver cursos».
    if (routed?.tapped && !forced) {
      intent = 'greeting';
      confidence = 0.6;
    }
    // «Me da miedo inscribirme, no sé si confiar» o «¿cómo sé que no es fraude?»: duda ANTES de comprar. No es inscribirse (se
    // le armaba un pedido) ni una queja (se le pedía perdón): se le contesta con la respuesta aprobada de confianza, en el
    // camino de abajo (prueba de GlobalVet del 11 dic 2026). Quien ya pagó o pide su dinero sigue su camino de siempre.
    const trustText = clean(trigger.text);
    const trustDoubt =
      !forced &&
      !pressed &&
      ['enroll', 'refund', 'unknown', 'payment', 'objection', 'price'].includes(intent) &&
      /\b(miedo|desconfi\w*|confiar|confiable|confianza|estafa|fraude|es seguro|son seguros|es real|es de verdad)\b/.test(
        trustText,
      ) &&
      !/\b(me (estafaron|robaron|enganaron)|reembolso|devolucion|devuelvan|devuelveme|mi dinero|no me (llego|llegaron|dieron))\b/.test(
        trustText,
      ) &&
      !sales.claimsPaid(trustText);
    if (trustDoubt) {
      intent = 'objection';
      confidence = 0.8;
    }
    // Tres preguntas que salían flojas en la prueba de GlobalVet del 11 dic 2026 (quinta ronda):
    //  · «ya me inscribí, ¿cuándo empieza?»: la fecha, sin formas de pago ni otra invitación a inscribirse;
    //  · «si falto a una clase, ¿pierdo el certificado?»: lo aprobado sobre certificado y grabación, sin el «Sí.» suelto;
    //  · «¿cuántos alumnos son por grupo?»: el tamaño del grupo del catálogo, si lo tiene.
    const askText = clean(trigger.text);
    const enrolledAsk =
      !forced &&
      !pressed &&
      /\bya (me )?(inscribi|registre|apunte|anote)\b/.test(askText) &&
      /\b(cuando (empieza|inicia|comienza|es|son|arranca)|que dia|fecha|fechas|horario|a que hora)\b/.test(askText);
    const certAbsence =
      !forced &&
      !pressed &&
      /\b(certificad\w*|constancia)\b/.test(askText) &&
      /\b(falto|faltar|falte|faltara|faltan?|no (puedo|pude|alcanzo a|logro) (asistir|entrar|conectarme|llegar)|no asisto|me pierdo|pierdo una clase|perder una clase)\b/.test(
        askText,
      );
    // «Regreso de vacaciones el 20», «estoy de viaje esa semana»: se va a perder clases; lo contesta la grabación, sin un «Sí.» suelto.
    const awayFromClass =
      !forced &&
      !pressed &&
      /\b((regreso|vuelvo|llego) de (mis )?(vacaciones|viaje)|(estoy|estare|ando|andare|voy a estar) de (vacaciones|viaje)|(salgo|me voy) de (vacaciones|viaje)|no (voy a|podre|podria) estar|no estare)\b/.test(
        askText,
      );
    // «¿Me pasas el link para entrar a la clase?» sin haber comprado: la respuesta aprobada de cuándo llega el enlace (con
    // compra, la atienden los accesos). «link» no contaba como «enlace» y la IA redactaba con otra respuesta.
    const classLinkAsk =
      !forced &&
      !pressed &&
      !bought &&
      /\b(link|liga|enlace|url)\b.{0,30}\b(clase|clases|sesion|sesiones|meet|zoom|entrar|conectarme|grupo)\b/.test(
        askText,
      );
    // «¿Me lo recomiendas si apenas voy en tercer semestre?»: «lo» es el curso de la plática; contesta su ficha (antes
    // preguntaba «¿qué tema te interesa?» como si no hubiera curso).
    const thisCourseAsk =
      !forced &&
      !pressed &&
      /\b(me lo|lo) (recomiendas|recomiendan|recomendarias|recomendaria|aconsejas|aconsejarias)\b/.test(askText);
    // «¿Necesito cámara o micrófono?»: la respuesta aprobada de qué se necesita para tomar el curso, tal cual (la IA la
    // redactaba con «¿Hay requisitos, tareas o examen?», que no habla de internet ni del dispositivo).
    const equipmentAsk =
      !forced &&
      !pressed &&
      /\b(camara|microfono|audifonos|bocinas|computadora|laptop|compu)\b/.test(askText) &&
      // «¿necesito computadora o puedo desde el celular?» lo contesta la respuesta aprobada del celular.
      !/\b(celular|telefono|cel|movil|tablet|tableta|ipad)\b/.test(askText) &&
      /\b(necesito|ocupo|se necesita|se ocupa|hay que|debo|tengo que|es necesari\w*|obligatori\w*)\b/.test(askText);
    const groupSizeAsk =
      !forced &&
      !pressed &&
      ctx.edition?.capacity > 0 &&
      /\b(cuantos|cuantas) (alumnos|alumnas|personas|participantes|estudiantes|inscritos|companeros)\b|\btamano del grupo\b|\bgrupo (es )?de cuantos\b/.test(
        askText,
      );
    // «Si empezó el lunes y me inscribo el martes, ¿aún puedo?», «¿todavía me puedo inscribir si ya empezó?»: pregunta si
    // puede entrar con el curso empezado; contesta la respuesta aprobada de eso (antes armaba un pedido como si dijera
    // «quiero inscribirme», prueba de Bioterra del 15 dic 2026).
    const lateJoinAsk =
      !forced &&
      !pressed &&
      !bought &&
      /\b(ya (empezo|empezaron|empezado|inicio|iniciaron|iniciado|comenzo|comenzaron|comenzado|arranco|arrancaron)|si (ya )?(empezo|inicio|comenzo|arranco)|(empezo|inicio|comenzo|arranco|empieza|inicia|comienza) el (lunes|martes|miercoles|jueves|viernes|sabado|domingo))\b/.test(
        askText,
      ) &&
      /\b(aun|todavia|alcanzo|puedo|me puedo|me dejan|me aceptan|unirme|inscrib\w*|meterme|entrar)\b/.test(askText);
    // «¿Qué diferencia hay con el de oceanografía?», «compáralo con el de LGEEPA»: quiere comparar este curso con otro de la
    // marca; se le ponen los dos lado a lado con el catálogo (antes cambiaba de curso o no entendía, prueba de Bioterra).
    const compareAsk =
      !forced &&
      !pressed &&
      /\b(diferencia|diferencias|diferente|diferentes|distinto|distintos|compar\w*|se distingue|cual es mejor|cual conviene mas)\b/.test(
        askText,
      );
    // «ya me inscribí» suelto: cuenta lo que hizo (antes le llegaba el descuento de grupo por parecerse a «inscribimos»)
    const enrolledClaim =
      !forced && !pressed && !enrolledAsk && /^(si )?ya (me )?(inscribi|registre|apunte|anote)$/.test(askText);
    if (enrolledAsk) {
      intent = 'schedule';
      confidence = 0.85;
    }
    const count = db
      .prepare("SELECT count(*) n FROM messages WHERE conversation_id=? AND sender_kind='customer'")
      .get(c.id).n;
    const fresh = count === 1 || Boolean(routed?.course || routed?.same); // primer mensaje, o acaba de elegir curso (aunque sea el mismo): lo que no sea una pregunta concreta recibe la ficha de ese curso
    // Respuestas cortas que sólo se entienden por lo que el asistente acaba de decir («sí», «va», «no»):
    //  · tras proponer una persona («¿Quieres que te pase con…?»): «sí» pasa a un asesor y «no» muestra las opciones;
    //  · tras invitar a inscribirse: «sí» sigue el camino de la inscripción, el mismo de «Quiero inscribirme» (nunca se confirma sola);
    //  · tras ofrecer datos («¿Te cuento el precio o las fechas?»): «sí» los contesta.
    let offered = null,
      followed = '';
    const prev = !forced && !pressed && FOLLOW_UP.includes(intent) ? lastBot(c.id) : null;
    if (prev) {
      const said = clean(trigger.text),
        yes = YES.test(said),
        whole = normalize(prev.text),
        lastQ = normalize((prev.text.match(/¿[^?¿]*\?/g) || []).pop() || '').trim();
      if (prev.offer && yes) {
        intent = 'human';
        confidence = 0.9;
        followed = 'Aceptó la propuesta de hablar con una persona.';
      } else if (prev.offer && intent === 'decline') {
        intent = 'menu';
        confidence = 0.8;
        followed = 'No quiso pasar con una persona: se le muestran las opciones.';
      }
      // Sólo cuenta una pregunta DIRECTA de inscripción («¿Quieres apartar tu lugar?»). Una pregunta con varias opciones («¿Quieres conocer el temario,
      // el precio o cómo inscribirte?», la bienvenida) no se contesta con un pedido: un «ok» ahí sólo recibe las opciones.
      // Y exige un «sí» claro («sí», «sí quiero», «me interesa»): «ok», «va» o «vale» sólo acusan recibo y no arman un pedido.
      else if (
        STRONG_YES.test(said) &&
        ((/apartar tu lugar|inscrib/.test(lastQ) && !/\bo\b/.test(lastQ)) ||
          (!lastQ && /quiero inscribirme|apartar tu lugar/.test(whole)))
      ) {
        intent = 'enroll';
        confidence = 0.8;
        followed = 'Respondió que sí a la invitación a inscribirse del mensaje anterior.';
      } else if (yes && !/inscrib/.test(lastQ)) {
        const info = [
          ['price', /\b(precio|costo)\b/],
          ['schedule', /\b(fechas?|horarios?)\b/],
          ['syllabus', /\btemario\b/],
        ]
          .filter(([, re]) => re.test(lastQ))
          .map(([k]) => k);
        if (info.length) {
          intent = info[0];
          confidence = 0.75;
          offered = info.length > 1 ? info : null;
          followed = 'Respondió que sí a lo que ofrecía el mensaje anterior (' + info.join(', ') + ').';
        }
      }
    }
    const said = clean(trigger.text);
    const followup =
      !forced && !pressed && !routed?.course && !['human', 'refund', 'opt_out'].includes(intent)
        ? conversationFollowup(db, c, trigger, said)
        : null;
    if (followup) {
      intent =
        {
          repeat_price: 'price',
          payment: 'payment',
          access: 'access',
          recording_term: 'recording',
          recording_link: 'recording',
        }[followup] || 'help';
      confidence = 0.9;
    }
    let discountGroup =
      !forced &&
      !pressed &&
      [
        'price',
        'objection',
        'enroll',
        'unknown',
        'schedule',
        'syllabus',
        'requirements',
        'certificate',
        'duration',
        'recording',
        'modality',
      ].includes(intent)
        ? discountAudience(said, () => {
            if (routed?.course || !trigger.seq) return false;
            const previous = db
              .prepare(
                'SELECT m.sender_kind,r.intent,r.sources FROM messages m LEFT JOIN reply_log r ON r.reply_message_id=m.id AND r.conversation_id=m.conversation_id WHERE m.conversation_id=? AND m.seq<? ORDER BY m.seq DESC LIMIT 1',
              )
              .get(c.id, trigger.seq);
            return (
              previous?.sender_kind === 'automation' &&
              previous.intent === 'price' &&
              JSON.parse(previous.sources).some(s => s.type === 'catalogue' && s.courseId === c.course_id)
            );
          })
        : null;
    // «¿Y cuánto me quedaría?» justo después de la respuesta de la tarifa por perfil (estudiante o exalumno): sigue hablando
    // de esa tarifa aunque no repita «estudiante» (antes contestaba lo de las horas de la constancia, prueba de Bioterra
    // del 15 dic 2026). Se mira sólo el último mensaje del asistente.
    const rateFollowup =
      !discountGroup &&
      !forced &&
      !pressed &&
      !routed?.course &&
      Boolean(trigger.seq) &&
      /^(?:(?:y|entonces|ok|va|ah|oye|perfecto|bueno) )*(?:en )?cuanto (?:me |nos )?(?:quedaria|queda|saldria|sale|seria|costaria|cuesta|pagaria|pago|tendria que pagar)(?: (?:entonces|ya|con (?:el |ese |mi )?descuento|ya con (?:el |mi )?descuento))*$/.test(
        said,
      ) &&
      (() => {
        const previous = db
          .prepare(
            'SELECT m.sender_kind,r.sources FROM messages m LEFT JOIN reply_log r ON r.reply_message_id=m.id AND r.conversation_id=m.conversation_id WHERE m.conversation_id=? AND m.seq<? ORDER BY m.seq DESC LIMIT 1',
          )
          .get(c.id, trigger.seq);
        if (previous?.sender_kind !== 'automation') return null;
        const sources = JSON.parse(previous.sources || '[]');
        if (sources.some(x => x.type === 'student_rate_request')) return 'estudiante';
        const ids = new Set(sources.filter(x => x.type === 'knowledge').map(x => x.id));
        for (const e of approved(c.brand_id, c.course_id).filter(e => ids.has(e.id)))
          for (const g of ['estudiante', 'exalumno'])
            if (matchesDiscountPolicy({ ...e, variants: e.variants || [] }, g)) return g;
        return null;
      })();
    if (rateFollowup) discountGroup = rateFollowup;
    if (discountGroup && (intent === 'unknown' || intent === 'objection')) {
      intent = 'price';
      confidence = 0.85;
    }
    // «Sí, me interesa» a media conversación (el botón de una plantilla de seguimiento, o después de contestar una duda) pide
    // seguir con la inscripción del curso de esta conversación; reenviar la ficha no ayuda. Justo después de la ficha (la
    // bienvenida o un paso del flujo, que ya ofrecen opciones) se sigue contestando como siempre.
    if (
      !forced &&
      !pressed &&
      !fresh &&
      !followed &&
      intent === 'greeting' &&
      sales.INTERESTED.test(said) &&
      !(prev && ['greeting', 'flow'].includes(prev.intent))
    ) {
      intent = 'enroll';
      confidence = 0.8;
      followed = '«Sí, me interesa» fuera de la pregunta de la ficha: sigue el camino de la inscripción.';
    }
    // Un correo, un teléfono o un nombre sueltos cuando ya hay un pedido en esta conversación son los datos para la constancia.
    if (
      !forced &&
      !pressed &&
      ['unknown', 'greeting', 'thanks', 'help'].includes(intent) &&
      sales.weakCertData(said, trigger.text) &&
      c.id !== 'simulacion' &&
      db
        .prepare(
          "SELECT 1 FROM orders WHERE conversation_id=? AND status IN ('pending','review','paid') AND COALESCE(kind,'course')='course' LIMIT 1",
        )
        .get(c.id)
    ) {
      intent = 'cert_data';
      confidence = 0.75;
    }
    // Contesta la pregunta «¿Qué tema te interesa?» del mensaje anterior («vacas», «trabajo con bovinos», «reptiles»): antes esa
    // respuesta caía en «sin intención» y recibía «no la tengo a la mano». Ahora recomienda con lo que dijo (visto en WhatsApp real).
    // Sólo un mensaje sin otra intención: «no entendí», «buenas tardes» o «sí» siguen su camino de siempre.
    let topicAnswer = false;
    if (
      !forced &&
      !pressed &&
      intent === 'unknown' &&
      sales.topicWords(trigger.text).length &&
      askedTopic(prev || lastBot(c.id))
    ) {
      intent = 'courses';
      confidence = 0.8;
      topicAnswer = true;
      followed = 'Contesta a «¿Qué tema te interesa?» del mensaje anterior.';
    }
    const payKind = intent === 'payment' ? (followup === 'payment' ? 'link' : sales.paymentKind(said)) : null;
    // ¿El cliente pregunta algo concreto? (un tema del conocimiento, o una pregunta sin intención reconocida)
    const asks = TOPIC_INTENTS.includes(intent) || (intent === 'unknown' && looksLikeQuestion(trigger.text));
    const out = {
      mode: s.mode,
      intent,
      confidence,
      reply: '',
      sources: [],
      stage: null,
      handoff: false,
      prepared: null,
      reason: '',
      needsProvider: false,
      knowledge: [],
      buttons: null,
      order: false,
    };
    // Aviso de venta caliente (docs/PLAN_AVISO_VENTA_CALIENTE.md): si hay alguien del equipo a quien avisar ahora mismo.
    const hotWill = () =>
      c.id !== 'simulacion' && !['suggest', 'off'].includes(s.mode) && (operations.hotRecipients?.(c)?.length || 0) > 0;
    const flowValues = () => ({
      name: copy.firstName(user?.name),
      course: course.title,
      edition: ctx.edition.name,
      brand: ctx.brand.name,
    });
    const menu = (step, o = out) => {
      o.buttons = step.buttons.length ? step.buttons.map(b => b.label) : null;
      o.keepButtons = true;
      o.flow = { step: step.id };
    }; // los botones del paso viajan con la respuesta
    // Texto con opciones para tocar. Con un flujo de bienvenida encendido se ofrecen los botones de su primer paso (los que el flujo entiende).
    const options = (reply, buttons = OPTIONS) => {
      out.reply = reply;
      out.buttons = buttons;
      out.keepButtons = true;
      if (flow) {
        const st = flow.steps[0];
        if (st.buttons.length) {
          menu(st);
          out.sources.push({ type: 'flow', step: st.id });
        }
      }
    };
    // Botones para seguir tras una respuesta informativa (docs/PLAN_MENSAJES_AMABLES.md): la persona toca en vez de escribir.
    // Máximo tres; el canal los limita a tres y, fuera de la ventana de 24 h, el conector cae a texto. A quien ya compró no se
    // le ofrece inscribirse, sino hablar con una persona.
    const withSteps = (...opts) => {
      out.buttons = [...opts, bought ? 'Mis accesos' : 'Quiero inscribirme'];
      out.keepButtons = true;
    };
    // Flyer del curso al informar (docs/PLAN_MENSAJES_AMABLES.md, «Flyer del curso»): la primera respuesta concreta sobre
    // ESTE curso en la conversación acompaña el texto con su flyer aprobado, como haría una persona. Una sola vez por curso
    // y por atención (ciclo): si ya salió el de este curso en esta atención no se repite, pero quien pregunta por OTRO
    // curso o vuelve otro día sí ve el flyer (10 dic 2026). Apagable por marca; cae a texto si el curso no tiene flyer vigente.
    let flyerShown = null;
    const withFlyer = () => {
      if (!s.flyer) return false;
      if (flyerShown === null)
        // `flyer_course_id` sólo se llena cuando de verdad salió un flyer (el snapshot se guarda como la cadena «null»
        // en los mensajes sin flyer, así que no sirve de señal).
        flyerShown =
          c.id !== 'simulacion' &&
          Boolean(
            db
              .prepare(
                'SELECT 1 FROM messages WHERE conversation_id=? AND flyer_course_id=? AND created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0) LIMIT 1',
              )
              .get(c.id, c.course_id, c.cycle_id ?? null),
          );
      return !flyerShown;
    };
    const catalogueSource = {
      type: 'catalogue',
      courseId: course.id,
      editionId: ctx.edition.id,
      promotionId: ctx.promotion?.id || null,
      priceCents: ctx.priceCents,
      currency: ctx.currency,
    };
    const entries = approved(c.brand_id, c.course_id);
    const kb = entries.filter(e => !incompleteAnswer(e.answer));
    const discount = discountGroup && decideDiscount(entries, discountGroup, c.course_id);
    const policy = discount?.entry;
    const askDiscount = 'Déjame confirmar si aplica una tarifa especial en este curso y te escribo por aquí.';
    // «¿Tienen descuento por grupo?», «somos 3, ¿nos hacen descuento?»: la respuesta aprobada de descuento para varias
    // personas, si la marca la tiene; si no, lo confirma una persona como siempre.
    // Quien llega aquí ya habla de varias personas: si la marca tiene UNA sola respuesta de descuento por grupo, es ésa
    // aunque la pregunta no comparta palabras con ella («¿y si somos 3 amigas?»).
    const groupDiscount = () => {
      const pool = kb.filter(
        k => sales.ANSWERS.group.test(normalize(k.answer)) && /\bdescuentos?\b/.test(normalize(k.answer)),
      );
      return bestMatch(trigger.text, pool, 0.3)?.entry || (pool.length === 1 ? pool[0] : null);
    };
    // Dos personas (no tres o más): «¿cuánto me sale para 2 personas?», «mi esposo también quiere, ¿cuánto sería por los
    // dos?». Se contesta el precio por persona y la suma; el descuento por grupo aprobado (desde 3) se dice tal cual.
    const pairAsk =
      !forced &&
      !pressed &&
      sales.GROUP.test(said) &&
      !/\b(tres|3|cuatro|4|cinco|5|seis|6|siete|7|ocho|8|varias|varios|otras|otros|todos|todas|grupo|grupos)\b/.test(
        said,
      ) &&
      /\b(cuanto|cuanta|precio|costo|cuesta|costaria|sale|saldria|seria|serian|cobran|pagamos|pagariamos)\b/.test(
        said,
      ) &&
      Number.isFinite(ctx.priceCents);
    const fromPair = () => {
      const gd = groupDiscount();
      const sentence = gd
        ? String(gd.answer)
            .split(/(?<=[.!?])\s+/)
            .find(x => /\b(3|tres) o mas\b/.test(normalize(x)))
        : null;
      out.reply = copy.pairPrice(ctx, sentence ? softenYesNo(sentence) : '');
      // «mi esposo también quiere»: alguien más quiere inscribirse; al equipo le llega el aviso por dentro para armar los
      // dos lugares (la persona no pasa a la cola: el asistente sigue atendiendo).
      if (/\b(quiere|quisiera|desea|se quiere|tambien)\b/.test(said)) out.task = { kind: 'group' };
      out.stage = 'interesado';
      out.sources.push(catalogueSource);
      if (sentence) out.sources.push({ type: 'knowledge', id: gd.id, revision: gd.revision, question: gd.question });
      out.reason =
        'Pregunta el precio para 2 personas: el precio del catálogo por persona y la suma' +
        (sentence ? ', con el descuento por grupo aprobado «' + gd.question + '»' : '') +
        '.';
    };
    // «Soy auxiliar en una estética, ¿me sirve?»: la ficha aprobada de ESTE curso («¿Para quién es…?») cuando nombra lo que
    // la persona dijo de sí misma (una palabra de cinco letras o más, sin contar las de la pregunta).
    const PROFILE_SKIP = new Set([
      'sirve',
      'servir',
      'curso',
      'tomar',
      'tomarlo',
      'puedo',
      'quiero',
      'trabajo',
      'interesa',
      'tambien',
      'solamente',
      'unicamente',
    ]);
    // «¿Sirve para dueños de mascotas o sólo veterinarios?», «¿es para estudiantes?»: pregunta para quién es el curso.
    const AUDIENCE_ASK =
      /\b(sirve|es|son|esta|aplica|funciona|recomendado|pensado) (solo |solamente |unicamente |nada mas |tambien )?para (duen\w*|propietari\w*|tutores?|medicos?|veterinari\w*|mvz|estudiantes?|tecnicos?|auxiliares|principiantes|personas|gente|cualquiera|aficionad\w*|criadores?|productores?|rancheros?)\b|\bpara quien(es)? (es|son|esta)\b|\bdirigido (a|para)\b/;
    const suitsProfile = () => {
      if (
        !AUDIENCE_ASK.test(said) &&
        (!/\b(me sirve|me serviria|me conviene|es para mi|lo puedo tomar|puedo tomarlo|me aplica|aplica para mi|sirve para mi)\b/.test(
          said,
        ) ||
          !/\b(soy|trabajo|estudio|me dedico|tengo)\b/.test(said))
      )
        return null;
      const own = kb.find(k => k.course_id === c.course_id && /\bpara quien\b/.test(normalize(k.question)));
      if (!own) return null;
      const words = new Set(normalize(own.answer).split(/\s+/).map(stem));
      const hit = tokens(trigger.text)
        .map(stem)
        .filter(w => w.length >= 5 && !PROFILE_SKIP.has(w))
        .some(w => [...words].some(x => x.length >= 5 && (x.startsWith(w) || w.startsWith(x))));
      return hit ? own : null;
    };
    // la respuesta aprobada de confianza («¿Cómo sé que el curso es confiable?», «Me da miedo… no sé si confiar»); primero la
    // que no ofrece un asesor
    let trustHit = null;
    // la respuesta aprobada que habla del certificado cuando no se ve la clase en vivo (la ve en grabación)
    let certAbsenceHit = null;
    let awayHit = null;
    let classLinkHit = null;
    let thisCourseHit = null;
    let lateJoinHit = null;
    let compareHit = null;
    let equipmentHit = null;
    let laterMethod = null;
    let laterMethodHit = null;
    const certAbsenceAnswer = () =>
      kb.find(
        k =>
          /\b(certificad\w*|constancia)\b/.test(normalize(k.question)) &&
          /\b(grabacion|grabad\w*|en vivo)\b/.test(normalize(k.question)),
      ) || null;
    // «¿En vivo o grabado?»: la respuesta aprobada de modalidad (la general, sin curso) y la de grabación; las dos o nada
    let liveOrRecorded = null;
    let deviceHit = null;
    const liveAndRecording = () => {
      const general = k => !k.course_id || k.course_id === c.course_id;
      const pick = (topic, word, ask) => {
        const pool = kb.filter(k => k.topic === topic && general(k) && word.test(normalize(k.answer)));
        return pool.find(k => ask.test(normalize(k.question))) || pool[0] || null;
      };
      const live = pick('modality', /\ben vivo\b/, /\b(en linea|presencial|en vivo)\b/);
      const rec = pick('recording', /\bgraba/, /\b(grabad|grabacion|no puedo asistir)\w*/);
      return live && rec ? [live, rec] : null;
    };
    const trustAnswer = () => {
      const pool = kb.filter(k => /\b(confiable|confiar|confianza|seguro)\b/.test(normalize(k.question)));
      return pool.find(k => !/\b(asesor|te paso con)\b/.test(normalize(k.answer))) || pool[0] || null;
    };
    let answeredGroup = false;
    let groupHit = null;
    let certIncluded = null;
    let suitsEntry = null;
    const fromGroupDiscount = entry => {
      answeredGroup = true;
      out.reply = entry.answer;
      out.sources.push({ type: 'knowledge', id: entry.id, revision: entry.revision, question: entry.question });
      out.reason = 'Descuento para varias personas: conocimiento aprobado «' + entry.question + '».';
    };
    const policySource = policy && {
      type: 'knowledge',
      id: policy.id,
      revision: policy.revision,
      question: policy.question,
      ...(discountGroup === 'estudiante' && requestsStudentDocument(policy.answer)
        ? { studentDocumentCourse: course.id }
        : {}),
    };
    const sessions = sessionsOf(ctx.edition.id),
      durationKnown = ctx.edition.starts_at !== null && (Boolean(ctx.edition.ends_at) || sessions > 0);
    const classDuration = durationPerClass(said, ctx.sessions, kb, c.course_id);
    const classSource = classDuration?.entry
      ? {
          type: 'knowledge',
          id: classDuration.entry.id,
          revision: classDuration.entry.revision,
          question: classDuration.entry.question,
        }
      : catalogueSource;
    // Bienvenida con la ficha vigente del curso (o la de anuncio): saludo, primer mensaje sin pregunta y respaldo del primer mensaje.
    const welcome = () => {
      out.prepared = catalogue.prepare(c, { kind: 'flyer' });
      const ad =
        c.referral && count === 1
          ? content?.render('ad_welcome', c.brand_id, { courseId: course.id, editionId: c.edition_id, name: first })
          : null;
      // a media plática («¿me mandas el flyer?») la ficha va sin el saludo de la marca: «Hola, Ana. Te comparto…» se leía
      // como si empezara de nuevo (ronda 11 del 11 dic 2026); si vuelve a saludar, se le saluda.
      const midway = count > 1 && !/\b(hola|holi|buen[oa]s|buen dia|que tal|saludos)\b/.test(said);
      out.reply = ad ? ad.text : midway ? copy.card(ctx) : copy.welcome(ctx, user?.name);
      out.sources.push(
        catalogueSource,
        ad ? { type: 'template', kind: 'ad_welcome', id: ad.templateId } : { type: 'template', kind: 'welcome' },
      );
      out.buttons = ['Precio', 'Temario', 'Fechas'];
      if (flow) {
        const st = flow.steps[0];
        if (!ad) out.reply = flows.render(st.text, flowValues());
        if (!flow.withFlyer) out.prepared = null; // dentro de un recorrido manda la opción del recorrido
        menu(st);
        out.sources.push({ type: 'flow', step: st.id });
      } else if (!withFlyer()) out.prepared = null; // fuera de un recorrido: respeta el interruptor y una sola vez por conversación
      out.reason =
        count === 1
          ? 'Primer mensaje: bienvenida con la ficha vigente del curso.'
          : 'Saludo o petición de información: ficha vigente del curso.';
    };
    // Con un tema reconocido (pago, certificado, grabación…) no se usa una respuesta aprobada de OTRO tema reconocido aunque se parezca en palabras:
    // «¿cuánto tiempo tengo para pagar?» no se contesta con «¿cuánto dura el curso?».
    // (las preguntas por el aparato —«¿lo puedo ver desde el celular?»— tienen su propio camino, deviceHit; abrir aquí el tema
    // de modalidad a las de requisitos hizo que «¿qué necesito para tomar el curso?» tomara la del celular)
    const pool = TOPIC_INTENTS.includes(intent)
      ? kb.filter(k => k.topic === intent || !TOPIC_INTENTS.includes(k.topic))
      : kb;
    // La IA puede redactar con una respuesta que apenas se parece (ver fromKnowledge y el camino sin intención).
    const aiUsable = Boolean(s.provider_enabled) && ['autonomous', 'suggest'].includes(out.mode);
    let weak = null;
    const fromKnowledge = (threshold = 0.5, skip = null, { deferWeak = false } = {}) => {
      const keep = e => !skip || !skip(e);
      const hit =
        bestMatch(trigger.text, skip ? pool.filter(keep) : pool, threshold) ||
        (TOPIC_INTENTS.includes(intent)
          ? sales.pickByTopic(
              trigger.text,
              kb.filter(k => k.topic === intent && keep(k)),
            )
          : null);
      if (!hit?.entry) return false;
      // Una respuesta que apenas se parece (o la única del tema) no sale tal cual si la IA puede redactar con ella: la prueba de
      // GlobalVet (9 dic 2026) mandó «Sí. Si no puedes conectarte en vivo…» a «¿la constancia es física o digital?».
      // Con la ÚNICA respuesta de su tema y la intención de ese mismo tema («¿dónde me conecto?» → la de modalidad), manda el
      // tema y sale tal cual (sin gastar IA); entre varias del tema, elegir una que apenas se parece sí es dudoso.
      const sole =
        TOPIC_INTENTS.includes(intent) &&
        hit.entry.topic === intent &&
        kb.filter(k => k.topic === intent && keep(k)).length === 1;
      const isWeak = hit.score < FIT && !sole;
      // «¿Dónde veo las grabaciones?» no se contesta con «Sí.»: a una pregunta abierta (dónde, cómo, cuándo…) el «Sí.» o
      // «No.» con que empieza una respuesta aprobada contesta otra pregunta (ronda 11 del 11 dic 2026).
      const openAsk = /^(y )?(donde|como|cuando|cual|cuales|quien|quienes|a que|en que|de que|para que|por que)\b/.test(
        said,
      );
      if (isWeak && deferWeak && aiUsable) {
        weak = hit;
        return false;
      }
      const answer = intent === 'human' ? hit.entry.answer : copy.withoutAdvisorOffer(hit.entry.answer);
      out.reply = isWeak || openAsk ? softenYesNo(answer) : answer;
      out.sources.push({
        type: 'knowledge',
        id: hit.entry.id,
        revision: hit.entry.revision,
        question: hit.entry.question,
      });
      out.reason =
        'Conocimiento aprobado «' +
        hit.entry.question +
        '»' +
        (hit.score < 1 ? ' (parecido ' + Math.round(hit.score * 100) + '%)' : '') +
        '.';
      // Una respuesta aprobada del tema pagos lleva la imagen «Datos de pago» de la marca por cualquier camino: «¿aceptan
      // PayPal?» no se reconoce como «cómo pago» (el camino que ya la adjuntaba) y salía sólo el texto que la anuncia.
      if (hit.entry.topic === 'payment' && !out.handoff) out.paymentImageFileId = paymentImageOf(c.brand_id);
      return true;
    };
    // Varias preguntas en un mensaje («¿qué temas incluye, y tiene certificado?»): antes sólo se contestaba la primera intención reconocida.
    // Se juntan cuando el mensaje une dos o más preguntas informativas (con «y», coma o un segundo signo de pregunta) y cada una tiene
    // respuesta en el catálogo o en el conocimiento aprobado. Pedir un asesor, una queja, inscribirse o avisar de un pago siguen su camino de siempre.
    const INFO = [
      'price',
      'schedule',
      'syllabus',
      'certificate',
      'requirements',
      'modality',
      'recording',
      'duration',
      'payment',
    ];
    const paidClaim = sales.claimsPaid(said);
    let answeredSeveral = false;
    const several = (only = null) => {
      if (!only) {
        if (situational || paidClaim || enrolledAsk || !INFO.includes(intent) || sales.DEADLINE.test(said))
          return false;
        // señal de que son dos preguntas y no una: un conector («y», «también»…), una coma o dos signos de cierre de pregunta
        if (
          !/\b(y|e|tambien|ademas|aparte)\b|[,;]|\?.*\S.*\?/.test(
            normalize(trigger.text) + ' ' + trigger.text.toLowerCase(),
          )
        )
          return false;
      }
      const asked =
        only ||
        classifyAll(trigger.text)
          .filter(i => INFO.includes(i))
          .slice(0, 3);
      if (asked.length < 2) return false;
      // «¿cuántos días dura y en qué horario?»: el fin y las sesiones van dentro de la ficha de fechas, sin repetir el inicio
      const classAnswer = asked.includes('duration') && classDuration;
      const endsToo = !classAnswer && durationKnown && asked.includes('schedule') && asked.includes('duration');
      const parts = [],
        sources = [];
      let kind = null;
      for (const it of asked) {
        if (it === 'price') {
          if (discountGroup) {
            parts.push(policy ? policy.answer : askDiscount);
            if (policySource) sources.push(policySource);
            continue;
          }
          parts.push(copy.priceBody(ctx));
          kind = 'price';
        } else if (it === 'schedule') {
          // con sesiones programadas la ficha de fechas ya trae el horario: durationExtra lo repetía («¿cuántas sesiones son
          // y qué días?», ronda 11 del 11 dic 2026)
          parts.push(
            copy.scheduleBody(ctx) +
              (endsToo && !copy.sessionLines(ctx).length ? copy.durationExtra(ctx, sessions) : ''),
          );
          kind = kind === 'price' ? kind : 'schedule';
        } else if (it === 'syllabus') {
          parts.push(copy.syllabusBody(ctx));
          kind = kind || 'syllabus';
        } else if (it === 'certificate' && sales.isValidity(said)) {
          parts.push(copy.validity(ctx, issuerOf(c.brand_id))); // nunca «Sí» a una validez oficial que no consta
        } else if (it === 'duration' && classAnswer) {
          parts.push(classAnswer.reply);
          if (!classAnswer.task) sources.push(classSource);
        } else if (it === 'duration' && durationKnown) {
          if (endsToo) continue; // va dentro de la ficha de fechas, sin repetir el inicio
          parts.push(copy.durationBody(ctx, sessions));
          kind = kind || 'schedule';
        } else if (it === 'payment' && sales.paymentKind(said) !== 'methods') {
          continue; // factura, meses, varias personas…: la respuesta general de pago no los contesta
        } else {
          // Entre las respuestas aprobadas del tema, la que se parece a la pregunta; si ninguna se parece de verdad, la más
          // general (la de la pregunta más corta), sin su «Sí.» suelto. Antes salía la primera del tema: «¿dan constancia?»
          // recibía «Sí. Si no puedes conectarte en vivo, ves la grabación…» (prueba de GlobalVet, 10 dic 2026).
          // Sólo cuenta una que la pregunta cubre en buena parte: «quisiera saber el costo y si dan constancia» comparte «dan»
          // con «Si veo las clases en grabación…, ¿me dan el certificado?», y eso no la hace la respuesta.
          const asks = new Set(tokens(trigger.text).map(stem)),
            covered = k => {
              const mine = [...new Set(tokens(k.question).map(stem))];
              const has = x =>
                asks.has(x) ||
                (x.length >= 4 && [...asks].some(y => y.length >= 4 && (y.startsWith(x) || x.startsWith(y))));
              return mine.length && mine.filter(has).length / mine.length >= 0.4;
            };
          const own = kb.filter(k => k.topic === it);
          const close = bestMatch(trigger.text, own.filter(covered), 0.25);
          const entry =
            close?.entry ||
            [...own].sort(
              (a, b) =>
                tokens(a.question).length - tokens(b.question).length || (a.created_at || 0) - (b.created_at || 0),
            )[0];
          if (entry) {
            parts.push(withoutGiven(close?.score >= FIT ? entry.answer : softenYesNo(entry.answer), asked));
            sources.push({ type: 'knowledge', id: entry.id, revision: entry.revision, question: entry.question });
          }
        }
      }
      if (parts.length + (endsToo ? 1 : 0) < 2) return false; // sólo una tenía respuesta: se contesta como siempre
      if (kind) {
        out.prepared = catalogue.prepare(c, { kind });
        out.sources.push(catalogueSource);
      }
      out.sources.push(...sources);
      if (asked.includes('price')) out.stage = 'interesado';
      if (discount && asked.includes('price')) {
        out.skillDecision = discount.trace;
        if (!policy) out.task = { kind: 'confirm', what: 'si aplica una tarifa especial' };
      }
      if (classAnswer && !out.task) {
        if (!out.skillDecision || classAnswer.task) out.skillDecision = classAnswer.trace;
        if (classAnswer.task) out.task = classAnswer.task;
      }
      out.reply = out.task
        ? parts.join('\n\n')
        : copy.several(parts, { price: asked.includes('price') && !discountGroup, ctx });
      answeredSeveral = true;
      out.reason =
        'Varias preguntas en un mensaje (' +
        asked.join(', ') +
        '): se contestan juntas con el catálogo vigente y el conocimiento aprobado.';
      return true;
    };
    // Recomendar sin IA («¿cuál me recomiendas?», «tengo un rancho», «¿tienen algo de reptiles?»): con los títulos y temarios
    // de los cursos de la marca que tienen una apertura disponible, hasta 5, con su inicio y precio vigentes. Si no dice
    // especie ni tema, se le pregunta (o contesta una respuesta aprobada) en lugar de soltar la lista completa.
    let notMine = false;
    // Los cursos de la marca con apertura disponible, con su temario y su ficha (alias del conocimiento ligado al curso).
    const brandList = () => {
      const notes = courseNotes(c.brand_id);
      return brandCourses(db, catalogue, c.brand_id).map(k =>
        withNotes(
          {
            ...k,
            syllabus: sales.realSyllabus(db.prepare('SELECT syllabus FROM courses WHERE id=?').get(k.id)?.syllabus),
          },
          notes,
        ),
      );
    };
    // Los cursos activos de la marca SIN apertura disponible (sin grupo abierto con fecha): no se venden, pero existen.
    const closedList = () => {
      const open = new Set(brandCourses(db, catalogue, c.brand_id).map(k => k.id)),
        notes = courseNotes(c.brand_id);
      return db
        .prepare('SELECT id,title,syllabus FROM courses WHERE brand_id=? AND active=1 ORDER BY title')
        .all(c.brand_id)
        .filter(k => !open.has(k.id))
        .map(k => withNotes({ ...k, syllabus: sales.realSyllabus(k.syllabus) }, notes));
    };
    // El otro curso con grupo abierto que nombra la persona al comparar (nunca el de esta conversación).
    const compareTarget = () => {
      const list = brandList().filter(k => k.id !== c.course_id);
      return matchCourse(list, trigger.text) || sales.recommend(trigger.text, list, { max: 1 })[0] || null;
    };
    // Sólo una ratificación completa. Si añade otra duda, debe seguir su ruta normal.
    const staysOnCourse = () => {
      const choice =
        /^(?:no )?(?:mejor )?(?:sigo (?:en|con)|me quedo (?:en|con)) (?:el curso de )?(.+?)(?: gracias)?$/.exec(
          said,
        )?.[1];
      if (!choice || fresh || flow) return null;
      const list = routed?.list || brandCourses(db, catalogue, c.brand_id);
      const current = matchCourse(list, choice);
      if (!current || current.id !== c.course_id || !(clean(current.title) + ' ').startsWith(choice + ' ')) return null;
      return current.title;
    };
    const keptCourse = ['unknown', 'thanks'].includes(intent) ? staysOnCourse() : null;
    const recommendation = () => {
      const notes = courseNotes(c.brand_id);
      const list = brandList();
      const multi = Boolean(routed?.multi && routed.list.length > 1);
      const toItem = k => {
        try {
          const x = catalogue.info(k.id, k.editionId);
          return { title: k.title, start: copy.startText(x.edition), price: copy.priceText(x) };
        } catch {
          return null;
        }
      };
      // «soy técnico, ¿puedo tomarlo?» pregunta por ESTE curso: no se le recomienda una lista
      const forThis = sales.FITS.test(said) && !sales.ASKS_TOPIC.test(said) && !/recomiend/.test(said);
      const matched = forThis ? [] : sales.recommend(trigger.text, list);
      const items = matched.map(toItem).filter(Boolean);
      if (items.length) {
        out.reply = copy.recommend(ctx, items, { multi });
        out.sources.push(catalogueSource);
        // Un solo curso recomendado y es el de esta conversación: lo acompaña su flyer. Con varios no se adjunta una sola
        // imagen porque sería confuso; cada curso lleva su inicio y precio en el texto.
        if (matched.length === 1 && matched[0].id === c.course_id && withFlyer())
          out.prepared = catalogue.prepare(c, { kind: 'flyer' });
        out.reason =
          'Recomendación con el catálogo de la marca: ' +
          items.length +
          ' curso(s) que coinciden con lo que dijo (título y temario), con su inicio y precio vigentes.';
        return true;
      }
      // El tema es de un curso de la marca que HOY no tiene grupo abierto («¿tienen curso de ajolotes?»): se dice que el
      // curso existe y que por ahora no tiene fecha, con los que sí la tienen. Antes contestaba «no vendemos organismos»
      // con una respuesta aprobada que se parecía (prueba de Bioterra del 15 dic 2026).
      if (!forThis && (topicAnswer || sales.RECOMMEND.test(said))) {
        const waiting = sales.recommend(trigger.text, closedList(), { max: 3 });
        if (waiting.length) {
          out.reply = copy.noOpening(
            ctx,
            waiting.map(k => k.title),
            otherCourses(c),
          );
          out.sources.push(catalogueSource);
          out.reason =
            'Buscó un tema que sólo tiene un curso de la marca sin grupo abierto (' +
            waiting.map(k => '«' + k.title + '»').join(', ') +
            '): se dice que existe y que por ahora no tiene fecha, con los cursos que sí la tienen.';
          return true;
        }
      }
      // Contestó a «¿Qué tema te interesa?» con un tema que ningún curso de la marca tiene: se dice claro y se ofrece lo que sí hay.
      // «Cualquiera», «el que sea», «todos»: no es un tema; recibe la lista de siempre.
      if (topicAnswer) {
        if (/\b(cualquiera|cualquier|el que sea|la que sea|todos|todas|de todo)\b/.test(said)) return false;
        out.reply = copy.noTopicMatch(ctx, otherCourses(c));
        out.sources.push(catalogueSource);
        out.reason =
          'Contestó con un tema que ningún curso de la marca tiene (título, temario ni ficha): se dice y se ofrecen los cursos que sí hay.';
        return true;
      }
      if (!sales.RECOMMEND.test(said) && !sales.FITS.test(said)) return false;
      // Nombra temas que ESTE curso no cubre («¿este curso aplica para bovinos?» en uno de aves): ni requisitos (sonaría a
      // «sí») ni la lista: se resuelve como una pregunta sin intención (conocimiento, IA o una persona).
      if (sales.FITS.test(said) && sales.notCovered(trigger.text, withNotes(course, notes)).length) {
        notMine = true;
        out.intent = 'unknown';
        out.confidence = 0.3;
        return false;
      }
      if (!sales.RECOMMEND.test(said)) return false;
      // Sólo una respuesta aprobada que de verdad se parezca: «soy estudiante de la UTT, ¿cuál me recomiendas?» no es la
      // del descuento de estudiante (coincidía por una sola palabra); sin tema, mejor preguntar con qué trabaja.
      if (fromKnowledge(0.75)) return true;
      // Nombró un tema y ningún curso de la marca lo tiene: se dice claro y se ofrece lo que sí hay.
      if (sales.ASKS_TOPIC.test(said) && sales.topicWords(trigger.text).length) {
        out.reply = copy.noTopicMatch(ctx, otherCourses(c));
        out.sources.push(catalogueSource);
        out.reason =
          'Buscó un tema que ningún curso de la marca tiene (título o temario): se dice y se ofrecen los cursos que sí hay.';
        return true;
      }
      // «Soy estudiante, ¿me sirve?», «soy técnico, ¿puedo tomarlo?»: pregunta por ESTE curso; contesta la respuesta aprobada de requisitos.
      const req = kb.find(k => k.topic === 'requirements');
      if (req && sales.FITS.test(said)) {
        out.reply = req.answer;
        out.sources.push({ type: 'knowledge', id: req.id, revision: req.revision, question: req.question });
        out.reason = 'Pregunta si el curso le sirve: respuesta aprobada de requisitos «' + req.question + '».';
        return true;
      }
      // Memoria de la conversación: pide una recomendación sin tema, pero ANTES contó con qué trabaja («tengo un rancho con
      // vacas», o el tema con el que contestó la vez pasada). Se recomienda con eso en lugar de volver a preguntar.
      const pastMatched = sales.remembered(saidBefore(c, trigger, Boolean(routed?.course)), list);
      const past = pastMatched.map(toItem).filter(Boolean);
      if (past.length) {
        out.reply = copy.recommend(ctx, past, { multi, remembered: true });
        out.sources.push(catalogueSource);
        if (pastMatched.length === 1 && pastMatched[0].id === c.course_id && withFlyer())
          out.prepared = catalogue.prepare(c, { kind: 'flyer' });
        out.reason =
          'Recomendación con lo que contó antes en esta conversación: ' +
          past.length +
          ' curso(s) de la marca coinciden con sus mensajes anteriores (título, temario y ficha), con su inicio y precio vigentes.';
        return true;
      }
      out.reply = copy.askTopic(ctx);
      out.reason =
        'Pide una recomendación sin decir especie ni tema: se le pregunta con qué trabaja en lugar de soltar la lista completa.';
      return true;
    };
    const POSTSALE = ['access', 'cert_data'].includes(intent) || ['paid', 'status'].includes(payKind); // ya compró: no depende del curso que elija ahora
    const amounts = [...trigger.text.matchAll(/(?:\$\s*([\d.,]*\d)|\b([\d.,]*\d)\s*(?:pesos|mxn)\b)/gi)];
    const surplusInquiry =
      !forced &&
      !pressed &&
      !['opt_out', 'human'].includes(intent) &&
      !/\b(cancelar|cancelen|cancelacion|queja|fraude|quiero un reembolso|devuelvan|devuelveme)\b/.test(said) &&
      ((/\b(que (?:paso|pasa) con|como va|que estado tiene|en que quedo|ya (?:me )?(?:devolvieron|regresaron|reembolsaron))\b/.test(
        said,
      ) &&
        (/\b(saldo a favor|excedente|diferencia|pague de mas)\b/.test(said) ||
          (amounts.length > 0 &&
            /\b(?:que (?:paso|pasa) con|en que quedo|devolvieron|regresaron|reembolsaron) (?:mis |los |esos )?\d/.test(
              said,
            )))) ||
        /\b(cuanto (?:tengo|quedo|me queda) (?:de saldo )?a (?:mi )?favor|tengo (?:un )?saldo a favor)\b/.test(said));
    const OWN_PATH =
      surplusInquiry ||
      ['opt_out', 'human', 'refund'].includes(intent) ||
      (intent === 'payment' && paidClaim) ||
      POSTSALE;
    if (routed?.clarificationHandoff && !OWN_PATH) {
      out.intent = 'choose_course';
      out.confidence = 1;
      out.noFlow = true;
      out.task = { kind: 'confirm', what: 'el curso que eligió' };
      out.reply = copy.oneMoment;
      out.reason =
        'La selección requiere revisar otra conversación abierta o cambió la disponibilidad de los cursos: aviso por dentro al equipo.';
    } else if (routed?.ask && !OWN_PATH) {
      const asked = askedStreak(c.id, c.cycle_id);
      out.intent = 'choose_course';
      out.confidence = 1;
      out.noFlow = true;
      // La IA siempre vende (docs/PLAN_IA_SIEMPRE_VENDE.md): se le vuelve a preguntar, nunca se pasa a una persona. Tras dos
      // intentos sin reconocer el curso, al equipo le llega un aviso por dentro. Elegir un área o «Ver todos» es contestar.
      if (asked >= 2 && !routed.area && !routed.all && !routed.hello) out.task = { kind: 'stuck' };
      if (routed.narrow && routed.area) {
        const titles = routed.narrow.map(k => k.title),
          group = { name: routed.area, courses: routed.narrow };
        out.sources.push({ type: 'area_pick', area: routed.area });
        out.reply = copy.areaCourses(routed.area, titles, ctx);
        out.interactive = areaInteractive(db, catalogue, c.brand_id, group, {
          body: copy.areaCarousel(routed.area, titles.length, ctx),
          listBody: copy.areaList(routed.area, titles.length, ctx),
          emojis: ctx.style?.emojis !== false,
        });
        out.reason =
          'Eligió el área «' +
          routed.area +
          '»: se le muestran sus ' +
          titles.length +
          ' cursos' +
          (out.interactive?.type === 'carousel'
            ? ' como carrusel con el flyer de cada uno.'
            : out.interactive
              ? ' como lista para tocar (a algún curso le falta su flyer aprobado).'
              : '.');
      } else if (routed.narrow) {
        if (routed.clarify)
          out.sources.push({
            type: 'course_choices',
            ids: routed.narrow.map(k => k.id),
            student: routed.studentChoice,
          });
        out.reply = copy.whichCourse(
          routed.narrow.map(k => k.title),
          { ctx, missed: routed.missed },
        );
        out.reason = routed.clarify
          ? 'Falta elegir un curso antes de cotizar o inscribir.'
          : 'Nombró algo que comparten ' + routed.narrow.length + ' cursos de la marca: se le pregunta cuál de ésos.';
      } else {
        const groups = routed.all ? null : areaGroups(db, routed.list, c.brand_id);
        if (groups) {
          // Con áreas de cursos (docs/PLAN_CARRUSEL_POR_AREA.md): primero el área, como lista para tocar.
          const areas = groups.map(g => ({ name: g.name, count: g.courses.length }));
          out.intent = 'choose_area';
          out.sources.push({ type: 'area_choices', names: groups.map(g => g.name) });
          // El saludo lleva el nombre de la persona, cuántos cursos hay y cuándo arranca el próximo (del catálogo).
          const greet = {
            again: asked > 0 && !routed.hello,
            ctx,
            name: user?.name || '',
            total: routed.list.length,
            next: nextStart(db, routed.list),
          };
          out.reply = copy.chooseArea(ctx.brand.name, areas, routed.list.length, greet);
          out.interactive = areaMenuInteractive(groups, copy.areaQuestion(ctx.brand.name, greet), routed.list.length, {
            emojis: ctx.style?.emojis !== false,
            brandName: ctx.brand.name,
            db,
          });
          // La imagen de bienvenida de la marca (Ventas → Áreas de cursos) sale como mensaje aparte justo antes, sólo en
          // un saludo nuevo y no más de una vez al día por conversación.
          if (!greet.again) out.welcomeImageFileId = welcomeFor(db, c);
          out.reason =
            'El número atiende toda la marca y todavía no se sabe el curso: se le pregunta primero el área (' +
            groups.length +
            ' áreas).';
        } else {
          out.reply = copy.chooseCourse(
            ctx.brand.name,
            routed.list.map(k => k.title),
            { again: asked > 0 && !routed.all, greeted: Boolean(routed.all), ctx },
          );
          out.reason = routed.all
            ? 'Pidió ver todos los cursos desde la lista de áreas.'
            : 'El número atiende toda la marca y todavía no se sabe el curso: se le pregunta antes de hablar de precios o fechas.';
        }
      }
    } else if (routed?.narrow && !OWN_PATH && !payments?.openOrder(c.id)) {
      out.intent = 'choose_course';
      out.confidence = 1;
      out.noFlow = true;
      out.reply = copy.whichCourse(routed.narrow.map(k => k.title));
      out.reason =
        'Pidió otro curso con una palabra que comparten ' +
        routed.narrow.length +
        ' cursos: se le pregunta cuál, sin cambiar nada todavía.';
    } else if (routed?.blocked && !OWN_PATH) {
      out.intent = 'choose_course';
      out.confidence = 1;
      out.noFlow = true;
      out.reply = copy.switchBlocked(ctx, routed.blocked.title);
      out.task = { kind: 'confirm', what: 'su cambio a ' + routed.blocked.title };
      out.reason = 'Pidió otro curso teniendo un pedido vigente: no se cambia solo; aviso por dentro al equipo.';
    } else if (!OWN_PATH && !ctx.reason && needsStudentRequote(c, trigger, routed)) {
      out.intent = 'price';
      out.confidence = 1;
      out.task = { kind: 'confirm', what: 'su precio de estudiante' };
      out.reply =
        'Anoté tu interés en ' +
        course.title +
        '. Déjame confirmar tu precio de estudiante para este curso y te escribo por aquí antes de enviarte cómo pagar.';
      out.reason = 'Confirmar el precio de estudiante para ' + course.title + ' antes de generar el enlace.';
      out.sources.push({ type: 'student_rate_change', studentRateCourse: course.id });
      out.skillDecision = skillTrace('tarifa_por_perfil', 'derivar', 'cambio_de_curso');
    } else if (pressed?.kind === 'step' && !ctx.reason) {
      out.intent = 'flow';
      out.confidence = 1;
      out.reply = flows.render(pressed.step.text, flowValues());
      menu(pressed.step);
      out.sources.push({ type: 'flow', step: pressed.step.id });
      out.reason = 'Flujo de bienvenida: la persona eligió «' + pressed.label + '».';
    } else if (intent === 'opt_out') {
      out.reply =
        'Listo: no volveremos a enviarte mensajes de seguimiento. Si más adelante necesitas ayuda, escríbenos cuando quieras.';
      out.reason = 'El cliente pidió la baja; se registra y se confirma una sola vez.';
    } else if (surplusInquiry) {
      const order = c.id !== 'simulacion' && lastOrder(c);
      const s = order && order.edition_id === c.edition_id && recordedSurplus(db, order.id);
      const ambiguous = amounts.some(([, symbol, words]) => {
        const raw = symbol || words;
        return !/^\d+(?:[.,]\d{1,2})?$/.test(raw) || Math.round(Number(raw.replace(',', '.')) * 100) !== s?.excessCents;
      });
      out.intent = 'payment';
      out.noFlow = true;
      const currency = /\b(USD|MXN|EUR|d[oó]lares|euros)\b/i.exec(trigger.text)?.[1].toUpperCase();
      const askedCurrency = currency?.startsWith('D') ? 'USD' : currency === 'EUROS' ? 'EUR' : currency;
      if (s && !ambiguous && (!askedCurrency || askedCurrency === s.currency)) {
        const label = (s.excessCents / 100).toFixed(2) + ' ' + s.currency;
        out.reply = s.refund
          ? 'Contabilidad registró la devolución de ' + label + ' que pagaste de más por ' + course.title + '.'
          : 'Tienes ' +
            label +
            ' a favor por ' +
            course.title +
            '. La devolución sigue pendiente de registro en contabilidad.';
        out.sources.push({ type: 'order', id: s.targetId });
        out.reason = 'Estado del excedente registrado por contabilidad.';
      } else {
        out.reply = 'Déjame revisar ese movimiento con contabilidad y te escribo por aquí.';
        out.task = { kind: 'confirm', what: 'un movimiento de pago' };
        out.reason = 'Falta un excedente conciliado que corresponda a esta consulta.';
      }
    } else if (trustDoubt && (trustHit = trustAnswer())) {
      out.reply = copy.withoutAdvisorOffer(trustHit.answer);
      out.stage = 'interesado';
      out.sources.push({
        type: 'knowledge',
        id: trustHit.id,
        revision: trustHit.revision,
        question: trustHit.question,
      });
      out.reason =
        'Duda si confiar antes de inscribirse: respuesta aprobada «' +
        trustHit.question +
        '» (sin armar un pedido ni tratarlo como queja).';
    } else if (enrolledAsk) {
      out.reply = copy.enrolledSchedule(ctx, { enrolled: c.id !== 'simulacion' && Boolean(enrolledHere(c)) });
      out.stage = 'interesado';
      out.sources.push(catalogueSource);
      out.reason =
        'Dice que ya se inscribió y pregunta cuándo empieza: fecha y horario del catálogo, sin formas de pago ni otra invitación a inscribirse.';
    } else if (enrolledClaim) {
      out.reply = copy.enrolledNext(ctx, {
        enrolled: c.id !== 'simulacion' && Boolean(enrolledHere(c)),
        greet: true,
      });
      out.sources.push(catalogueSource);
      out.reason =
        'Dice que ya se inscribió: si su inscripción está activa se le dice; si no, que mande su comprobante (lo valida una persona).';
    } else if (certAbsence && (certAbsenceHit = certAbsenceAnswer())) {
      out.reply = certAbsenceHit.answer.replace(/^(sí|si)[.,!]\s+/i, '');
      out.sources.push({
        type: 'knowledge',
        id: certAbsenceHit.id,
        revision: certAbsenceHit.revision,
        question: certAbsenceHit.question,
      });
      out.reason =
        'Pregunta si pierde el certificado al faltar: respuesta aprobada «' +
        certAbsenceHit.question +
        '», sin el «Sí.» suelto (se leería como «sí lo pierdes»).';
    } else if (awayFromClass && (awayHit = kb.find(k => k.topic === 'recording'))) {
      out.reply = '¡Sin problema! ' + awayHit.answer.replace(/^(sí|si)[.,!]\s+/i, '');
      out.sources.push({ type: 'knowledge', id: awayHit.id, revision: awayHit.revision, question: awayHit.question });
      out.reason =
        'Se va a perder clases (vacaciones o viaje): respuesta aprobada «' +
        awayHit.question +
        '», sin el «Sí.» suelto (no preguntó nada).';
    } else if (
      classLinkAsk &&
      intent !== 'access' &&
      (classLinkHit = kb.find(
        k => /\b(enlace|link)\b/.test(normalize(k.question)) && /\b(clase|grupo)\b/.test(normalize(k.question)),
      ))
    ) {
      out.reply = classLinkHit.answer;
      out.sources.push({
        type: 'knowledge',
        id: classLinkHit.id,
        revision: classLinkHit.revision,
        question: classLinkHit.question,
      });
      out.reason = 'Pide el enlace de la clase sin haber comprado: respuesta aprobada «' + classLinkHit.question + '».';
    } else if (
      thisCourseAsk &&
      (thisCourseHit = kb.find(k => k.course_id === c.course_id && /\bpara quien\b/.test(normalize(k.question))))
    ) {
      out.reply = thisCourseHit.answer;
      out.sources.push({
        type: 'knowledge',
        id: thisCourseHit.id,
        revision: thisCourseHit.revision,
        question: thisCourseHit.question,
      });
      out.reason = 'Pregunta si le recomiendan este curso: la ficha del curso «' + thisCourseHit.question + '».';
    } else if (
      lateJoinAsk &&
      (lateJoinHit = kb.find(k =>
        [k.question, ...(k.variants || [])].some(q =>
          /\bya (empezo|empezado|comenzo|comenzado|inicio|iniciado|arranco)\b/.test(normalize(q)),
        ),
      ))
    ) {
      out.reply = lateJoinHit.answer;
      out.sources.push({
        type: 'knowledge',
        id: lateJoinHit.id,
        revision: lateJoinHit.revision,
        question: lateJoinHit.question,
      });
      out.reason =
        'Pregunta si todavía puede entrar con el curso empezado: respuesta aprobada «' +
        lateJoinHit.question +
        '» (sin armar un pedido).';
    } else if (
      equipmentAsk &&
      (equipmentHit = kb.find(
        k =>
          /\bque necesito\b/.test(normalize(k.question)) &&
          /\b(internet|dispositivo|conexion)\b/.test(normalize(k.answer)),
      ))
    ) {
      out.reply = equipmentHit.answer;
      out.sources.push({
        type: 'knowledge',
        id: equipmentHit.id,
        revision: equipmentHit.revision,
        question: equipmentHit.question,
      });
      out.reason =
        'Pregunta qué equipo necesita (cámara, micrófono…): respuesta aprobada «' + equipmentHit.question + '».';
    } else if (compareAsk && (compareHit = compareTarget())) {
      const side = x => ({
        title: x.course.title,
        instructor: x.edition.instructor || '',
        start: copy.startText(x.edition),
        price: copy.priceText(x),
        sessions: sessionsOf(x.edition.id),
        topics: sales
          .realSyllabus(x.course.syllabus)
          .split('\n')
          .map(l => l.replace(/^([•\-–*]|\d+[.)])\s*/, '').trim())
          .filter(Boolean)
          .slice(0, 4),
      });
      out.intent = 'courses';
      out.confidence = 0.9;
      out.reply = copy.compare(ctx, side(ctx), side(catalogue.info(compareHit.id, compareHit.editionId)));
      out.sources.push(catalogueSource);
      out.reason =
        'Quiere comparar este curso con «' +
        compareHit.title +
        '»: los dos lado a lado con el catálogo (docente, inicio, sesiones, precio y temario real), sin cambiar de curso.';
    } else if (groupSizeAsk) {
      out.reply = copy.groupSize(ctx);
      out.sources.push(catalogueSource);
      out.reason = 'Pregunta cuántos alumnos son por grupo: el tamaño del grupo de la apertura en el catálogo.';
    } else if (intent === 'human' || intent === 'refund') {
      out.reply = intent === 'refund' ? copy.refund(user?.name) : copy.human(user?.name);
      if (intent === 'refund') out.task = { kind: 'complaint' };
      else out.handoff = true;
      out.reason =
        intent === 'refund'
          ? 'Queja o reembolso: la IA contesta y al equipo le llega un aviso por dentro.'
          : 'El cliente pidió hablar con una persona.';
    } else if (
      !forced &&
      !pressed &&
      /^(?:por favor )?(?:no me (?:mandes|envies|pases)|no quiero recibir) (?:el |un |ningun )?(?:link|enlace|liga)(?: de pago| para pagar)?(?: todavia| por ahora| por favor)?$/.test(
        said,
      )
    ) {
      out.intent = 'decline';
      out.reply = 'Claro, por ahora dejamos el pago de lado. ¿Hay algo del curso que quieras revisar?';
      out.reason = 'Pidió continuar sin enlace de pago.';
      out.noFlow = true;
    } else if (
      !forced &&
      !pressed &&
      /^(?:por ahora )?(?:solo|nada mas) (?:estoy |ando )?(?:viendo|comparando|revisando) opciones(?: por ahora)?$/.test(
        said,
      )
    ) {
      out.intent = 'help';
      out.reply =
        'Claro, podemos comparar opciones. ¿Qué tema te interesa aprender o qué te gustaría resolver en tu práctica?';
      out.reason = 'Está explorando opciones antes de elegir.';
      out.noFlow = true;
    } else if (followupQuestions[followup]) {
      out.reply = followupQuestions[followup];
      out.sources.push({ type: 'followup_question', kind: followup });
      out.noFlow = true;
      out.reason = 'El mensaje admite varios referentes: se pide una aclaración antes de actuar.';
    } else if (
      /\b(?:reponen|repondran|reponer|recuperar|reposicion de) (?:la |esa |una |mi )?(?:clase|sesion)\b/.test(said) &&
      !POSTSALE &&
      !paidClaim
    ) {
      out.intent = 'recording';
      out.reply =
        'Déjame confirmar si puedes reponer la clase de ' +
        course.title +
        ' en otra fecha y qué opciones tienes si faltas; te escribo por aquí.';
      out.task = { kind: 'confirm', what: 'si puede reponer una clase' };
      out.noFlow = true;
      out.reason = 'La disponibilidad de una grabación no garantiza otra sesión en vivo.';
    } else if (followup === 'recording_term') {
      const policy = recordingTermEntry(entries, c.course_id);
      if (policy) {
        out.reply = policy.answer;
        out.sources.push({ type: 'knowledge', id: policy.id, revision: policy.revision, question: policy.question });
        out.reason = 'Plazo de acceso a la grabación según la política aprobada.';
      } else {
        out.reply = 'Déjame confirmar por cuánto tiempo puedes ver la grabación de este curso y te escribo por aquí.';
        out.task = { kind: 'confirm', what: 'por cuánto tiempo puede ver la grabación' };
        out.reason = 'Falta una política aprobada e inequívoca sobre el plazo de la grabación.';
      }
    } else if (followup === 'recording_link') {
      out.reply = 'Déjame revisar el enlace de la grabación de tu curso y te escribo por aquí.';
      out.task = { kind: 'access' };
      out.reason = 'Falta el enlace de la grabación.';
    } else if (intent === 'access') {
      // Posventa: con una inscripción activa y los accesos de la apertura listos, se reenvían; si no, una persona.
      const st = c.id === 'simulacion' ? null : accessApi?.forConversation(c) || null,
        problem = sales.ACCESS_PROBLEM.test(said);
      if (st?.ready && !problem) {
        out.reply = copy.accessResend(user?.name, st.text, ctx);
        out.accessResend = { enrollmentId: st.enrollmentId };
        out.reason = 'Pidió sus accesos con una inscripción activa: se le reenvían los accesos de su apertura.';
      } else if (problem || st?.enrolled || enrolledHere(c)) {
        out.reply = problem
          ? copy.accessProblem(user?.name)
          : st?.reason === 'limit'
            ? copy.accessLimit
            : st?.reason === 'changed'
              ? copy.accessChanged
              : copy.accessPending;
        out.task = { kind: 'access' };
        out.reason = problem
          ? 'Inscrito con una falla en el acceso: aviso por dentro al equipo.'
          : 'Inscrito sin accesos listos para reenviar: aviso por dentro al equipo para que se los mande.';
      } else {
        const o = payments?.openOrder(c.id);
        if (o) {
          out.reply = copy.accessAfterPayment(o.reference, o.status);
          if (o.status === 'review') out.task = { kind: 'pay' };
          out.reason =
            'Pregunta por sus accesos con el pedido ' +
            o.reference +
            ' sin pago confirmado: los accesos llegan al confirmarse el pago.';
        } else {
          out.reply = copy.accessUnknown;
          out.task = { kind: 'access' };
          out.reason = 'Pregunta por sus accesos y no hay una inscripción en este chat: aviso por dentro al equipo.';
        }
      }
    } else if (intent === 'cert_data') {
      // Datos para la constancia: se guardan como PROPUESTA ligada al pedido (commit) y se acusan. Ni pedido nuevo ni texto
      // del certificado; el nombre lo confirma una persona del equipo antes de emitir.
      const data = sales.certData(trigger.text),
        order = c.id === 'simulacion' ? null : lastOrder(c),
        live = order && ['pending', 'review', 'paid'].includes(order.status) ? order : null;
      if (sales.hasCertData(data) && live) {
        const kept = nameRequest(live.id),
          // una señal débil (correo o teléfono sueltos) no trae nombre; un nombre explícito sí reemplaza al anterior
          changedFrom =
            data.name && kept?.requested_name && kept.requested_name !== data.name ? kept.requested_name : null;
        out.certData = { ...data, orderId: live.id };
        out.reply = copy.certDataThanks(user?.name, data, {
          enrolled: live.status === 'paid',
          order: true,
          changedFrom,
          ctx,
        });
        out.reason =
          'Datos para la constancia: se guardan como propuesta con el pedido ' +
          live.reference +
          ' (el nombre lo confirma el equipo al emitir) y se acusa recibo, sin crear otro pedido.';
      } else if (sales.hasCertData(data) || !live) {
        // sin pedido no se piden ni se guardan los datos del certificado (ni se arma un círculo de «mándame tus datos»)
        out.reply = copy.certDataNoOrder;
        out.reason = 'Datos para la constancia sin pedido en este chat: no se guardan; se le invita a inscribirse.';
      } else {
        out.reply = copy.certDataAsk(ctx);
        out.reason = 'Ofrece sus datos o pregunta cómo escribir su nombre: se le piden en un solo mensaje.';
      }
    } else if (['enroll', 'price'].includes(intent) && !paidClaim && sales.GROUP.test(said)) {
      // Varias personas («mi esposa también quiere inscribirse», «cuánto sería por los dos»): cada quien necesita su lugar;
      // lo arma una persona del equipo. Va antes que «ya está inscrita» para que el aviso llegue al equipo.
      const gd = /\b(descuentos?|promos?|promocion|precio especial|rebaja)\b/.test(said) && groupDiscount();
      out.stage = intent === 'enroll' ? 'inscripcion' : null;
      out.sources.push(catalogueSource);
      if (gd) {
        // pregunta por el descuento de grupo y la marca lo tiene aprobado: se dice; sólo si ya pide inscribirse llega el aviso
        fromGroupDiscount(gd);
        if (intent === 'enroll') out.task = { kind: 'group' };
      } else if (intent === 'price' && pairAsk) {
        out.sources.pop(); // fromPair pone la fuente del catálogo
        fromPair();
      } else {
        out.reply = copy.paymentAdvisor('group');
        out.task = { kind: 'group' };
        out.reason = 'Quiere inscribir o pagar por varias personas: aviso por dentro al equipo para armar sus lugares.';
      }
    } else if (intent === 'unknown' && !paidClaim && pairAsk) {
      fromPair();
    } else if (intent === 'unknown' && !paidClaim && sales.GROUP.test(said) && (groupHit = groupDiscount())) {
      // «¿Y si somos 3 amigas?» sin decir «descuento»: la marca tiene aprobado el descuento por grupo y se dice tal cual
      // (antes nadie lo reconocía y se lo pasaba a la IA).
      out.sources.push(catalogueSource);
      out.stage = 'interesado';
      fromGroupDiscount(groupHit);
    } else if (intent === 'enroll' && sales.OTHER_COURSE.test(said)) {
      // «Quiero inscribirme a otro curso también»: no es este curso; los cursos de la marca y una persona para inscribirse.
      out.intent = 'courses';
      out.reply = copy.courses(ctx, otherCourses(c));
      out.sources.push(catalogueSource);
      out.reason =
        'Quiere inscribirse a otro curso: se le muestran los demás cursos de la marca, sin crear un pedido de éste.';
    } else if (intent === 'enroll' && c.id !== 'simulacion' && enrolledHere(c)) {
      // Inscripción viva en ESTE curso: no se intenta otro pedido (fallaría) ni se mandan accesos que no pidió.
      out.reply = copy.alreadyEnrolled(ctx, { advisor: true });
      out.sources.push(catalogueSource);
      out.reason = 'Pide inscribirse y ya tiene una inscripción activa en este curso: no se crea otro pedido.';
    } else if (
      intent === 'enroll' &&
      c.id !== 'simulacion' &&
      (db
        .prepare(
          "SELECT 1 FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id WHERE co.conversation_id=? AND o.stage='ganada'",
        )
        .get(c.id) ||
        db
          .prepare(
            "SELECT 1 FROM enrollments n JOIN orders o ON o.id=n.order_id WHERE o.conversation_id=? AND n.course_id=? AND n.status='cancelled'",
          )
          .get(c.id, c.course_id))
    ) {
      // Oportunidad ganada sin inscripción viva, o una inscripción dada de baja: no se dice «activa» ni se intenta un
      // pedido que fallaría; lo revisa una persona.
      out.reply = copy.enrollmentCheck(ctx);
      out.task = { kind: 'confirm', what: 'el estado de su inscripción' };
      out.sources.push(catalogueSource);
      out.reason =
        'Pide inscribirse con la oportunidad ganada o una inscripción dada de baja, sin inscripción activa: lo revisa una persona.';
    } else if (payKind === 'paid') {
      // Quien avisa que YA pagó no pregunta cómo pagar: se le agradece, se le dice el estado de su pedido y al equipo le llega la tarea de validarlo por dentro.
      // Nunca se confirma un pago desde aquí.
      const open = payments?.openOrder(c.id);
      const order = open || (c.id !== 'simulacion' && lastOrder(c));
      if (order?.status === 'paid') {
        const active = Boolean(
          db.prepare("SELECT 1 FROM enrollments WHERE order_id=? AND status='enrolled'").get(order.id),
        );
        out.reply = copy.payStatus(active ? 'paid' : 'cancelled', { reference: order.reference, course: course.title });
        if (!active) out.task = { kind: 'access' };
        out.reason = 'Se consultaron el pago registrado y la inscripción de este pedido.';
      } else {
        out.reply = copy.paidAck({ reference: open?.reference || null, status: open?.status || null });
        if (sales.reportsPartial(said))
          out.reply =
            'Gracias por avisar del abono. ' +
            (open?.status === 'review'
              ? 'Tu comprobante ya está en revisión.'
              : 'Mándame tu comprobante por este chat.') +
            ' Reviso lo recibido y te confirmo por aquí si queda saldo pendiente.';
        out.task = { kind: 'pay' };
        out.reason =
          'Menciona un pago realizado: la IA lo acusa y al equipo le llega un aviso por dentro para validarlo.';
        // «Ya pagué, ¿a nombre de quién sale el certificado?»: también se contesta lo del certificado (antes se perdía).
        const certName =
          /\b(certificad\w*|constancia|diploma)\b/.test(said) &&
          /\bnombre\b/.test(said) &&
          kb.find(
            k =>
              /\bnombre\b/.test(normalize(k.question)) && /\b(certificad\w*|constancia)\b/.test(normalize(k.question)),
          );
        if (certName) {
          out.reply += '\n\n' + (ctx.style?.emojis !== false ? '🎓 ' : '') + certName.answer;
          out.sources.push({
            type: 'knowledge',
            id: certName.id,
            revision: certName.revision,
            question: certName.question,
          });
          out.reason +=
            ' También pregunta por el nombre del certificado: respuesta aprobada «' + certName.question + '».';
        }
      }
      out.skillDecision = skillTrace(
        'revision_de_pago',
        out.handoff || out.task ? 'derivar' : 'responder',
        order?.status || 'sin_pedido',
      );
    } else if (payKind === 'status') {
      // «¿Ya verificaron mi pago?»: el estado real del pedido. En revisión (o sin pedido) se avisa al equipo.
      const o = c.id === 'simulacion' ? null : lastOrder(c),
        // pagado pero con la inscripción dada de baja: no se dice «activa»; lo revisa una persona
        cancelled =
          o?.status === 'paid' &&
          !db.prepare("SELECT 1 FROM enrollments WHERE order_id=? AND status='enrolled'").get(o.id),
        state = !o
          ? 'none'
          : cancelled
            ? 'cancelled'
            : ['paid', 'review', 'pending'].includes(o.status)
              ? o.status
              : 'none',
        v = o && state !== 'none' ? payments?.view(o) : null;
      out.reply = copy.payStatus(state, {
        reference: o?.reference || null,
        course: v?.courseTitle || course.title,
        edition: v?.editionName || '',
      });
      if (state === 'none' || state === 'review' || state === 'cancelled' || (state === 'pending' && paidClaim))
        out.task = { kind: state === 'cancelled' ? 'access' : 'pay' };
      out.reason =
        'Pregunta por el estado de su pago: ' +
        (state === 'none' ? 'no hay pedido en este chat' : 'el pedido ' + o.reference + ' está «' + o.status + '»') +
        (out.task ? '; aviso por dentro al equipo.' : '.') +
        ' Nunca se confirma un pago desde el asistente.';
    } else if (ctx.reason) {
      out.reply = copy.unavailable(ctx.reason);
      out.task = { kind: 'confirm', what: 'otra fecha u otro curso' };
      out.reason = 'La edición no está disponible según el catálogo.';
      out.sources.push(catalogueSource);
    } else if ((offered && several(offered)) || several()) {
      /* varias preguntas: respondidas juntas */
    } else if (discountGroup && !paidClaim) {
      out.stage = 'interesado';
      out.skillDecision = discount.trace;
      if (policy) {
        // A «¿y cuánto me quedaría?» se le repite la condición aprobada y, debajo, el precio sin descuento del catálogo.
        out.reply =
          policy.answer + (rateFollowup && Number.isFinite(ctx.priceCents) ? '\n\n' + copy.priceWithout(ctx) : '');
        out.sources.push(policySource);
        out.reason =
          'Condiciones de la tarifa por perfil: respuesta aprobada para esta marca y curso' +
          (rateFollowup ? ' (pregunta cuánto le quedaría tras esa respuesta), con el precio sin descuento.' : '.');
      } else {
        out.task = { kind: 'confirm', what: 'si aplica una tarifa especial' };
        // mientras una persona lo confirma, el precio de siempre (antes se quedaba sin ningún precio)
        out.reply = askDiscount + (Number.isFinite(ctx.priceCents) ? '\n\n' + copy.priceMeanwhile(ctx) : '');
        out.reason = 'Tarifa por perfil sin una política aprobada inequívoca y sin importes.';
      }
    } else if (intent === 'enroll' && sales.GROUP.test(said)) {
      // Inscribir a varias personas: cada quien necesita su lugar; lo arma una persona del equipo.
      out.reply = copy.paymentAdvisor('group');
      out.stage = 'inscripcion';
      out.task = { kind: 'group' };
      out.reason = 'Quiere inscribir a varias personas: aviso por dentro al equipo para armar sus lugares.';
      out.sources.push(catalogueSource);
    } else if (intent === 'enroll') {
      const open = payments?.openOrder(c.id);
      if (open && payments.orderQuoteProblem(c, open)) {
        out.task = { kind: 'confirm', what: 'el importe acordado' };
        out.reply = 'Déjame revisar el importe acordado antes de enviarte el cobro; te escribo por aquí.';
        out.reason = 'El pedido vigente no respeta la tarifa acordada en el chat.';
      } else if (open) {
        out.reply = copy.orderReminder(open.reference) + payments.linkMessage(open);
        out.stage = 'inscripcion';
        out.reason = 'Ya existía un pedido vigente: se recuerda el enlace de pago.';
        out.sources.push(catalogueSource);
      } else if (opts.simulateAutomaticPayments || payments?.settings(c.brand_id).enabled) {
        out.order = true;
        out.reply = copy.enrollWithOrder(ctx, user?.name);
        out.stage = 'inscripcion';
        out.reason =
          'Solicitud de inscripción con venta activa: se genera un pedido con enlace de pago simulado; un comprobante siempre lo valida una persona.';
        out.sources.push(catalogueSource);
      } else {
        out.paymentImageFileId = paymentImageOf(c.brand_id);
        out.reply = copy.enrollWithAdvisor(ctx, user?.name, { image: Boolean(out.paymentImageFileId) });
        out.stage = 'inscripcion';
        out.task = { kind: 'order' };
        out.reason =
          'Solicitud de inscripción sin cobro automático: ' +
          (out.paymentImageFileId
            ? 'se le mandan los datos para pagar (imagen) y'
            : 'se le dice que llegan los datos para pagar y') +
          ' al equipo le llega un aviso por dentro; nunca se confirma sola.';
        out.sources.push(catalogueSource);
      }
    } else if (intent === 'payment') {
      // «Ya pagué» y «¿ya verificaron?» se contestaron arriba. Aquí: pagar después, factura, meses, varias personas, cuenta, o cómo pagar.
      if (payKind === 'link') {
        // «no me llegó el enlace de pago»: el de su pedido vigente, o el camino para pedirlo
        const open = payments?.openOrder(c.id);
        if (followup === 'payment' && bought) {
          out.reply =
            'Déjame revisar el estado de tu inscripción antes de enviarte un enlace de pago; te escribo por aquí.';
          out.task = { kind: 'confirm', what: 'el estado de su inscripción' };
          out.reason = 'Pidió un enlace de pago con inscripción activa o pago en revisión o confirmado.';
        } else if (open && payments.orderQuoteProblem(c, open)) {
          out.task = { kind: 'confirm', what: 'el importe acordado' };
          out.reply = 'Déjame revisar el importe acordado antes de enviarte el cobro; te escribo por aquí.';
          out.reason = 'El pedido vigente no respeta la tarifa acordada en el chat.';
        } else {
          out.reply = open ? copy.orderReminder(open.reference) + payments.linkMessage(open) : copy.payUntil({ ctx });
          out.reason = open
            ? 'No le llegó el enlace de pago: se le vuelve a mandar el de su pedido ' + open.reference + '.'
            : 'Pide el enlace de pago sin pedido: se le dice cómo pedirlo.';
        }
      } else if (payKind === 'broken' || payKind === 'missing') {
        // «el link para pagar no abre», «nunca me llegó el comprobante»: una persona lo revisa (sin decir que se revisa un pago)
        out.reply = payKind === 'broken' ? copy.payLinkProblem(user?.name) : copy.notArrived(user?.name);
        out.task =
          payKind === 'broken' ? { kind: 'confirm', what: 'su enlace de pago, que no le abre' } : { kind: 'access' };
        out.reason =
          payKind === 'broken'
            ? 'El enlace de pago no le funciona: aviso por dentro al equipo.'
            : 'Algo no le llegó: aviso por dentro al equipo.';
      } else if (
        payKind === 'later' &&
        (laterMethod =
          /\b(puedo|se puede|aceptan|acepta) (pagar |pagarlo |pagarte )?(en|por|con) (oxxo|transferencia|deposito|paypal)\b/.exec(
            said,
          )) &&
        (laterMethodHit = kb.find(
          k =>
            k.topic === 'payment' &&
            new RegExp('\\b' + laterMethod[4] + '\\b').test(normalize(k.answer)) &&
            /\bcomprobante\b/.test(normalize(k.answer)),
        ))
      ) {
        // Pregunta si puede pagar por esa vía (y avisar después): sí, con la respuesta aprobada de formas de pago, que ya
        // dice que mande su comprobante por aquí (antes salía «sin prisa, cuando estés listo»).
        out.reply = '¡Claro! ' + copy.withoutAdvisorOffer(laterMethodHit.answer);
        out.sources.push({
          type: 'knowledge',
          id: laterMethodHit.id,
          revision: laterMethodHit.revision,
          question: laterMethodHit.question,
        });
        out.reason =
          'Pregunta si puede pagar por ' +
          laterMethod[4] +
          ' y avisar después: conocimiento aprobado «' +
          laterMethodHit.question +
          '».';
      } else if (payKind === 'later') {
        const o = payments?.openOrder(c.id);
        out.reply = copy.payLater(user?.name, {
          reference: o?.reference || null,
          until: o ? copy.startText({ starts_at: o.expires_at, timezone: ctx.edition.timezone }) : null,
          hold: /\b(apart\w*|reserv\w*|guard\w*)\b/.test(said),
          canOrder: Boolean(opts.simulateAutomaticPayments || payments?.settings(c.brand_id).enabled),
          ctx,
        });
        out.reason =
          'Avisa que pagará después: acuse sin presionar y el siguiente paso' +
          (o ? ' (pedido ' + o.reference + ' vigente).' : '.') +
          ' No se aparta el lugar: se asegura al confirmarse el pago.';
      } else if (['invoice', 'installments', 'group', 'account'].includes(payKind)) {
        // Sólo una respuesta aprobada que de verdad hable de eso; si no, una persona (nada de inventar factura o meses).
        // «¿Puedo pagar la mitad ahora y la mitad después?» no se parece en palabras a «¿Tienen meses sin intereses o puedo
        // pagar en partes?», pero es la única respuesta aprobada que habla de eso: la contesta (antes pasaba a una persona).
        const re = sales.ANSWERS[payKind],
          about = kb.filter(k => re.test(normalize(k.answer))),
          hit = bestMatch(trigger.text, about, 0.5) || (about.length === 1 ? { entry: about[0], score: 0 } : null);
        if (hit) {
          out.reply = hit.entry.answer;
          out.sources.push({
            type: 'knowledge',
            id: hit.entry.id,
            revision: hit.entry.revision,
            question: hit.entry.question,
          });
          out.reason = 'Conocimiento aprobado «' + hit.entry.question + '».';
        } else {
          // «¿Aceptan tarjeta o sólo depósito? ¿Puedo pagar en 2 partes?»: las formas de pago sí tienen respuesta aprobada;
          // se contestan y sólo lo de partes, factura o varias personas lo ve una persona.
          const methods =
            /\b(tarjeta|tarjetas|deposito|transferencia|oxxo|paypal|efectivo|formas? de pago|como (le )?(pago|hago para pagar))\b/.test(
              said,
            ) &&
            sales.pickByTopic(
              trigger.text,
              kb.filter(k => k.topic === 'payment' && !re.test(normalize(k.answer))),
            )?.entry;
          if (methods)
            out.sources.push({
              type: 'knowledge',
              id: methods.id,
              revision: methods.revision,
              question: methods.question,
            });
          // «¿cuánto cuesta y tienen meses sin intereses?»: el precio del catálogo no se pierde
          out.reply =
            (classifyAll(trigger.text).includes('price') ? copy.priceBody(ctx) + '\n\n' : '') +
            (methods ? methods.answer + '\n\n' : '') +
            copy.paymentAdvisor(payKind, { image: payKind === 'account' && Boolean(paymentImageOf(c.brand_id)) });
          // Los datos para depositar: si la marca tiene su imagen «Datos de pago», se manda y ya; si no, el equipo los manda.
          if (payKind === 'account' && paymentImageOf(c.brand_id)) out.paymentImageFileId = paymentImageOf(c.brand_id);
          else
            out.task =
              payKind === 'group'
                ? { kind: 'group' }
                : {
                    kind: 'confirm',
                    what:
                      {
                        invoice: 'lo de su factura',
                        installments: 'si puede pagar en partes o a meses',
                        account: 'los datos para pagar',
                      }[payKind] || 'una duda de pago',
                  };
          out.reason =
            ({
              invoice: 'Pide factura',
              installments: 'Pregunta por meses o pagos en partes',
              group: 'Quiere pagar por varias personas',
              account: 'Pide los datos de la cuenta',
            }[payKind] || 'Consulta de pago') +
            (out.task
              ? ' y no hay una respuesta aprobada que lo conteste: la IA dice que lo confirma y al equipo le llega un aviso por dentro (no se inventa).'
              : ': se le manda la imagen «Datos de pago» de la marca.');
        }
      } else {
        // «¿Puedo pagar con tarjeta desde Perú?»: si la marca aprobó cómo se paga desde fuera de México, eso contesta
        // (antes salía la respuesta general, con OXXO, que no existe fuera de México).
        // «¿Puedo pagar en dólares?» también es pagar desde fuera (prueba de GlobalVet del 11 dic 2026).
        const abroadPay =
          (countryOf(trigger.text) ||
            /\b(dolares|dolar|usd|euros?|otra moneda|mi moneda|moneda extranjera)\b/.test(said)) &&
          kb.find(k => /\bfuera de mexico\b/.test(normalize(k.answer).toLowerCase()));
        // «¿Cómo pago?», «¿cuáles son las formas de pago?»: la respuesta aprobada de cómo pagar (las formas), no la de pagos en
        // partes ni la de cuánto tardan en validar, que también hablan de pago (prueba de GlobalVet del 11 dic 2026).
        const methodsHit =
          !abroadPay &&
          /\b(como (le )?(pago|pagar|pagaria|se paga|puedo pagar|realizo el pago|hago el pago|hago para pagar|hago el deposito)|formas? de pago|metodos? de pago|opciones de pago|medios de pago|donde (pago|puedo pagar))\b/.test(
            said,
          )
            ? // la de pagos en partes también nombra depósito y OXXO, pero no contesta «¿cómo pago?» (prueba de Bioterra
              // del 15 dic 2026: «¿qué formas de pago aceptan?» recibía «No se puede pagar en partes…»)
              kb.find(
                k =>
                  k.topic === 'payment' &&
                  /\b(como (puedo |se )?pag\w*|(formas?|metodos?|medios?|opciones) de pago)\b/.test(
                    normalize(k.question),
                  ) &&
                  !sales.ANSWERS.installments.test(normalize(k.question)),
              ) ||
              kb.find(
                k =>
                  k.topic === 'payment' &&
                  /\b(deposito|transferencia)\b/.test(normalize(k.answer)) &&
                  /\b(oxxo|paypal|tarjeta)\b/.test(normalize(k.answer)) &&
                  !sales.ANSWERS.installments.test(normalize(k.answer)),
              ) ||
              null
            : null;
        if (abroadPay) {
          out.reply = abroadPay.answer;
          out.sources.push({
            type: 'knowledge',
            id: abroadPay.id,
            revision: abroadPay.revision,
            question: abroadPay.question,
          });
          out.reason = 'Pregunta cómo pagar desde otro país: conocimiento aprobado «' + abroadPay.question + '».';
        } else if (methodsHit) {
          out.reply = copy.withoutAdvisorOffer(methodsHit.answer);
          out.sources.push({
            type: 'knowledge',
            id: methodsHit.id,
            revision: methodsHit.revision,
            question: methodsHit.question,
          });
          out.reason = 'Pregunta cómo pagar: conocimiento aprobado «' + methodsHit.question + '».';
        } else if (!fromKnowledge(0.6)) {
          if (opts.simulateAutomaticPayments || payments?.settings(c.brand_id).enabled)
            out.reply = copy.paymentMethods(ctx);
          else {
            out.reply = copy.paymentWithAdvisor({ image: Boolean(paymentImageOf(c.brand_id)) });
            if (!paymentImageOf(c.brand_id)) out.task = { kind: 'confirm', what: 'los datos para pagar' };
          }
        }
        // «¿Cómo pago?» / «¿dónde deposito?»: si la marca subió su imagen «Datos de pago» (Modo real), acompaña la respuesta
        // (venga del conocimiento aprobado o del texto fijo).
        out.paymentImageFileId = paymentImageOf(c.brand_id);
        out.reason =
          (out.reason ? out.reason + ' ' : '') +
          (out.task
            ? 'Consulta de pago sin respuesta aprobada, venta activa ni imagen «Datos de pago»: aviso por dentro al equipo.'
            : 'Información general de pago.');
      }
    } else if (
      intent === 'price' &&
      !ctx.promotion &&
      /\b(descuentos?|promos?|promocion|promociones|ofertas?|cupon|cupones|precio especial)\b/.test(said)
    ) {
      // «¿Hay descuento?» sin promoción vigente en el catálogo: se dice claro. Para grupos, lo confirma una persona.
      out.sources.push(catalogueSource);
      out.stage = 'interesado';
      const gd = (sales.GROUP.test(said) || /\b(somos|grupo|grupos|juntos|juntas)\b/.test(said)) && groupDiscount();
      if (gd) fromGroupDiscount(gd);
      else if (sales.GROUP.test(said) || /\b(somos|grupo|grupos|juntos|juntas)\b/.test(said)) {
        out.reply = copy.paymentAdvisor('discount');
        out.task = { kind: 'confirm', what: 'si hay precio para grupo' };
        out.reason =
          'Pide descuento para un grupo y el catálogo no tiene promoción vigente: la IA dice que lo revisa y avisa por dentro al equipo.';
      } else {
        out.prepared = catalogue.prepare(c, { kind: 'price' });
        // sin «escribe Quiero inscribirme» a quien ya pagó; y si la marca tiene cupones que el cliente puede escribir en la
        // página de pago, no se niega que haya descuento
        const coupons = Boolean(
          db
            .prepare(
              "SELECT 1 FROM coupons WHERE brand_id=? AND customer_entry=1 AND status='active' AND (course_id IS NULL OR course_id=?) AND (edition_id IS NULL OR edition_id=?) AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>=?) LIMIT 1",
            )
            .get(c.brand_id, c.course_id, ctx.edition.id, now(), now()),
        );
        out.reply = copy.noPromotion(ctx, { enrolled: bought, coupons });
        out.reason =
          'Pregunta por descuentos: el catálogo no tiene promoción vigente para esta apertura y se dice claro.';
      }
    } else if (
      intent === 'price' &&
      /\b(certificados?|constancias?|diplomas?)\b/.test(said) &&
      !/\b(curso|clases?|inscripcion|inscribirme)\b/.test(said) &&
      (certIncluded = kb.find(
        k => /\bincluye\b/.test(normalize(k.question)) && /\bcertificad/.test(normalize(k.answer)),
      ))
    ) {
      // «¿El certificado tiene costo?»: no es el precio del curso; va incluido según lo aprobado de qué incluye el curso
      // (antes salía sólo el precio, prueba de GlobalVet del 11 dic 2026).
      out.reply = copy.certificateIncluded(ctx, certIncluded.answer);
      out.stage = 'interesado';
      out.sources.push(catalogueSource, {
        type: 'knowledge',
        id: certIncluded.id,
        revision: certIncluded.revision,
        question: certIncluded.question,
      });
      withSteps('Temario', 'Fechas');
      out.reason =
        'Pregunta si el certificado tiene costo: va incluido en el precio del catálogo, según la respuesta aprobada «' +
        certIncluded.question +
        '».';
    } else if (intent === 'price') {
      const repeat = followup === 'repeat_price';
      out.prepared = catalogue.prepare(c, { kind: 'price', flyer: !repeat && withFlyer() });
      out.reply = repeat ? copy.repeatPrice(ctx) : copy.price(ctx);
      out.stage = 'interesado';
      out.sources.push(catalogueSource);
      withSteps('Temario', 'Fechas');
      out.reason = 'Precio y promoción vigentes consultados en el catálogo al responder.';
      if (/\b(dolares|dolar|usd|euros?|otra moneda|mi moneda|moneda extranjera)\b/.test(said)) {
        // «¿Cuánto cuesta en dólares?»: antes repetía el precio en pesos como si no hubiera preguntado (ronda 11 del 11 dic
        // 2026); se dice en qué moneda está y, si la marca lo aprobó, cómo se paga desde fuera de México.
        const abroadEntry = kb.find(k => /\bfuera de mexico\b/.test(normalize(k.answer)));
        const abroadLine = abroadEntry
          ? String(abroadEntry.answer)
              .split(/(?<=[.!?])\s+/)
              .find(x => /\bfuera de mexico\b/.test(normalize(x)))
          : '';
        out.reply = beforeClose(out.reply, copy.currencyNote(ctx, abroadLine || ''));
        if (abroadLine)
          out.sources.push({
            type: 'knowledge',
            id: abroadEntry.id,
            revision: abroadEntry.revision,
            question: abroadEntry.question,
          });
        out.reason +=
          ' Pregunta en otra moneda: se dice en cuál está' + (abroadLine ? ' y cómo se paga desde fuera.' : '.');
      }
    } else if (intent === 'syllabus' && sales.placeholderSyllabus(ctx.course.syllabus)) {
      // El temario del Catálogo todavía es de relleno («Por completar por el equipo…»): no se le manda al cliente (antes
      // le llegaba tal cual, prueba de Bioterra del 15 dic 2026); al equipo le llega el aviso de cargar el temario real.
      out.reply = copy.syllabus(ctx);
      out.task = { kind: 'confirm', what: 'el temario del curso (en el Catálogo sigue de relleno)' };
      out.sources.push(catalogueSource);
      withSteps('Precio', 'Fechas');
      out.reason =
        'Pidió el temario y el del Catálogo es de relleno: no se manda; se le dice que llega por aquí y al equipo le llega el aviso por dentro.';
    } else if (intent === 'syllabus') {
      out.prepared = catalogue.prepare(c, { kind: 'syllabus', flyer: withFlyer() });
      out.reply = copy.syllabus(ctx);
      out.sources.push(catalogueSource);
      withSteps('Precio', 'Fechas');
      out.reason = 'Temario del curso en el catálogo.';
    } else if (
      intent === 'schedule' &&
      sales.NOTIFY.test(said) &&
      /\b(siguiente|proxima|otra|vuelv\w*|abrir|abran)\b/.test(said)
    ) {
      // «Avísame de la siguiente»: se le anota y al equipo le llega la tarea de avisarle (el asistente no abre fechas solo).
      out.reply = copy.notifyNext(ctx, user?.name);
      out.task = { kind: 'notify' };
      out.sources.push(catalogueSource);
      out.reason = 'Pide que le avisen de la siguiente fecha: se le anota y al equipo le llega la tarea por dentro.';
    } else if (
      intent === 'schedule' &&
      sales.DEADLINE.test(said) &&
      /\b(promo|promos|promocion|promociones|oferta|descuento)\b/.test(said)
    ) {
      // «¿Hasta cuándo es la promoción?»: el fin de la promoción vigente del catálogo, o que no hay.
      out.reply = copy.promoUntil(ctx);
      out.stage = 'interesado';
      out.sources.push(catalogueSource);
      out.reason = ctx.promotion
        ? 'Pregunta hasta cuándo dura la promoción: su vigencia en el catálogo.'
        : 'Pregunta hasta cuándo dura la promoción: el catálogo no tiene promoción vigente y se dice claro.';
    } else if (intent === 'schedule' && sales.DEADLINE.test(said) && /\bpag\w*/.test(said)) {
      // «¿Cuál es el último día para pagar?»: la vigencia de su pedido si lo hay.
      const o = c.id === 'simulacion' ? null : payments?.openOrder(c.id);
      out.reply = copy.payUntil(
        o
          ? {
              reference: o.reference,
              ctx,
              until: copy.startText({ starts_at: o.expires_at, timezone: ctx.edition.timezone }),
            }
          : { ctx },
      );
      out.reason = o
        ? 'Pregunta el último día para pagar: la vigencia de su pedido ' + o.reference + '.'
        : 'Pregunta el último día para pagar sin pedido: el enlace de pago llega con su vigencia al inscribirse.';
    } else if (intent === 'schedule' && (sales.NEXT.test(said) || sales.DEADLINE.test(said))) {
      out.prepared = catalogue.prepare(c, { kind: 'schedule' });
      out.reply = sales.NEXT.test(said) ? copy.nextEdition(ctx) : copy.deadline(ctx);
      out.sources.push(catalogueSource);
      out.reason = sales.NEXT.test(said)
        ? 'Pregunta por otra fecha: la apertura vigente del catálogo y la opción de preguntar a una persona.'
        : 'Pregunta hasta cuándo puede inscribirse: fecha de inicio del catálogo; no se crea un pedido sin que lo pida.';
    } else if (
      intent === 'schedule' &&
      /\b(quien|docente|docentes|profesor\w*|maestr[oa]s?|instructor\w*|ponentes?|expositor\w*|doctor\w*)\b/.test(
        said,
      ) &&
      !/\b(fecha|fechas|horario|horarios|cuando|hora|dias?|empieza|inicia)\b/.test(said)
    ) {
      // «¿Quién da el curso?»: el docente primero, no la ficha de fechas con el nombre perdido en medio.
      out.reply = copy.teacher(ctx);
      out.sources.push(catalogueSource);
      out.reason = 'Pregunta quién imparte el curso: el docente de la apertura en el catálogo.';
    } else if (intent === 'schedule') {
      out.prepared = catalogue.prepare(c, { kind: 'schedule', flyer: withFlyer() });
      out.reply = copy.schedule(ctx);
      out.sources.push(catalogueSource);
      withSteps('Precio', 'Temario');
      out.reason = 'Fecha, horario y docente de la edición en el catálogo.';
    } else if (intent === 'certificate' && sales.isValidity(said)) {
      // Validez oficial, SEP, cédula, valor curricular: sólo lo que consta. Una respuesta aprobada que hable de eso a propósito gana.
      const own = kb.filter(k => sales.VALIDITY_ENTRY.test(normalize([k.question, ...(k.variants || [])].join(' '))));
      const hit = bestMatch(trigger.text, own, 0.3);
      if (hit) {
        out.reply = hit.entry.answer;
        out.sources.push({
          type: 'knowledge',
          id: hit.entry.id,
          revision: hit.entry.revision,
          question: hit.entry.question,
        });
        out.reason = 'Conocimiento aprobado sobre la validez «' + hit.entry.question + '».';
      } else {
        out.reply = copy.validity(ctx, issuerOf(c.brand_id));
        out.reason =
          'Pregunta por la validez oficial del certificado: se dice lo que consta (digital, emisor, folio y QR) y nunca se afirma una validez oficial.';
      }
    } else if (intent === 'duration' && classDuration) {
      out.reply = classDuration.reply;
      if (classDuration.task) out.task = classDuration.task;
      out.skillDecision = classDuration.trace;
      if (!out.task) out.sources.push(classSource);
      if (!out.task && durationKnown) {
        out.prepared = catalogue.prepare(c, { kind: 'schedule', flyer: withFlyer() });
        withSteps('Precio', 'Temario');
        if (classDuration.entry) {
          out.reply += '\n\n' + copy.duration(ctx, sessions);
          out.sources.push(catalogueSource);
        }
      }
      out.reason = out.task
        ? 'Falta una duración inequívoca por clase: aviso por dentro al equipo.'
        : classDuration.entry
          ? 'Duración por clase del conocimiento aprobado.'
          : 'Duración de cada clase según las sesiones de la edición.';
    } else if (intent === 'duration' && durationKnown) {
      // Una respuesta aprobada que se parezca mucho a la pregunta («¿cuánto dura cada clase?») añade lo suyo antes del
      // calendario; sus frases que remiten a la ficha sobran, porque la ficha va debajo. La de «dime qué edición» no añade nada.
      // Con el horario de la apertura cargado (cada sesión con su duración) lo dice ese horario: «En total son 8 horas: 4
      // sesiones de 2 horas». Una respuesta aprobada general («cada sesión dura una hora») no va encima, porque la duración
      // depende del curso (el dueño, 11 dic 2026).
      const total = copy.totalHours(ctx);
      const own = total
          ? null
          : sales.pickSpecific(
              trigger.text,
              kb.filter(k => k.topic === 'duration'),
            ),
        facts = sales.durationFacts(own?.entry);
      out.prepared = catalogue.prepare(c, { kind: 'schedule', flyer: withFlyer() });
      out.reply = (total ? total + '\n\n' : facts ? facts + '\n\n' : '') + copy.duration(ctx, sessions);
      out.sources.push(catalogueSource);
      withSteps('Precio', 'Temario');
      if (facts)
        out.sources.push({
          type: 'knowledge',
          id: own.entry.id,
          revision: own.entry.revision,
          question: own.entry.question,
        });
      out.reason = facts
        ? 'Conocimiento aprobado «' +
          own.entry.question +
          '» y, debajo, el calendario de la apertura de esta conversación (inicio, fin y sesiones del catálogo).'
        : 'Duración con el calendario de la apertura de esta conversación (inicio, fin y sesiones del catálogo).';
    } else if (intent === 'objection' && sales.TIME_OBJECTION.test(said)) {
      // la respuesta aprobada sobre grabaciones que más se parece a lo que dijo («salgo tarde del trabajo» antes que la general)
      const recorded = kb.filter(k => k.topic === 'recording' || /\bgrabad/.test(normalize(k.answer)));
      const rec = bestMatch(trigger.text, recorded, 0.3)?.entry || kb.find(k => k.topic === 'recording');
      out.hot = 'time';
      out.reply = copy.timeObjection({ ...ctx, alerted: hotWill() }, rec?.answer || '', sessions);
      out.sources.push(catalogueSource);
      if (rec) out.sources.push({ type: 'knowledge', id: rec.id, revision: rec.revision, question: rec.question });
      out.reason =
        'No le acomoda el horario: se le dice lo que el conocimiento aprobado dice de la grabación, el calendario real de la apertura (inicio, fin y sesiones del catálogo) y cómo preguntar por otra fecha.';
    } else if (intent === 'greeting' || (fresh && !asks && !DIRECT_INTENTS.includes(intent))) welcome();
    else if (keptCourse) {
      out.intent = 'menu';
      options('Perfecto, seguimos con ' + keptCourse + '. ¿Qué te gustaría saber?');
      out.sources.push(catalogueSource);
      out.reason = 'Ratificó el curso actual sin pedir inscripción ni cambiar la tarifa.';
    } else if (intent === 'thanks') {
      const done = c.id !== 'simulacion' && (enrolledHere(c) || lastOrder(c)?.status === 'review');
      out.reply = done
        ? copy.thanksEnrolled(user?.name)
        : prev?.intent === 'thanks'
          ? copy.thanksAgain
          : copy.thanks(user?.name, ctx);
      out.reason = 'Agradecimiento o cierre.' + (done ? ' Ya pagó: no se le ofrece inscribirse otra vez.' : '');
    } else if (intent === 'affirm') {
      options(copy.affirm(ctx));
      out.reason = 'Dijo que sí sin una pregunta pendiente: se le ofrecen las opciones.';
    } else if (intent === 'decline') {
      out.reply = copy.decline(user?.name);
      out.reason = 'Dijo que no o que ya no le interesa: se despide sin insistir.';
    } else if (intent === 'later' && sales.THINKING.test(said)) {
      // «Lo pienso», «lo consulto», «te aviso»: sin presionar, con lo que sí es cierto hoy en el catálogo (promoción vigente,
      // pocos lugares o el inicio con las inscripciones abiertas). Nada que no salga del estado real.
      out.hot = 'thinking';
      out.reply = copy.thinking(ctx, user?.name, { seats: ctx.edition.available_seats });
      out.sources.push(catalogueSource);
      out.reason =
        'Quiere pensarlo: se le deja la puerta abierta con lo que el catálogo dice hoy (promoción vigente y hasta cuándo, lugares o inicio), sin descuentos ni presión.';
    } else if (intent === 'after_pay') {
      // «Cuando pague, ¿me mandan los accesos?»: se contesta lo que preguntó (qué pasa después de pagar) y el siguiente paso.
      if (c.id !== 'simulacion' && enrolledHere(c)) {
        out.reply = copy.alreadyEnrolled(ctx, { advisor: true });
        out.reason =
          'Pregunta qué pasa después de pagar y ya está inscrito en este curso: se le dice que su inscripción está activa.';
      } else {
        out.reply = copy.afterPay(ctx, user?.name);
        out.stage = 'interesado';
        out.reason =
          'Pregunta qué pasa después de pagar (todavía no paga): los accesos llegan por aquí cuando una persona valida el pago, con el inicio del catálogo.';
      }
      out.sources.push(catalogueSource);
    } else if (intent === 'recap') {
      // «¿Cómo quedamos?»: en qué va la plática según lo que ya existe (inscripción, pedido, o la información que se le dio).
      const open = c.id === 'simulacion' ? null : payments?.openOrder(c.id);
      const state =
        c.id !== 'simulacion' && enrolledHere(c)
          ? 'enrolled'
          : open?.status === 'review'
            ? 'review'
            : open
              ? 'order'
              : 'info';
      out.reply = copy.recap(ctx, user?.name, { state, reference: open?.reference || null });
      out.sources.push(catalogueSource);
      out.reason =
        'Pregunta en qué quedaron: ' +
        {
          enrolled: 'su inscripción está activa',
          review: 'su comprobante está en revisión',
          order: 'tiene un pedido por pagar',
          info: 'se le recuerda el curso que vio y el siguiente paso',
        }[state] +
        ' (sin mandar otra vez la ficha).';
    } else if (intent === 'later') {
      out.reply = copy.later(user?.name, ctx);
      out.reason = 'Pidió tiempo o avisará después: se le deja la puerta abierta.';
    } else if (intent === 'bye') {
      out.reply = copy.bye(user?.name, ctx);
      out.reason = 'Despedida.';
    } else if (intent === 'help' && sales.JOBS.test(said)) {
      out.reply = copy.jobs(ctx);
      out.reason =
        'Busca trabajo o colaborar, no un curso: se le dice con amabilidad que este chat es de inscripciones.';
    } else if (intent === 'help') {
      options(copy.help(ctx), SELL);
      out.reason =
        'Llamó la atención o dijo que no entendió: se le ofrecen las opciones; no cuenta como pregunta sin respuesta.';
    } else if (intent === 'menu') {
      options(flow ? flows.render(flow.steps[0].text, flowValues()) : copy.menu(ctx));
      out.reason = 'Pidió ver las opciones.';
    } else if (
      intent === 'identity' &&
      /^(?:me atiende|me contesta) (?:una persona(?: real)?|un humano)(?: por favor)?$/.test(said)
    ) {
      out.reply =
        'Ahora te responde el asistente automático de ' +
        ctx.brand.name +
        '. ¿Quieres que te pase con una persona del equipo?';
      out.sources.push({ type: 'template', kind: 'offer_human' });
      out.noFlow = true;
      out.reason = 'Puede estar preguntando quién responde o solicitando atención humana. Se confirma antes del pase.';
    } else if (intent === 'identity') {
      options(copy.identity(ctx), SELL);
      out.reason = 'Preguntó con quién habla: se le dice que es el asistente automático y en qué le ayuda.';
    } else if (intent === 'seats') {
      // Sin lugares disponibles anotados pero con el tamaño del grupo: «el grupo es de 40 lugares, cupo limitado».
      const e = ctx.edition;
      out.reply =
        (e.available_seats === null || e.available_seats === undefined) && e.capacity > 0
          ? copy.seatsCapacity(ctx)
          : copy.seats(ctx);
      out.sources.push(catalogueSource);
      out.reason = 'Cupo de la edición consultado en el catálogo al responder.';
    } else if (intent === 'courses' && recommendation()) {
      /* recomendación con el catálogo: respondida */
    } else if (intent === 'courses' && !notMine) {
      out.reply =
        routed?.multi && routed.list.length > 1
          ? copy.courseMenu(
              ctx,
              routed.list.map(k => k.title),
            )
          : copy.courses(ctx, otherCourses(c));
      out.sources.push(catalogueSource);
      out.reason = 'Otros cursos activos de la marca, consultados en el catálogo.';
    } else if (intent === 'objection') {
      // «Está caro, ¿tienen descuento?» sin decir que estudia: la tarifa de estudiante o de exalumno no es para esta persona
      // (quien sí lo dice ya va por el camino del precio con su perfil, arriba).
      const byProfile = e => {
        const entry = { ...e, variants: e.variants || [] };
        return matchesDiscountPolicy(entry, 'estudiante') || matchesDiscountPolicy(entry, 'exalumno');
      };
      out.hot = 'price';
      if (!fromKnowledge(0.6, byProfile)) {
        // Con argumentos reales: lo que incluye ese precio (sesiones, modalidad y fechas del catálogo) y, si la marca la tiene,
        // su respuesta aprobada de pago en partes, tal cual. Nunca otro precio.
        const inst = sales.installments(kb);
        out.reply = copy.objection({ ...ctx, alerted: hotWill() }, { sessions, installments: inst?.answer || '' });
        out.sources.push(catalogueSource);
        if (inst)
          out.sources.push({ type: 'knowledge', id: inst.id, revision: inst.revision, question: inst.question });
        out.reason =
          'Le parece caro: precio vigente del catálogo y lo que incluye (sesiones, modalidad y fechas)' +
          (inst ? ', con la respuesta aprobada de pago en partes «' + inst.question + '»' : '') +
          ' y la invitación a inscribirse; no se ofrecen descuentos.';
      }
    } else if (
      ['recording', 'modality', 'unknown'].includes(intent) &&
      /\ben vivo\b/.test(said) &&
      /\b(grabad[oa]s?|grabacion|grabaciones)\b/.test(said) &&
      (liveOrRecorded = liveAndRecording())
    ) {
      // «¿El curso es en vivo o grabado?»: las dos cosas, con lo aprobado de modalidad y de grabación (antes la IA redactaba
      // con una respuesta que no tenía que ver, prueba de GlobalVet del 11 dic 2026)
      // la pregunta es «¿esto o aquello?»: el «Sí.» suelto con que empiezan esas respuestas no contesta nada
      out.reply = liveOrRecorded.map(k => k.answer.replace(/^(sí|si)[.,!]\s+/i, '')).join('\n\n');
      for (const k of liveOrRecorded)
        out.sources.push({ type: 'knowledge', id: k.id, revision: k.revision, question: k.question });
      out.reason =
        'Pregunta si es en vivo o grabado: ' + liveOrRecorded.map(k => '«' + k.question + '»').join(' y ') + '.';
    } else if (
      ['requirements', 'modality', 'unknown'].includes(intent) &&
      /\b(celular|cel|telefono|movil|tablet|tableta|ipad|computadora|compu|laptop|pc)\b/.test(said) &&
      (deviceHit = kb.find(
        k => ['requirements', 'modality'].includes(k.topic) && /\b(celular|telefono)\b/.test(normalize(k.question)),
      ))
    ) {
      // «¿Necesito computadora o puedo desde el cel?»: la respuesta aprobada de desde qué aparato se toma (antes «cel» no
      // se parecía a «celular» y salía la de requisitos o la redactaba la IA; prueba de GlobalVet, 11 dic 2026)
      out.reply = deviceHit.answer;
      out.sources.push({
        type: 'knowledge',
        id: deviceHit.id,
        revision: deviceHit.revision,
        question: deviceHit.question,
      });
      out.reason = 'Pregunta desde qué aparato puede tomarlo: respuesta aprobada «' + deviceHit.question + '».';
    } else if (['unknown', 'requirements'].includes(intent) && (suitsEntry = suitsProfile())) {
      // «Soy auxiliar en una estética canina, ¿me sirve?»: la ficha del curso dice para quién es y lo nombra; eso contesta
      // (antes salía la general «cuéntame a qué te dedicas» aunque ya lo había dicho).
      out.reply = suitsEntry.answer;
      out.sources.push({
        type: 'knowledge',
        id: suitsEntry.id,
        revision: suitsEntry.revision,
        question: suitsEntry.question,
      });
      out.reason =
        (AUDIENCE_ASK.test(said)
          ? 'Pregunta para quién es el curso: la ficha de este curso («'
          : 'Dice a qué se dedica y pregunta si le sirve: la ficha de este curso («') +
        suitsEntry.question +
        '») nombra su perfil.';
    } else if (fromKnowledge(0.5, null, { deferWeak: true })) {
      // «¿A qué hora son las clases? ¿Y si no puedo entrar a una?»: la situación la contesta el conocimiento, pero la otra
      // pregunta del mismo mensaje (horario o temario) también merece su dato del catálogo, no quedarse sin contestar.
      const beside = situational && !out.handoff && besideSituation(trigger.text);
      if (beside) {
        out.reply = copy.several([beside === 'syllabus' ? copy.syllabusBody(ctx) : copy.scheduleBody(ctx), out.reply], {
          price: false,
          ctx,
        });
        out.prepared = catalogue.prepare(c, { kind: beside });
        out.sources.push(catalogueSource);
        out.reason +=
          ' Más ' +
          (beside === 'syllabus' ? 'el temario' : 'las fechas y el horario') +
          ' del catálogo, que también preguntó.';
      }
    } else {
      // A la IA sólo se le manda lo relevante (BM25 + sinónimos del negocio), no todo el conocimiento (server/retrieval.mjs)
      const prior = priorTurns(db, c, trigger, { changed: Boolean(routed?.course) });
      const context = replyContext(prior, trigger.text);
      const sourcesForAi = distinctKnowledge(kb);
      const direct = rankKnowledge(trigger.text, sourcesForAi, { k: TOP_K });
      // Si la pregunta ya tiene fuentes, el historial no debe desplazarlas.
      let picked =
        direct.sent || !context.extraQuery
          ? direct
          : rankKnowledge(trigger.text, sourcesForAi, { k: TOP_K, extraQuery: context.extraQuery });
      // Con pocas respuestas aprobadas (TOP_K o menos) y ninguna parecida, una PREGUNTA real (con signo o de 6 palabras o
      // más) sí va a la IA: el ahorro sale de las reglas (saludos, cortesías, pagos, posventa…), no de dejar sin IA una
      // pregunta. Se manda el conocimiento chico que cabe, con entradas completas, porque el validador exige una fuente aprobada:
      // sin ninguna, cualquier borrador se descartaría y la llamada se pagaría para nada. Un mensaje corto que no es
      // pregunta no llega a la IA.
      if (!picked.sent && !picked.truncated && kb.length && kb.length <= TOP_K && looksLikeQuestion(trigger.text)) {
        const limited = fitKnowledge(sourcesForAi.map((entry, i) => ({ entry, score: 0, i })));
        picked = {
          selected: limited.items,
          considered: kb.length,
          sent: limited.items.length,
          truncated: limited.truncated,
          mode: 'pocas-pregunta',
        };
      }
      out.knowledge = picked.selected.map(x => ({
        id: x.entry.id,
        revision: x.entry.revision,
        question: x.entry.question,
        answer: x.entry.answer,
        score: x.score,
      }));
      out.retrieval = {
        considered: kb.length,
        sent: picked.sent,
        mode: picked.mode,
        truncated: picked.truncated,
      };
      out.needsProvider = Boolean(s.provider_enabled) && picked.sent > 0;
      if (out.needsProvider) {
        out.providerContext = { history: context.history, summary: context.summary };
        if (c.id !== 'simulacion' && !routed?.pending) {
          const saidHere = [
            ...prior
              .filter(m => m.role === 'customer')
              .slice(0, 29)
              .reverse()
              .map(m => m.text),
            trigger.text,
          ];
          out.memory = customerMemory(db, c, { now, courses: brandList(), saidHere }).text;
        }
      }
      out.reply = copy.fallback(ctx);
      if (!flow) {
        out.buttons = SELL;
        out.keepButtons = true;
      }
      out.reason =
        'Sin intención reconocida ni conocimiento parecido.' +
        (s.provider_enabled && kb.length
          ? picked.sent
            ? ' Contexto para la IA: ' + picked.sent + ' de ' + picked.considered + ' entradas.'
            : ' Ninguna entrada del conocimiento se parece a la pregunta: no se consultó a la IA.'
          : '');
      if (weak) {
        // Una respuesta aprobada se parece, pero no lo bastante para mandarla tal cual («¿la constancia es física o
        // digital?» se llevaba la de la grabación). La IA redacta con esa fuente (y las demás parecidas) y se valida como
        // siempre; si no puede, sale esa respuesta, sin un «Sí.» o «No.» suelto que conteste otra pregunta.
        const k = weak.entry;
        if (!out.knowledge.some(x => x.id === k.id))
          out.knowledge.unshift({
            id: k.id,
            revision: k.revision,
            question: k.question,
            answer: k.answer,
            score: weak.score,
          });
        out.needsProvider = true;
        out.providerContext ||= { history: context.history, summary: context.summary };
        out.reply = softenYesNo(k.answer);
        out.sources.push({ type: 'knowledge', id: k.id, revision: k.revision, question: k.question });
        if (k.topic === 'payment') out.paymentImageFileId = paymentImageOf(c.brand_id);
        out.buttons = null;
        out.keepButtons = false;
        out.reason =
          'Conocimiento aprobado «' +
          k.question +
          '» (parecido ' +
          Math.round(weak.score * 100) +
          '%): no se parece lo bastante para mandarlo tal cual; la IA redacta con esa fuente y, si no puede, sale esa respuesta.';
      } else if (fresh) {
        // «Me equivoqué de curso, quería el de dermatología»: cambiar de curso no es una pregunta; va la ficha del curso
        // nuevo sin consultar a la IA (ronda 11 del 11 dic 2026).
        // Sólo cuando el mensaje únicamente cambia de curso: si además pregunta algo («vivo en Colombia, ¿puedo tomar el
        // de…?»), la IA sí la contesta con el curso elegido.
        if (
          routed?.course &&
          !/\?/.test(trigger.text) &&
          /\b(me equivoque|equivocad\w*|en realidad|yo queria|queria (el|la)|mejor (el|la)|no era (ese|este|esa|esta)|cambiar(me)? (a|al|de curso)|el que (queria|busco|me interesa))\b/.test(
            said,
          )
        )
          out.needsProvider = false;
        welcome();
        if (out.needsProvider) {
          out.prepared = null;
          if (!flow) out.buttons = null;
        }
        out.reason =
          'Primer mensaje sin respuesta en el conocimiento: bienvenida con la ficha vigente del curso.' +
          (out.needsProvider ? ' Si el proveedor de IA responde con fuentes aprobadas, se usa su respuesta.' : '');
      }
      // Sin respuesta, en tres escalones en lugar de pasar a una persona de golpe:
      //  1) opciones para tocar (precio, fechas, asesor);  2) al llegar al máximo de la marca, se PREGUNTA si quiere una persona;
      //  3) si después de eso tampoco hay respuesta, entonces sí se pasa. Si la IA contesta bien, nada de esto se aplica (commit()).
      // Con una respuesta aprobada de respaldo (weak) no es una pregunta sin respuesta.
      const streak = unknownStreak(c.id) + 1,
        level = weak ? null : streak >= s.max_unknown ? 'offer' : 'options';
      out.miss = level;
      out.ifAnswered = level
        ? {
            buttons: fresh ? out.buttons : null,
            keepButtons: fresh ? Boolean(out.keepButtons) : false,
            flow: fresh ? out.flow || null : null,
          }
        : null;
      // La IA siempre vende (docs/PLAN_IA_SIEMPRE_VENDE.md): al llegar al máximo de la marca no se ofrece ni se pasa a una
      // persona; se le pide decirlo con otras palabras, con opciones para tocar, y al equipo le llega un aviso por dentro.
      if (level === 'offer') {
        out.reply = copy.stuck(ctx);
        out.prepared = null;
        out.buttons = SELL;
        out.keepButtons = true;
        out.flow = null;
        out.task = { kind: 'stuck' };
        out.sources = [{ type: 'template', kind: 'stuck' }];
        out.reason +=
          ' Van ' +
          streak +
          ' respuestas seguidas sin contestar (máximo de la marca: ' +
          s.max_unknown +
          '): se le pide decirlo con otras palabras y al equipo le llega un aviso por dentro.';
      }
    }
    // Dos preguntas en un mensaje y una no es del catálogo («¿qué incluye el curso? ¿dan material?»): la del catálogo ya se
    // contestó; la otra, si una respuesta aprobada la contesta, va debajo. Antes se quedaba sin contestar (GlobalVet, 9 dic 2026).
    if (
      out.reply &&
      !answeredSeveral &&
      !answeredGroup &&
      !out.handoff &&
      !out.task &&
      !out.order &&
      !out.needsProvider &&
      !out.miss &&
      ['price', 'schedule', 'syllabus', 'duration'].includes(out.intent)
    ) {
      const used = new Set(out.sources.filter(x => x.type === 'knowledge').map(x => x.id));
      const parts = String(trigger.text)
        .split(/[?¿\n;]|,|\s+y\s+/i)
        .map(x => x.trim())
        .filter(x => normalize(x).split(' ').filter(Boolean).length >= 2);
      for (const part of parts.length >= 2 ? parts : []) {
        const own = classify(part).intent;
        if (own === out.intent || (own !== 'unknown' && !TOPIC_INTENTS.includes(own))) continue;
        // «soy estudiante, ¿tienen descuento?»: «soy estudiante» cuenta quién es, no pregunta nada; no se le pega otra
        // respuesta (antes salía también «¿Puedo tomarlo si soy estudiante…?», prueba de GlobalVet del 11 dic 2026).
        const piece = normalize(part);
        if (
          /^(no )?(soy|somos|estoy|estudio|trabajo|tengo|vivo)\b/.test(piece) &&
          !/\b(puedo|puede|podria|sirve|aplica|hay|es para|cuanto|cuando|como|que|cual|donde|tienen|dan)\b/.test(piece)
        )
          continue;
        // «ya me inscribí, ¿cuándo empieza?»: «ya me inscribí» cuenta lo que hizo; no se le pega el descuento de grupo
        if (/^ya (me )?(inscribi|registre|apunte|anote)\b/.test(piece) && words(piece) <= 4) continue;
        // La parte tiene que parecerse a la PREGUNTA aprobada, no sólo a una de sus variantes: «¿qué experiencia tiene?» (del
        // docente) se llevaba «¿Es nivel básico o avanzado?» por una variante (prueba de GlobalVet, 10 dic 2026).
        const hit = bestMatch(
          part,
          // nunca se pega una respuesta que ofrece un asesor si la persona no lo pidió (docs/PLAN_IA_SIEMPRE_VENDE.md)
          kb.filter(
            k =>
              !used.has(k.id) &&
              !/\b(asesor|te paso con)\b/.test(normalize(k.answer)) &&
              similarity(part, { question: k.question, topic: k.topic }) >= 0.5,
          ),
          0.5,
        );
        if (!hit) continue;
        out.reply = beforeClose(
          out.reply,
          withoutGiven(hit.score < FIT ? softenYesNo(hit.entry.answer) : hit.entry.answer, [out.intent]),
        );
        out.sources.push({
          type: 'knowledge',
          id: hit.entry.id,
          revision: hit.entry.revision,
          question: hit.entry.question,
        });
        out.reason += ' También preguntó «' + part + '»: respuesta aprobada «' + hit.entry.question + '».';
        break;
      }
    }
    // Dijo de qué país escribe: que sí puede (es en línea) y a qué hora empieza para él, con la fecha del catálogo.
    const country = countryOf(trigger.text);
    if (
      country &&
      out.reply &&
      ctx.course &&
      !out.handoff &&
      !out.order &&
      !out.miss &&
      !out.interactive &&
      !normalize(out.reply).includes(normalize(country[0])) &&
      // ya se le dijo la hora en su país en esta conversación: no se repite en cada respuesta
      !db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind!='customer' AND instr(text,?)>0 LIMIT 1",
        )
        .get(c.id, '(hora de ' + country[0] + ')')
    ) {
      out.reply = beforeClose(out.reply, copy.abroad(ctx, country));
      out.reason +=
        ' Escribe desde ' + country[0] + ': puede tomarlo en línea y se le dice la hora de inicio en su país.';
    }
    if (out.mode === 'templates' && out.needsProvider) {
      out.needsProvider = false;
      out.reason += ' (El proveedor de IA sólo se usa en modo autónomo.)';
    }
    // Nadie lo entendió (ni las reglas ni el conocimiento): antes de ofrecer opciones o una persona, la IA LEE el mensaje
    // y dice qué quiso decir; con eso se vuelve a armar la respuesta (reread). docs/PLAN_IA_LEE_EL_MENSAJE.md
    if (
      out.miss &&
      intent === 'unknown' &&
      !out.needsProvider &&
      s.provider_enabled &&
      ['autonomous', 'suggest'].includes(out.mode) &&
      !opts?.reread &&
      !routed?.course &&
      readable(trigger.text) &&
      READ_CAP > 0 &&
      recentReads(c.id) < READ_CAP
    )
      out.needsReader = true;
    const flowStep = o => {
      if (!flow || o.miss === 'offer' || o.noFlow) return; // «dímelo con otras palabras» lleva sus propios botones y no mueve el recorrido
      if (o.handoff || forced === 'enroll' || forced === 'human' || intent === 'opt_out') {
        o.flow = { end: true };
        o.buttons = null;
        o.keepButtons = false;
      } // pasa a una persona, se inscribe o pide la baja: el recorrido termina y ya no se ofrece el menú
      else if (forced) {
        menu(pressed.step, o);
        o.reason += ' Opción «' + pressed.label + '» del flujo de bienvenida: el menú sigue a la vista.';
      } else if (!o.flow && fresh && !o.order)
        menu(flow.steps[0], o); // su primer mensaje fue una pregunta concreta: se contesta y se le ofrece el menú
      else if (o.flow && !pressed) o.reason += ' Flujo de bienvenida de la marca.';
      else if (!o.flow && !pressed && flows.running(c.id)) o.flow = { miss: true }; // escribió otra cosa: contesta el motor; el menú vale una vez más
    };
    // Lo que acompaña a la respuesta si la IA sí contesta: sin «dímelo con otras palabras», sin aviso al equipo y sin botones de «no la tengo».
    if (out.miss) {
      if (out.needsProvider) {
        const a = { ...out.ifAnswered, handoff: false, order: false, reason: '' };
        flowStep(a);
        out.ifAnswered = { buttons: a.buttons || null, keepButtons: Boolean(a.keepButtons), flow: a.flow || null };
      } else out.ifAnswered = null;
    }
    flowStep(out);
    if (
      discountGroup === 'estudiante' &&
      out.skillDecision?.skill === 'tarifa_por_perfil' &&
      out.skillDecision.reason !== 'cambio_de_curso'
    )
      out.sources.push({ type: 'student_rate_request', studentRateCourse: course.id });
    // Membresía de la marca (docs/PLAN_MEMBRESIA.md): al final de una respuesta que SÍ contestó, en los momentos en que
    // sirve («lo pienso», «está caro», «no puedo a esa hora», grabaciones, otros cursos, o las gracias de quien ya pagó),
    // se menciona el club de la marca. Una sola vez por conversación, sólo con la ficha encendida y con nombre y enlace;
    // nunca cuando el mensaje pasa a una persona, arma un pedido, elige curso o se quedó sin respuesta, ni después de una
    // respuesta que termina preguntándole algo a la persona (la pregunta tiene que ser lo último que lea). En un número
    // que atiende toda la marca, la lista de cursos es para ELEGIR uno: ahí tampoco se menciona.
    const clubMoment =
      out.reply &&
      !endsAsking(out.reply) &&
      !out.handoff &&
      !out.task &&
      !out.miss &&
      !out.order &&
      !out.needsProvider &&
      !routed?.course &&
      !routed?.ask
        ? membershipMoment({ intent: out.intent, timeObjection: sales.TIME_OBJECTION.test(said), bought })
        : null;
    if (clubMoment && !(clubMoment === 'courses' && routed?.multi)) {
      const club = membershipOf(db, c.brand_id);
      if (
        club.enabled &&
        membershipReady(club) &&
        (c.id === 'simulacion' || !membershipMentioned(db, c.id, club.url))
      ) {
        out.reply += '\n\n' + copy.membership(ctx, club, clubMoment);
        out.sources.push({ type: 'membership', moment: clubMoment, revision: club.revision });
        out.reason += ' Se menciona la membresía de la marca (una sola vez por conversación).';
      }
    }
    if (followed) out.reason = followed + ' ' + out.reason;
    out.course = { courseId: c.course_id, editionId: c.edition_id }; // el curso con el que se planeó: quien consulte a la IA debe darle ESTE curso
    if (routed?.course) {
      out.move = { courseId: routed.course.id, editionId: routed.course.editionId, placeholder: routed.pending };
      // Marca para la cuenta de «respuestas sin contestar» (unanswered): este mensaje eligió un curso y se le atendió.
      if (!out.miss) out.sources.push({ type: 'course_switch', courseId: routed.course.id });
      out.reason =
        (routed.pending ? 'Eligió el curso «' : 'Cambió al curso «') +
        routed.course.title +
        '»: la conversación pasa a ese curso. ' +
        out.reason;
    } else if (routed?.same) {
      // Eligió de la lista el curso que ya tenía: tampoco cuenta como mensaje sin respuesta.
      if (!out.miss) out.sources.push({ type: 'course_switch', courseId: routed.same.id });
      out.reason =
        'Eligió de la lista el curso que ya tenía la conversación («' + routed.same.title + '»). ' + out.reason;
    }
    return out;
  }

  // Aviso de fuera de horario: sólo si la marca mapeó una plantilla aprobada al evento «away_hours», el mensaje debe esperar a una
  // persona y la marca está cerrada ahora; una vez cada 12 horas por conversación. Dentro de la transacción del llamador.
  const AWAY_GAP = 12 * 3600e3;
  function away(c, trigger) {
    if (!content) return;
    const t = now(),
      policy = operations.settings(c.brand_id);
    if (isOpen(t, policy)) return;
    if (
      db
        .prepare("SELECT 1 FROM messages WHERE conversation_id=? AND client_ref LIKE 'away:%' AND created_at>?")
        .get(c.id, t - AWAY_GAP)
    )
      return;
    const first = (db.prepare('SELECT name FROM users WHERE id=?').get(c.customer_id)?.name || '').split(' ')[0];
    const tpl = content.render('away_hours', c.brand_id, {
      courseId: c.course_id,
      editionId: c.edition_id,
      name: first,
      extra: { apertura: openingLabel(t, policy) },
    });
    if (!tpl) return;
    insertMessage(c, null, tpl.text, 'automation', 'away:' + trigger.id, null, null, null, { category: 'service' });
  }

  // Pasa la conversación a una persona: asistente apagado en ella, estado «en espera», cola del equipo y aviso de fuera
  // de horario. Dentro de la transacción del llamador. La usan la respuesta que escala y los recorridos (conciliación,
  // fila 20); `trigger` es el mensaje de la persona que se está atendiendo.
  function escalate(c, trigger) {
    db.prepare("UPDATE conversations SET bot_enabled=0,status='waiting' WHERE id=?").run(c.id);
    operations.requestHuman(c, trigger.created_at);
    away(c, trigger);
  }

  // ---- aprender de la IA (docs/PLAN_APRENDER_DE_LA_IA.md): cuando el proveedor redacta una respuesta y el motor la acepta, la pregunta y la
  // respuesta quedan como BORRADOR de conocimiento. Un borrador no se usa para responder: una persona lo revisa y lo aprueba; desde entonces esa
  // pregunta se contesta sola, sin llamar a la IA. Cuidados: se quitan correos y teléfonos de la pregunta y el saludo con nombre de la respuesta;
  // no se guarda nada con precios o datos de contacto; no se repite lo que ya existe; y hay tope de borradores sin revisar por marca.
  const AI_DRAFT_CAP = 30;
  function learnFromDraft(c, trigger, answer) {
    try {
      // Datos de la persona que NO deben llegar al conocimiento: su nombre (el proveedor recibe su memoria y puede usarlo en cualquier parte del
      // texto), correos y teléfonos (con o sin separadores). La pregunta se limpia; una RESPUESTA que los traiga, o que hable de la historia de
      // esa persona («como ya preguntaste…», «tu pedido»), no se guarda: no sirve como respuesta general.
      const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g,
        PHONE = /\+?\d[\d\s().-]{6,}\d/g;
      const person = db.prepare('SELECT name FROM users WHERE id=?').get(c.customer_id)?.name || '';
      const names = [
        ...new Set(
          normalize(person)
            .split(' ')
            .filter(w => w.length >= 3),
        ),
      ];
      const hasName = t => {
        const words = new Set(normalize(t).split(' '));
        return names.some(n => words.has(n));
      };
      let q = String(trigger?.text || '')
        .replace(EMAIL, ' ')
        .replace(PHONE, ' ');
      for (const n of String(person)
        .split(/\s+/)
        .filter(w => w.length >= 3))
        q = q.replace(
          new RegExp('(^|[^\\p{L}])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'giu'),
          '$1',
        );
      q = q
        .replace(/\s+/g, ' ')
        .replace(/\s+([,.;:?!])/g, '$1')
        .trim()
        .slice(0, 200);
      const a = String(answer || '')
        .replace(/^¡?\s*hola[^.!?\n]{0,40}[.!]\s*/i, '')
        .trim()
        .slice(0, 1500);
      if (q.length < 8 || a.length < 10 || hasName(q)) return null;
      if (/\$\s?\d|\d+\s?(pesos|mxn|usd)/i.test(a)) return null; // precios: sólo del catálogo
      if (EMAIL.test(a) || PHONE.test(a) || /\d{7,}/.test(a) || hasName(a)) return null; // datos de una persona
      if (
        /\b(como (ya )?(me |nos )?(comentaste|preguntaste|dijiste|mencionaste|contaste)|la vez pasada|anteriormente|tu pedido|tu pago|tu inscripcion|tu comprobante|ya estas inscrit)/.test(
          normalize(a),
        )
      )
        return null; // habla de la historia de esa persona
      const all = db
        .prepare("SELECT * FROM knowledge_entries WHERE brand_id=? AND status!='archived'")
        .all(c.brand_id)
        .map(view);
      if (all.length >= 300 || all.filter(e => e.status === 'draft' && e.created_by === null).length >= AI_DRAFT_CAP)
        return null;
      if (all.some(e => normalize(e.answer) === normalize(a)) || bestMatch(q, all, 0.6)) return null;
      const id = randomUUID(),
        t = now();
      db.prepare(
        "INSERT INTO knowledge_entries(id,brand_id,course_id,topic,question,variants,answer,created_by,created_at,updated_at) VALUES(?,?,?,'general',?,'[]',?,NULL,?,?)",
      ).run(id, c.brand_id, c.course_id || null, q, a, t, t);
      snapshot(id, null);
      return id;
    } catch {
      return null;
    } // aprender nunca debe impedir que la respuesta salga
  }

  // Datos para la constancia (docs/PLAN_RESPUESTAS_DE_VENTA.md): una PROPUESTA por pedido (certificate_name_requests). Un
  // nombre explícito reemplaza al anterior y vuelve a quedar por confirmar; el correo y el teléfono sólo llenan lo vacío si
  // llegan sueltos. server/certificates.mjs muestra la propuesta al equipo y sólo usa un nombre confirmado (o idéntico al
  // de la persona).
  const nameRequest = orderId =>
    orderId ? db.prepare('SELECT * FROM certificate_name_requests WHERE order_id=?').get(orderId) : null;
  function saveCertData(c, messageId, d) {
    const o = d.orderId
      ? db.prepare('SELECT * FROM orders WHERE id=? AND brand_id=?').get(d.orderId, c.brand_id)
      : null;
    if (!o) return null;
    const t = now(),
      cur = nameRequest(o.id);
    if (!cur) {
      db.prepare(
        "INSERT INTO certificate_name_requests(id,brand_id,contact_id,order_id,conversation_id,requested_name,email,phone,message_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)",
      ).run(
        randomUUID(),
        c.brand_id,
        o.contact_id,
        o.id,
        c.id,
        d.name || '',
        d.email || '',
        d.phone || '',
        messageId,
        t,
        t,
      );
      return { changedFrom: null };
    }
    const renamed = Boolean(d.name && d.name !== cur.requested_name);
    // Un nombre nuevo queda como solicitud pendiente y visible; el que el equipo ya confirmó NO se borra: sigue siendo el del
    // certificado hasta que alguien confirme el nuevo (revisión, B4).
    db.prepare(
      'UPDATE certificate_name_requests SET requested_name=?,email=?,phone=?,message_id=?,status=?,updated_at=? WHERE id=?',
    ).run(
      d.name || cur.requested_name,
      d.email || cur.email,
      d.phone || cur.phone,
      messageId,
      renamed ? 'pending' : cur.status,
      t,
      cur.id,
    );
    return { changedFrom: renamed && cur.requested_name ? cur.requested_name : null };
  }

  // Mientras la conversación espera a una persona porque el asistente la pasó (docs/PLAN_RESPUESTAS_DE_VENTA.md): antes, lo que
  // la persona escribía después («¿ya verificaron mi pago?», «nadie me contesta») no recibía nada. Ahora recibe UNA sola
  // respuesta automática por espera (el acuse, o el acuse de sus datos para la constancia si eso fue lo que escribió), sin
  // que el asistente retome la conversación. Los datos que lleguen después se guardan sin contestar. No aplica si alguien del
  // equipo la tomó o ya escribió, si el nivel de la marca es «Apagado» o «Sugerir», ni a un archivo (un comprobante sigue su
  // propio camino). Un mensaje que pide algo (que le llamen, un asesor) nunca recibe «anoté…»: es el acuse de siempre y
  // vuelve a avisar al equipo. Lo llama server/operations.mjs al guardar el mensaje, dentro de la misma transacción.
  function ackWhileWaiting(c0) {
    const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(c0.id);
    if (!c || c.bot_enabled || c.assigned_to || c.status !== 'waiting') return null;
    if (!['templates', 'autonomous'].includes(settings(c.brand_id).mode)) return null;
    const m = db
      .prepare(
        "SELECT id,text,attachment_id FROM messages WHERE conversation_id=? AND sender_kind='customer' ORDER BY seq DESC LIMIT 1",
      )
      .get(c.id);
    if (!m || m.attachment_id || contacts.isOptOutText(m.text)) return null;
    const last = db
      .prepare(
        'SELECT action,created_at FROM reply_log WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1',
      )
      .get(c.id);
    if (last?.action !== 'escalated') return null; // sólo tras un pase del asistente (no el nivel de la marca ni otra vía)
    if (
      db
        .prepare("SELECT 1 FROM messages WHERE conversation_id=? AND created_at>=? AND sender_kind='agent' LIMIT 1")
        .get(c.id, last.created_at)
    )
      return null; // una persona ya escribió: la conversación es suya
    const t = clean(m.text),
      asks = sales.ASKS_SOMETHING.test(t) || ['human', 'refund'].includes(classify(m.text).intent),
      order = lastOrder(c),
      live = order && ['pending', 'review', 'paid'].includes(order.status) ? order : null,
      data = sales.certData(m.text),
      isData =
        !asks && live && sales.hasCertData(data) && (sales.certDataSignal(t, m.text) || sales.weakCertData(t, m.text));
    let saved = null;
    if (isData) saved = saveCertData(c, m.id, { ...data, orderId: live.id });
    // pide algo: no se contesta «anoté…»; la conversación ya está en la cola del equipo (operations.message la mantiene)
    if (
      db
        .prepare(
          "SELECT 1 FROM messages WHERE conversation_id=? AND created_at>=? AND (client_ref LIKE 'wait-ack:%' OR client_ref LIKE 'wait-data:%') LIMIT 1",
        )
        .get(c.id, last.created_at)
    )
      return null; // una sola respuesta automática por espera
    const person = db.prepare('SELECT name FROM users WHERE id=?').get(c.customer_id)?.name;
    if (saved)
      return insertMessage(
        c,
        null,
        copy.certDataThanks(person, data, {
          enrolled: live.status === 'paid',
          order: true,
          changedFrom: saved.changedFrom,
        }),
        'automation',
        'wait-data:' + m.id,
        null,
        null,
        null,
        { category: 'service' },
      );
    const o = payments?.openOrder(c.id);
    return insertMessage(
      c,
      null,
      copy.waitingAck(person, { reference: o?.reference || null, review: o?.status === 'review' }),
      'automation',
      'wait-ack:' + m.id,
      null,
      null,
      null,
      { category: 'service' },
    );
  }
  operations.useCustomerWaiting?.(ackWhileWaiting);

  // Aplica el plan dentro de una transacción del llamador. Revalida que nadie respondió ya a este mensaje.
  function reviewDraft(draft, p, brandId) {
    // El proveedor trabaja fuera de la transacción. Una fuente pudo cambiar durante la llamada.
    const current = db.prepare(
      "SELECT revision FROM knowledge_entries WHERE id=? AND brand_id=? AND status='approved' AND (course_id IS NULL OR course_id=?)",
    );
    const valid = p.knowledge.filter(
      k => current.get(k.id, brandId, p.course.courseId)?.revision === k.revision && k.revision != null,
    );
    const result = validateDraft(draft, valid);
    return {
      ...result,
      trace: skillTrace('respuesta_con_fuentes', result.ok ? 'responder' : 'usar_respaldo', result.code),
    };
  }

  // ---- La IA lee el mensaje que nadie entendió (docs/PLAN_IA_LEE_EL_MENSAJE.md) ----
  // readMessage() llama al proveedor FUERA de cualquier transacción; reread() es síncrono y no escribe: vuelve a armar el
  // plan como si la persona hubiera escrito la frase de la clave (o su pregunta bien escrita). La IA nunca pone datos: la
  // respuesta sale del catálogo o del conocimiento aprobado, como siempre.
  async function readMessage(c, trigger, p) {
    if (!p?.needsReader || typeof provider.read !== 'function') return null;
    // Pase lo que pase aquí, la respuesta que ya estaba lista sale igual: una lectura fallida nunca deja a nadie sin contestar.
    try {
      let brand = null,
        course = null;
      try {
        const ctx = catalogue.info(p.course?.courseId || c.course_id, p.course?.editionId || c.edition_id);
        brand = ctx.brand;
        course = ctx.course;
      } catch {
        brand = db.prepare('SELECT name FROM brands WHERE id=?').get(c.brand_id) || null;
      }
      return await provider.read({
        brand,
        course,
        question: trigger.text,
        // el mismo mensaje contra el que el motor lee un «sí» o un «no»
        lastBot: c.id === 'simulacion' ? null : lastBot(c.id)?.text || null,
        keys: READ_KEYS.map(k => ({ key: k.key, hint: k.hint })),
      });
    } catch (e) {
      console.error('readMessage failed:', e?.name || 'Error', String(e?.message || '').slice(0, 160));
      return null;
    }
  }
  function reread(c, trigger, p, reading, opts = {}) {
    if (!p?.needsReader || !reading) return { changed: false, plan: p };
    // No se llegó a leer (tope, proveedor caído): la respuesta de siempre, con el motivo en la bitácora. Sin IA (simulado), nada.
    if (!reading.called)
      return {
        changed: false,
        plan:
          reading.simulated || !reading.reason
            ? p
            : { ...p, reason: p.reason + ' La IA no pudo leer el mensaje: ' + String(reading.reason).slice(0, 160) },
      };
    const keep = note => ({ changed: false, plan: { ...p, reason: p.reason + note } });
    const entry = READ_KEYS.find(k => k.key === reading.key);
    if (!entry || entry.key === 'nada' || !(reading.confidence >= (entry.strict ? READ_STRICT : READ_MIN)))
      return keep(' ' + READ_MARK + ' y no reconoció una petición clara.');
    if (entry.key === 'baja')
      // Una baja sólo la pide la persona con sus palabras: aquí no se toca su consentimiento, se le dice cómo pedirla.
      return {
        changed: true,
        plan: {
          ...p,
          reply: copy.optOutHint,
          prepared: null,
          buttons: null,
          keepButtons: false,
          handoff: false,
          order: false,
          move: null,
          stage: null,
          needsProvider: false,
          ifAnswered: null,
          sources: [{ type: 'template', kind: 'opt_out_hint' }],
          reading: { model: reading.model || null, key: entry.key, text: null },
          reason:
            READ_MARK + ' como «baja»: una lectura nunca da de baja; se le dice cómo pedirla con sus propias palabras.',
        },
      };
    const restated = restatement(reading.question);
    const want = entry.say ? classifyText(entry.say).intent : null,
      may = entry.may || [];
    const tries = [];
    // La pregunta bien escrita sólo se usa donde no puede provocar nada («cursos» y «otra»), y sólo si las reglas la leen
    // igual que la clave. En las demás claves manda la frase fija: lo que la IA escriba no decide el efecto.
    if (restated && (!entry.say || (entry.restate && classifyText(restated).intent === want))) tries.push(restated);
    if (entry.say) tries.push(entry.say);
    for (const text of tries) {
      if (contacts.isOptOutText(text)) continue; // una baja sólo la pide la persona con sus palabras
      const alt = plan(c, { ...trigger, text }, { ...opts, reread: true });
      if (READ_DENY.includes(alt.intent) || (alt.miss && !alt.needsProvider)) continue;
      // La clave acota el efecto: nunca cambia de curso; pedido y pase a una persona, sólo donde la clave lo permite.
      if (alt.move || (alt.order && !may.includes('order')) || (alt.handoff && !may.includes('handoff'))) continue;
      const answered = entry.say
        ? entry.free
          ? alt.intent !== 'unknown'
          : alt.intent === want
        : alt.intent === 'unknown' || READ_INFO.includes(alt.intent);
      if (!answered) continue;
      return {
        changed: true,
        plan: {
          ...alt,
          reading: { model: reading.model || null, key: entry.key, text },
          reason:
            READ_MARK +
            ' como «' +
            entry.key +
            '»' +
            (text === entry.say ? '' : ' («' + text + '»)') +
            '. ' +
            alt.reason,
        },
      };
    }
    return keep(' ' + READ_MARK + ' como «' + entry.key + '», pero todavía no hay con qué contestarlo.');
  }

  function commit(c, trigger, p, draft = null) {
    if (trigger.replyVersion && replyIsStale(db, c.id, trigger.replyVersion))
      return { action: 'skipped', reason: 'Llegó otro mensaje mientras se preparaba la respuesta.' };
    const ref = 'automation:' + trigger.id;
    if (db.prepare('SELECT id FROM messages WHERE client_ref=?').get(ref))
      return { action: 'skipped', reason: 'Ya existía una respuesta para este mensaje.' };
    // El curso elegido o cambiado se guarda antes de responder: el mensaje, la etapa y un pedido ya pertenecen al curso nuevo.
    // Si ya no se puede (otra conversación abierta de ese curso, o el curso dejó de estar disponible), la persona no se queda sin respuesta:
    // se le pide un momento y al equipo le llega un aviso por dentro (nunca «te paso con un asesor»).
    if (p.move && !crm.moveConversation(c, p.move.courseId, p.move.editionId, { placeholder: p.move.placeholder })) {
      p = {
        ...p,
        move: null,
        handoff: false,
        task: { kind: 'confirm', what: 'el curso que eligió' },
        reply: copy.oneMoment,
        prepared: null,
        buttons: null,
        keepButtons: false,
        flow: null,
        stage: null,
        order: false,
        ifAnswered: null,
        skillDecision: null,
        sources: [],
        reason: p.reason + ' No se pudo pasar la conversación a ese curso: aviso por dentro al equipo.',
      };
      draft = null;
    }
    const t = now();
    let sources = [...p.sources],
      reply = p.reply,
      model = p.reading?.model || null, // la IA leyó el mensaje (reread); si además redacta, manda el modelo del borrador
      reason = p.reason,
      handoff = p.handoff,
      task = p.task || null,
      buttons = p.buttons,
      keepButtons = p.keepButtons,
      move = p.flow;
    let skillDecision = p.skillDecision || null;
    if (draft) {
      model = draft.model;
      const v = reviewDraft(draft, p, c.brand_id);
      skillDecision = v.trace;
      if (v.ok) {
        reply = v.text;
        if (p.ifAnswered) {
          handoff = false;
          if (task?.kind === 'stuck') task = null;
          buttons = p.ifAnswered.buttons;
          keepButtons = p.ifAnswered.keepButtons;
          move = p.ifAnswered.flow;
          sources = sources.filter(s => s.kind !== 'stuck');
        }
        // Lo que se aprende lleva la pregunta bien escrita (la que leyó la IA), no la versión con faltas de dedo.
        if (provider.name === 'claude')
          learnFromDraft(c, p.reading ? { ...trigger, text: p.reading.text } : trigger, v.text);
        reason =
          (p.reading ? READ_MARK + ' como «' + p.reading.key + '» («' + p.reading.text + '»). ' : '') +
          'Proveedor de IA: ' +
          draft.reason +
          (p.retrieval
            ? ' Contexto: ' + p.retrieval.sent + ' de ' + p.retrieval.considered + ' entradas del conocimiento.'
            : '') +
          (p.memory ? ' Memoria del cliente enviada: «' + p.memory + '»' : '');
        for (const id of v.usedIds)
          sources.push({ type: 'knowledge', id, revision: p.knowledge.find(k => k.id === id).revision });
      } else reason += ' Proveedor descartado: ' + v.reason + (draft.text ? '' : ' (' + draft.reason + ')');
    }
    reply = forBrand(db, c.brand_id, reply); // modo real (docs/PLAN_MODO_REAL.md): sin avisos de prueba
    // lo que se registra, se sugiere y se envía es el mismo texto
    const log = (action, replyMessageId = null) => {
      const id = randomUUID();
      db.prepare(
        'INSERT INTO reply_log(id,conversation_id,brand_id,trigger_message_id,reply_message_id,intent,confidence,mode,action,reply_text,sources,model,reason,created_at,skill_decision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ).run(
        id,
        c.id,
        c.brand_id,
        trigger.id,
        replyMessageId,
        p.intent,
        p.confidence,
        p.mode,
        action,
        reply,
        JSON.stringify(sources),
        model,
        reason,
        t,
        skillDecision ? JSON.stringify(skillDecision) : null,
      );
      return id;
    };
    if (p.mode === 'off') {
      log('skipped');
      escalate(c, trigger);
      return { action: 'skipped', reason: 'Respuestas automáticas apagadas para la marca: pasa a una persona.' };
    }
    if (p.mode === 'suggest') {
      log('suggested');
      escalate(c, trigger);
      return { action: 'suggested', reply, reason };
    }
    let orderFailed = false;
    if (p.order) {
      // Si el pedido no se puede crear (p. ej. la oportunidad ya está cerrada), la persona no se queda sin respuesta: pasa
      // a una persona del equipo en lugar de que el trabajo falle y se reintente en silencio.
      db.exec('SAVEPOINT reply_order');
      try {
        const made = payments.createOrder(c, { user: null, source: 'bot' });
        // En una marca real con imagen «Datos de pago», el pedido del asistente la lleva adjunta (como el cobro del equipo)
        if (isRealBrand(db, c.brand_id) && !p.prepared?.flyerSnapshot && !p.paymentImageFileId)
          p.paymentImageFileId = paymentImageOf(c.brand_id);
        reply = reply.replace(
          '{{pedido}}',
          payments.linkMessage(made.order, { withImage: Boolean(p.paymentImageFileId) }),
        );
        db.exec('RELEASE reply_order');
      } catch (error) {
        db.exec('ROLLBACK TO reply_order');
        db.exec('RELEASE reply_order');
        orderFailed = true;
        reply = forBrand(db, c.brand_id, copy.orderFailed);
        task = { kind: 'order' };
        buttons = null;
        keepButtons = false;
        move = null;
        reason +=
          ' No se pudo crear el pedido (' +
          String(error?.message || '').slice(0, 120) +
          '): aviso por dentro al equipo.';
      }
    }
    // Imagen de bienvenida del menú por áreas: un mensaje aparte justo antes del saludo (WhatsApp no deja poner imagen
    // dentro de una lista). Sale primero y el CRM espera su margen antes de mandar la lista, así llegan en orden.
    if (p.welcomeImageFileId && !handoff) {
      const imageId = insertMessage(c, null, '', 'automation', ref + ':welcome', null, null, null, {
        category: 'service',
      });
      db.prepare('UPDATE messages SET flyer_snapshot=? WHERE id=?').run(
        JSON.stringify({ libraryFileId: p.welcomeImageFileId, file: true }),
        imageId,
      );
    }
    const messageId = insertMessage(
      c,
      null,
      reply,
      'automation',
      ref,
      null,
      p.prepared?.flyerSnapshot || p.paymentImageFileId ? c.course_id : null,
      p.prepared,
      { buttons, keepButtons, category: 'service' },
    ); // responde a un mensaje entrante: siempre dentro de la ventana de servicio
    // La imagen «Datos de pago» viaja como archivo de la biblioteca de la marca (igual que un archivo en un recorrido): el
    // chat y WhatsApp real la mandan por su libraryFileId. Nunca se copia un dato de cuenta al texto. Un flyer del curso,
    // si lo hubiera en la misma respuesta, tiene prioridad.
    // La lista de áreas o el carrusel de un área (docs/PLAN_CARRUSEL_POR_AREA.md): sólo WhatsApp real los muestra; el
    // texto del mensaje lleva las mismas opciones numeradas para el CRM y para lo que no muestra listas.
    if (p.interactive && c.wa_number && !handoff)
      db.prepare('UPDATE messages SET interactive=? WHERE id=?').run(JSON.stringify(p.interactive), messageId);
    if (p.paymentImageFileId && !p.prepared?.flyerSnapshot)
      db.prepare('UPDATE messages SET flyer_snapshot=? WHERE id=?').run(
        JSON.stringify({ libraryFileId: p.paymentImageFileId, file: true }),
        messageId,
      );
    log(handoff ? 'escalated' : 'replied', messageId);
    if (p.certData) saveCertData(c, trigger.id, p.certData);
    if (p.accessResend) accessApi?.record?.(p.accessResend.enrollmentId, messageId);
    if (move) flows?.apply(c.id, move);
    if (p.stage && !orderFailed) {
      // una etapa que ya no se puede mover (oportunidad cerrada) no tumba la respuesta que ya salió
      db.exec('SAVEPOINT reply_stage');
      try {
        crm.setStage(c, p.stage);
        db.exec('RELEASE reply_stage');
      } catch {
        db.exec('ROLLBACK TO reply_stage');
        db.exec('RELEASE reply_stage');
      }
    }
    if (handoff) escalate(c, trigger);
    else if ((p.hot && !orderFailed) || task) {
      const name = db.prepare('SELECT name FROM users WHERE id=?').get(c.customer_id)?.name,
        first = copy.firstName(name) || name;
      if (p.hot && !orderFailed) operations.alertHot?.(c, p.hot, first);
      // La IA sigue atendiendo; al equipo le llega la tarea por dentro (docs/PLAN_IA_SIEMPRE_VENDE.md).
      if (task) operations.alertTask?.(c, task, first);
    }
    return { action: handoff ? 'escalated' : 'replied', messageId, reply, reason };
  }

  // Reanuda al asistente en una conversación que sólo quedó en espera por el NIVEL de la marca («Apagado» o «Sugerir») cuando la marca ya responde sola
  // («Plantillas» o «Autónomo»). No toca las que alguien tomó, las cerradas, ni las que se escalaron a una persona (lo pidió el cliente, queja, pago
  // reportado), ni aquéllas donde alguien del equipo intervino después de la pausa: ésas siguen esperando a un asesor. Dentro de la transacción del
  // llamador; actualiza también `c`.
  function resumeIfPausedByMode(c) {
    if (c.bot_enabled || c.assigned_to || c.status !== 'waiting') return false;
    if (!['templates', 'autonomous'].includes(settings(c.brand_id).mode)) return false;
    const last = db
      .prepare(
        'SELECT action,trigger_message_id,created_at FROM reply_log WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1',
      )
      .get(c.id);
    if (!last || !['suggested', 'skipped'].includes(last.action) || !last.trigger_message_id) return false;
    // Una persona ya intervino después de la pausa (respondió, tomó, transfirió, devolvió a la cola, anotó): la decisión es suya, no del cliente.
    if (
      db
        .prepare("SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind='agent' AND created_at>=? LIMIT 1")
        .get(c.id, last.created_at)
    )
      return false;
    if (
      db
        .prepare(
          "SELECT 1 FROM operation_events WHERE conversation_id=? AND created_at>=? AND (actor_id IS NOT NULL OR kind IN ('assignment','response') OR kind LIKE 'transfer.%') LIMIT 1",
        )
        .get(c.id, last.created_at)
    )
      return false;
    // En «Sugerir»/«Apagado» la bitácora dice «suggested»/«skipped» aunque el mensaje pidiera una persona. Se revisa el mensaje que quedó en pausa y los
    // que el cliente escribió después: si alguno pide asesor, es queja o reembolso, reporta un pago o trae un archivo, sigue esperando a una persona.
    const trig = db.prepare('SELECT seq FROM messages WHERE id=?').get(last.trigger_message_id);
    if (!trig) return false;
    const pending = db
      .prepare(
        "SELECT text,attachment_id FROM messages WHERE conversation_id=? AND sender_kind='customer' AND seq>=? ORDER BY seq LIMIT 21",
      )
      .all(c.id, trig.seq);
    if (pending.length > 20) return false; // demasiados mensajes sin atender: que lo vea una persona
    for (const m of pending) {
      if (m.attachment_id) return false;
      const intent = classify(m.text).intent;
      if (intent === 'human' || intent === 'refund') return false;
      if (intent === 'payment' && sales.claimsPaid(clean(m.text))) return false;
    }
    consumeSuggestions(c.id);
    db.prepare("UPDATE conversations SET bot_enabled=1,status='open',updated_at=? WHERE id=?").run(now(), c.id);
    operations.reset(c, 'automation.resumed', null);
    c.bot_enabled = 1;
    c.status = 'open';
    return true;
  }

  // Corre algo (síncrono) viendo un borrador de la marca como aprobado y lo deshace siempre: sólo para simular.
  function asIfApproved(brandId, entryId, run) {
    db.exec('SAVEPOINT replies_try_draft');
    try {
      db.prepare(
        "UPDATE knowledge_entries SET status='approved',updated_at=? WHERE id=? AND brand_id=? AND status='draft'",
      ).run(now(), typeof entryId === 'string' ? entryId : '', brandId);
      return run();
    } finally {
      db.exec('ROLLBACK TO replies_try_draft; RELEASE replies_try_draft');
    }
  }

  // Simulación para administración: mismo plan, sin escribir y con la llamada al proveedor incluida.
  // `options.provider: false` (sólo en el mismo proceso, nunca desde el cuerpo de una petición): no se consulta a la IA;
  // si el plan la necesitaba, la respuesta lo dice con `providerSkipped` (simulador de recorridos desde el conector).
  // `options.asApproved: <id>` (sólo en el mismo proceso): el plan se arma como si ese BORRADOR de conocimiento de la
  // marca ya estuviera aprobado («Probar antes de aprobar»). El cambio vive dentro de un punto de guardado que siempre
  // se deshace, así que nada queda escrito; y nunca se consulta a la IA, porque la prueba no debe costar.
  async function test(user, input, { provider: wantsAi = true, asApproved = null } = {}) {
    const useProvider = asApproved ? false : wantsAi;
    const brandId = input.brandId;
    if (typeof brandId !== 'string' || !db.prepare('SELECT 1 FROM brands WHERE id=?').get(brandId))
      throw fail(404, 'Marca no disponible.');
    crm.requireBrand(user, brandId);
    // Sin curso indicado se simula con el primer curso activo (por título) que tenga una edición disponible; si ninguno la tiene, con el primero, y el motor dirá por qué escala.
    const course = input.courseId
      ? db.prepare('SELECT * FROM courses WHERE id=? AND brand_id=?').get(input.courseId, brandId)
      : (() => {
          const all = db.prepare('SELECT * FROM courses WHERE brand_id=? AND active=1 ORDER BY title').all(brandId);
          return (
            all.find(k => {
              try {
                return !catalogue.info(k.id).reason;
              } catch {
                return false;
              }
            }) || all[0]
          );
        })();
    if (!course) throw fail(400, 'La marca no tiene cursos activos para simular.');
    const message = text(input.text, 2000);
    if (!message) throw fail(400, 'Escribe el mensaje del cliente.');
    const fake = {
        id: 'simulacion',
        customer_id: user.id,
        brand_id: brandId,
        course_id: course.id,
        edition_id: input.editionId || null,
        channel: ['whatsapp', 'instagram', 'facebook'].includes(input.channel) ? input.channel : 'whatsapp',
        status: 'open',
        bot_enabled: 1,
        assigned_to: null,
      },
      trigger = { id: 'simulacion', text: message, created_at: now() };
    let p = asApproved ? asIfApproved(brandId, asApproved, () => plan(fake, trigger)) : plan(fake, trigger);
    if (p.needsReader && useProvider !== false && !asApproved)
      p = reread(fake, trigger, p, await readMessage(fake, trigger, p)).plan;
    let draft = null;
    const wantsProvider = Boolean(
      p.needsProvider || (input.forceProvider && p.intent === 'unknown' && p.knowledge.length),
    );
    if (wantsProvider && useProvider !== false) {
      const ctx = catalogue.info(course.id, fake.edition_id);
      draft = await provider.draft({
        brand: ctx.brand,
        course: ctx.course,
        edition: {
          name: ctx.edition.name,
          dateLabel: ctx.dateLabel,
          priceLabel: (ctx.priceCents / 100).toFixed(2) + ' ' + ctx.currency,
        },
        question: p.reading?.text || message,
        knowledge: p.knowledge,
        history: [],
      });
    }
    const v = draft ? reviewDraft(draft, p, brandId) : null,
      answered = Boolean(v?.ok && p.ifAnswered),
      reply = forBrand(db, brandId, v?.ok ? v.text : p.reply).replace(
        '{{pedido}}',
        isRealBrand(db, brandId)
          ? '[aquí iría el pedido con su enlace de pago]'
          : '[aquí iría el pedido con su enlace de pago de prueba]',
      );
    return {
      context: {
        skillDecision: v?.trace || p.skillDecision || null,
        retrieval: p.retrieval || null,
        knowledge: (p.knowledge || []).map(k => ({ id: k.id, question: k.question, score: k.score })),
        memory: p.memory || null,
      },
      intent: p.intent,
      confidence: p.confidence,
      mode: p.mode,
      reply,
      providerSkipped: (wantsProvider || Boolean(p.needsReader)) && useProvider === false, // también si la IA habría LEÍDO el mensaje
      handoff: answered ? false : p.handoff,
      task: answered && p.task?.kind === 'stuck' ? null : p.task || null, // el aviso por dentro que recibiría el equipo
      buttons: (answered ? p.ifAnswered.buttons : p.buttons) || null,
      paymentImageFileId: p.paymentImageFileId || null, // la imagen «Datos de pago» que acompañaría la respuesta
      welcomeImageFileId: p.welcomeImageFileId || null, // la imagen de bienvenida que saldría justo antes del saludo
      stage: p.stage,
      sources: [
        ...p.sources.filter(s => !answered || (s.kind !== 'offer_human' && s.kind !== 'stuck')),
        ...(v?.ok ? v.usedIds : []).map(id => ({ type: 'knowledge', id })),
      ],
      reason: draft
        ? v.ok
          ? (p.reading ? 'La IA leyó el mensaje como «' + p.reading.key + '» («' + p.reading.text + '»). ' : '') +
            'Proveedor de IA: ' +
            draft.reason
          : p.reason +
            ' Proveedor descartado: ' +
            v.reason +
            (draft.called || provider.name !== 'claude' ? '' : ' · NO se consultó a la IA: ' + draft.reason)
        : p.reason,
      provider: {
        name: provider.name,
        model: draft?.model || p.reading?.model || null,
        read: Boolean(p.reading), // la IA leyó el mensaje antes de contestar (docs/PLAN_IA_LEE_EL_MENSAJE.md)
        used: Boolean(draft),
        called: Boolean(draft?.called),
        accepted: Boolean(v?.ok),
        error: draft && !draft.called && provider.name === 'claude' ? String(draft.reason || '').slice(0, 200) : null,
      },
    };
  }

  // ---- huecos de conocimiento: lo que los clientes preguntaron y el motor no supo responder con conocimiento aprobado
  // (intención desconocida y ninguna fuente de conocimiento en la respuesta). Se agrupan las preguntas parecidas para que quien
  // administra el conocimiento vea primero lo que más se pregunta y pueda convertirlo en una respuesta con un clic.
  function gaps(user, { brand = null, days = 30 } = {}) {
    const ids = crm
      .brandsFor(user)
      .map(b => b.id)
      .filter(id => !brand || id === brand);
    return gapsFor(ids, days).map(({ text: _full, ...g }) => g);
  }
  // La misma agrupación para una lista de marcas ya autorizada (la pantalla pasa las del usuario; el conector, la de su llave).
  function gapsFor(ids, days = 30) {
    if (!ids.length) return [];
    const since = now() - Math.min(90, Math.max(1, Number(days) || 30)) * 86400000;
    const rows = db
      .prepare(
        `SELECT r.brand_id,r.conversation_id,r.created_at,r.sources,r.skill_decision,m.text
         FROM reply_log r JOIN messages m ON m.id=r.trigger_message_id
         WHERE r.brand_id IN (${ids.map(() => '?').join(',')}) AND r.created_at>=?
           AND (r.intent='unknown' OR (json_extract(r.skill_decision,'$.outcome')='derivar' AND json_extract(r.skill_decision,'$.skill')='tarifa_por_perfil'
              AND json_extract(r.skill_decision,'$.reason') IN ('falta_politica','politicas_distintas','contenido_sin_validar')))
         ORDER BY r.created_at DESC LIMIT 600`,
      )
      .all(...ids, since);
    const clusters = [];
    for (const r of rows) {
      let sources = [];
      try {
        sources = JSON.parse(r.sources);
      } catch {}
      const decision = JSON.parse(r.skill_decision);
      const reviewReason =
        decision?.skill === 'tarifa_por_perfil' && decision.outcome === 'derivar' ? decision.reason : null;
      if (!reviewReason && sources.some(s => s.type === 'knowledge')) continue;
      const set = new Set(tokens(r.text).map(stem));
      if (set.size < 2) continue;
      let hit = null,
        best = 0;
      for (const c of clusters) {
        if (c.brandId !== r.brand_id || c.reviewReason !== reviewReason) continue;
        const inter = [...set].filter(t => c.terms.has(t)).length,
          j = inter / (set.size + c.terms.size - inter);
        if (j >= 0.45 && j > best) {
          best = j;
          hit = c;
        }
      }
      if (!hit) {
        hit = {
          brandId: r.brand_id,
          reviewReason,
          example: r.text.slice(0, 200),
          text: r.text.slice(0, 2000), // completo, para redactarlo ANTES de recortarlo (el conector); la pantalla no lo recibe
          count: 0,
          conversations: new Set(),
          lastAt: r.created_at,
          terms: new Set(set),
        };
        clusters.push(hit);
      }
      hit.count++;
      hit.conversations.add(r.conversation_id);
      for (const t of set) hit.terms.add(t);
    }
    return clusters
      .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)
      .slice(0, 25)
      .map(c => ({
        brandId: c.brandId,
        reviewReason: c.reviewReason,
        example: c.example,
        text: c.text,
        count: c.count,
        conversations: c.conversations.size,
        lastAt: c.lastAt,
      }));
  }

  // ---- conocimiento
  function normalizeEntry(input, brandId) {
    const topic =
        text(input.topic, 40)
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '') || 'general',
      question = text(input.question, 200),
      answer = text(input.answer, 1500);
    if (question.length < 8) throw fail(400, 'Escribe la pregunta completa, tal como la haría un cliente.');
    if (answer.length < 10) throw fail(400, 'Escribe una respuesta completa.');
    const variants = [
      ...new Set(
        (Array.isArray(input.variants) ? input.variants : String(input.variants || '').split(/\n|;/))
          .map(v => text(v, 120))
          .filter(Boolean),
      ),
    ].slice(0, 20);
    let courseId = null;
    if (input.courseId) {
      const k = db.prepare('SELECT brand_id FROM courses WHERE id=?').get(input.courseId);
      if (!k || k.brand_id !== brandId) throw fail(400, 'Curso no válido para la marca.');
      courseId = input.courseId;
    }
    if (/\$\s?\d|\d+\s?(pesos|mxn|usd)/i.test(answer))
      throw fail(400, 'No escribas precios en el conocimiento: el precio vigente sale del catálogo.');
    return { topic, question, answer, variants, courseId };
  }
  const snapshot = (id, actor) => {
    const e = entry(id);
    db.prepare('INSERT INTO knowledge_versions(entry_id,revision,snapshot,actor_id,created_at) VALUES(?,?,?,?,?)').run(
      id,
      e.revision,
      JSON.stringify({
        topic: e.topic,
        question: e.question,
        variants: JSON.parse(e.variants),
        answer: e.answer,
        status: e.status,
        course_id: e.course_id,
      }),
      actor,
      now(),
    );
  };
  const guard = (e, input) => {
    if (!e) throw fail(404, 'Entrada no encontrada.');
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision !== e.revision)
      throw fail(409, 'La entrada cambió. Recárgala.');
  };
  function createEntry(user, input) {
    const brandId = input.brandId;
    if (typeof brandId !== 'string' || !db.prepare('SELECT 1 FROM brands WHERE id=?').get(brandId))
      throw fail(404, 'Marca no disponible.');
    crm.requireBrand(user, brandId);
    const n = normalizeEntry(input, brandId);
    return transaction(db, () => {
      if (
        db.prepare("SELECT count(*) n FROM knowledge_entries WHERE brand_id=? AND status!='archived'").get(brandId).n >=
        300
      )
        throw fail(409, 'La marca alcanzó el máximo de 300 entradas.');
      const id = randomUUID(),
        t = now();
      db.prepare(
        'INSERT INTO knowledge_entries(id,brand_id,course_id,topic,question,variants,answer,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      ).run(id, brandId, n.courseId, n.topic, n.question, JSON.stringify(n.variants), n.answer, user.id, t, t);
      snapshot(id, user.id);
      return view(entry(id));
    });
  }
  // Dentro de una transacción: guarda el texto nuevo de una entrada, que queda (o sigue) en borrador.
  function writeEntry(user, e, input) {
    const n = normalizeEntry({ ...view(e), courseId: e.course_id, ...input }, e.brand_id);
    db.prepare(
      "UPDATE knowledge_entries SET topic=?,question=?,variants=?,answer=?,course_id=?,status='draft',approved_by=NULL,approved_at=NULL,revision=revision+1,updated_at=? WHERE id=?",
    ).run(n.topic, n.question, JSON.stringify(n.variants), n.answer, n.courseId, now(), e.id);
    snapshot(e.id, user.id);
    return view(entry(e.id));
  }
  function updateEntry(user, id, input) {
    return transaction(db, () => {
      const e = entry(id);
      guard(e, input);
      crm.requireBrand(user, e.brand_id);
      return writeEntry(user, e, input);
    });
  }
  // Corregir un BORRADOR en su lugar (lo usa el conector: `corregir_conocimiento_borrador`). A diferencia de
  // updateEntry, nunca toca una respuesta aprobada: editarla la sacaría de servicio sin que nadie lo decidiera.
  // Sólo cambia pregunta, respuesta, tema y variantes; el curso al que aplica no se mueve.
  function reviseDraft(user, brandId, { entradaId, revision, question, answer, topic, variants }) {
    crm.requireBrand(user, brandId);
    return transaction(db, () => {
      const e = typeof entradaId === 'string' ? entry(entradaId) : null;
      if (!e || e.brand_id !== brandId) throw fail(404, 'Entrada no disponible en esta marca.');
      if (e.status !== 'draft')
        throw fail(409, 'Sólo se corrige un borrador. Para cambiar una respuesta aprobada, propón una nueva.');
      guard(e, { expectedRevision: revision });
      const changes = Object.fromEntries(
        Object.entries({ question, answer, topic, variants }).filter(([, value]) => value !== undefined),
      );
      const before = view(e);
      const next = normalizeEntry({ ...before, courseId: e.course_id, ...changes }, e.brand_id);
      const same =
        next.question === e.question &&
        next.answer === e.answer &&
        next.topic === e.topic &&
        JSON.stringify(next.variants) === e.variants;
      if (same) throw fail(400, 'El borrador ya dice eso: no hay nada que corregir.');
      return writeEntry(user, e, changes);
    });
  }
  function setStatus(user, id, input, status) {
    if (user.role !== 'admin') throw fail(403, 'Aprobar o archivar conocimiento requiere un administrador.');
    return transaction(db, () => changeEntryStatus(user, id, input, status));
  }
  function changeEntryStatus(user, id, input, status) {
    const e = entry(id);
    guard(e, input);
    crm.requireBrand(user, e.brand_id);
    if (e.status === status) throw fail(409, 'La entrada ya está en ese estado.');
    if (status === 'approved' && incompleteAnswer(e.answer))
      throw fail(400, 'Completa la respuesta pendiente del equipo antes de aprobarla.');
    if (status === 'archived' && e.created_by === null && e.approved_at === null && e.status === 'draft') {
      db.prepare('DELETE FROM knowledge_versions WHERE entry_id=?').run(id);
      db.prepare('DELETE FROM knowledge_entries WHERE id=?').run(id);
      return { ...view(e), status: 'archived', deleted: true };
    }
    db.prepare(
      'UPDATE knowledge_entries SET status=?,approved_by=?,approved_at=?,revision=revision+1,updated_at=? WHERE id=?',
    ).run(
      status,
      status === 'approved' ? user.id : e.approved_by,
      status === 'approved' ? now() : e.approved_at,
      now(),
      id,
    );
    snapshot(id, user.id);
    return view(entry(id));
  }
  // El reemplazo se hace dentro de una sola transacción para que el bot siempre vea una política vigente.
  function moderateKnowledge(user, brandId, { entradaId, revision, accion, reemplaza }) {
    if (user.role !== 'admin') throw fail(403, 'Se requiere un administrador de la marca.');
    crm.requireBrand(user, brandId);
    function current(id, status) {
      const e = entry(id);
      if (!e || e.brand_id !== brandId) throw fail(404, 'Entrada no disponible en esta marca.');
      if (e.status !== status) throw fail(409, 'El estado cambió. Revisa la entrada de nuevo.');
      return e;
    }
    return transaction(db, () => {
      const approve = accion === 'aprobar';
      // «descartar» retira un BORRADOR que no se va a usar (lo mismo que «Descartar» en la bandeja y en Conocimiento);
      // «archivar» sigue siendo para una respuesta vigente.
      if (accion === 'descartar') {
        if (reemplaza) throw fail(400, 'Sólo una aprobación puede reemplazar otra respuesta.');
        const draft = current(entradaId, 'draft');
        return changeEntryStatus(user, draft.id, { expectedRevision: revision }, 'archived');
      }
      const target = current(entradaId, approve ? 'draft' : 'approved');
      if (reemplaza) {
        if (!approve) throw fail(400, 'Sólo una aprobación puede reemplazar otra respuesta.');
        const old = current(reemplaza.entradaId, 'approved');
        if (old.course_id !== target.course_id) throw fail(400, 'Ambas respuestas deben tener el mismo ámbito.');
        changeEntryStatus(user, old.id, { expectedRevision: reemplaza.revision }, 'archived');
      }
      return changeEntryStatus(user, target.id, { expectedRevision: revision }, approve ? 'approved' : 'archived');
    });
  }
  function setSettings(user, brandId, input) {
    if (user.role !== 'admin') throw fail(403, 'El nivel de respuesta lo define un administrador.');
    if (!db.prepare('SELECT 1 FROM brands WHERE id=?').get(brandId)) throw fail(404, 'Marca no disponible.');
    const mode = input.mode === undefined ? null : input.mode;
    if (mode !== null && !MODES.includes(mode)) throw fail(400, 'Nivel no válido.');
    const maxUnknown = input.maxUnknown === undefined ? null : input.maxUnknown;
    if (maxUnknown !== null && (!Number.isInteger(maxUnknown) || maxUnknown < 1 || maxUnknown > 5))
      throw fail(400, 'El máximo de respuestas sin reconocer va de 1 a 5.');
    if (input.emojis !== undefined && typeof input.emojis !== 'boolean') throw fail(400, '«emojis» es sí o no.');
    if (input.flyer !== undefined && typeof input.flyer !== 'boolean') throw fail(400, '«flyer» es sí o no.');
    if (input.tone !== undefined && !['vendedor', 'sereno'].includes(input.tone))
      throw fail(400, 'El tono es «vendedor» o «sereno».');
    return transaction(db, () => {
      const cur = settings(brandId);
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision !== cur.revision)
        throw fail(409, 'La configuración cambió. Recárgala.');
      const next = {
        mode: mode ?? cur.mode,
        provider_enabled: input.providerEnabled === undefined ? cur.provider_enabled : input.providerEnabled ? 1 : 0,
        max_unknown: maxUnknown ?? cur.max_unknown,
        emojis: input.emojis === undefined ? cur.emojis : input.emojis ? 1 : 0,
        flyer: input.flyer === undefined ? cur.flyer : input.flyer ? 1 : 0,
        tone: input.tone === undefined ? cur.tone || 'vendedor' : input.tone,
      };
      if (next.provider_enabled && !provider.configured)
        throw fail(400, 'El proveedor de IA no está configurado en el servidor.');
      db.prepare(
        'INSERT INTO reply_settings(brand_id,mode,provider_enabled,max_unknown,emojis,flyer,tone,revision,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?) ON CONFLICT(brand_id) DO UPDATE SET mode=excluded.mode,provider_enabled=excluded.provider_enabled,max_unknown=excluded.max_unknown,emojis=excluded.emojis,flyer=excluded.flyer,tone=excluded.tone,revision=reply_settings.revision+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at',
      ).run(
        brandId,
        next.mode,
        next.provider_enabled,
        next.max_unknown,
        next.emojis,
        next.flyer,
        next.tone,
        user.id,
        now(),
      );
      return settings(brandId);
    });
  }
  const suggestion = conversationId =>
    db
      .prepare(
        "SELECT id,intent,confidence,reply_text,sources,reason,created_at FROM reply_log WHERE conversation_id=? AND action='suggested' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
      )
      .get(conversationId);
  const consumeSuggestions = conversationId =>
    db
      .prepare(
        "UPDATE reply_log SET consumed_at=? WHERE conversation_id=? AND action='suggested' AND consumed_at IS NULL",
      )
      .run(now(), conversationId).changes;
  const history = conversationId =>
    db
      .prepare(
        'SELECT id,trigger_message_id,reply_message_id,intent,confidence,mode,action,reply_text,sources,model,reason,skill_decision,consumed_at,created_at FROM reply_log WHERE conversation_id=? ORDER BY created_at DESC LIMIT 30',
      )
      .all(conversationId)
      .map(({ skill_decision, ...r }) => ({
        ...r,
        sources: JSON.parse(r.sources),
        skillDecision: JSON.parse(skill_decision),
      }));

  async function handle(req, res, path, user, { body, json, audit, accessConversation }) {
    let m;
    if ((m = path.match(/^\/api\/conversations\/([a-f0-9-]+)\/replies(?:\/(dismiss))?$/))) {
      const c = accessConversation(m[1], user);
      if (user.role === 'customer') throw fail(403, 'Vista del equipo.');
      if (!m[2] && req.method === 'GET') {
        const s = suggestion(c.id);
        json(res, 200, {
          suggestion: s ? { ...s, sources: JSON.parse(s.sources) } : null,
          log: history(c.id),
          settings: settings(c.brand_id),
        });
        return true;
      }
      if (m[2] === 'dismiss' && req.method === 'POST') {
        await body(req);
        json(res, 200, { dismissed: consumeSuggestions(c.id) });
        return true;
      }
      throw fail(405, 'Método no permitido.');
    }
    if (!path.startsWith('/api/replies')) return false;
    if (user.role === 'customer') throw fail(403, 'Vista del equipo.');
    if (path === '/api/replies/provider' && req.method === 'GET') {
      json(res, 200, {
        name: provider.name,
        model: provider.model,
        configured: provider.configured,
        usage: provider.usage?.() || null,
      });
      return true;
    }
    if (path === '/api/replies/gaps' && req.method === 'GET') {
      const q = new URL(req.url, 'http://localhost').searchParams;
      json(res, 200, { gaps: gaps(user, { brand: q.get('brand') || null, days: q.get('days') }) });
      return true;
    }
    if (path === '/api/replies/settings' && req.method === 'GET') {
      json(res, 200, {
        settings: crm.brandsFor(user).map(b => ({ ...settings(b.id), brand_name: b.name })),
        modes: MODES,
        provider: {
          name: provider.name,
          model: provider.model,
          configured: provider.configured,
          usage: provider.usage?.() || null,
        },
      });
      return true;
    }
    if ((m = path.match(/^\/api\/replies\/brands\/([\w-]{1,64})$/)) && req.method === 'PATCH') {
      const s = setSettings(user, m[1], await body(req));
      audit(user, 'replies.settings', m[1]);
      json(res, 200, { settings: s });
      return true;
    }
    if (path === '/api/replies/test' && req.method === 'POST') {
      json(res, 200, { result: await test(user, await body(req)) });
      return true;
    }
    if (path === '/api/replies/knowledge') {
      if (req.method === 'GET') {
        const q = new URL(req.url, 'http://localhost').searchParams,
          brand = q.get('brand');
        const ids = crm
          .brandsFor(user)
          .map(b => b.id)
          .filter(id => !brand || id === brand);
        json(res, 200, {
          entries: ids.length
            ? db
                .prepare(
                  `SELECT * FROM knowledge_entries WHERE brand_id IN (${ids.map(() => '?').join(',')}) ORDER BY status='approved' DESC,updated_at DESC LIMIT 500`,
                )
                .all(...ids)
                .map(view)
            : [],
        });
        return true;
      }
      if (req.method === 'POST') {
        const e = createEntry(user, await body(req));
        audit(user, 'knowledge.created', e.id);
        json(res, 201, { entry: e });
        return true;
      }
    }
    if ((m = path.match(/^\/api\/replies\/knowledge\/([a-f0-9-]{36})(?:\/(approve|archive|history))?$/))) {
      if (!m[2] && req.method === 'PATCH') {
        const e = updateEntry(user, m[1], await body(req));
        audit(user, 'knowledge.updated', e.id);
        json(res, 200, { entry: e });
        return true;
      }
      if ((m[2] === 'approve' || m[2] === 'archive') && req.method === 'POST') {
        const e = setStatus(user, m[1], await body(req), m[2] === 'approve' ? 'approved' : 'archived');
        audit(user, 'knowledge.' + m[2], e.id);
        json(res, 200, { entry: e });
        return true;
      }
      if (m[2] === 'history' && req.method === 'GET') {
        const e = entry(m[1]);
        if (!e) throw fail(404, 'Entrada no encontrada.');
        crm.requireBrand(user, e.brand_id);
        json(res, 200, {
          versions: db
            .prepare(
              'SELECT v.revision,v.snapshot,v.created_at,u.name actor_name FROM knowledge_versions v LEFT JOIN users u ON u.id=v.actor_id WHERE v.entry_id=? ORDER BY v.revision DESC',
            )
            .all(m[1])
            .map(v => ({ ...v, snapshot: JSON.parse(v.snapshot) })),
        });
        return true;
      }
    }
    throw fail(404, 'Ruta de respuestas no encontrada.');
  }
  return {
    handle,
    plan,
    readMessage,
    reread,
    commit,
    escalate,
    classify,
    // ¿Este mensaje elige o cambia el curso? (número que atiende toda la marca). Sin escribir: lo usa también el motor
    // de recorridos para empezar ya con el curso que la persona nombró.
    routeCourse: route,
    // ¿Este mensaje contesta con un número («2», «el segundo») la pregunta «¿cuál curso?» que el asistente acaba de
    // hacer? Devuelve el curso de ese renglón o null. Sólo lee: lo usa el motor de recorridos para no tomar ese número
    // como el botón 2 de un paso que sigue esperando.
    courseAnswer: (c, text) => {
      const shown = lastBot(c.id, c.cycle_id);
      return shown?.intent === 'choose_course'
        ? byNumber(brandCourses(db, catalogue, c.brand_id), text, shown.text) || null
        : null;
    },
    needsStudentRequote,
    // Las piezas de la pregunta «¿sobre qué curso?» para el paso «¿Qué curso te interesa?» de los recorridos: la lista que se ofrece (cursos
    // activos de la marca con una edición disponible), cómo se lee la respuesta y si se puede cambiar de curso. Ninguna escribe.
    courseList: brandId => brandCourses(db, catalogue, brandId),
    pickCourse,
    courseSwitch,
    // El módulo de accesos del curso se registra aquí para que el asistente reenvíe los accesos de quien ya pagó.
    useAccess,
    settings,
    resumeIfPausedByMode,
    suggestion,
    consumeSuggestions,
    history,
    test,
    testThread(user, course, messages) {
      crm.requireBrand(user, course.brand_id);
      return simulateReplyThread(
        { db, catalogue, plan: planOrThrow, flows, quoteProblem: payments?.quoteProblem },
        course,
        messages,
      );
    },
    createEntry,
    reviseDraft,
    moderateKnowledge,
    gapsFor,
    normalizeEntry,
    seedBrand: brandId => seedBrandKnowledge(db, brandId, now()),
  };
}

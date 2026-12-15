// Lectura fina de los mensajes de venta y posventa (docs/PLAN_RESPUESTAS_DE_VENTA.md). Funciones puras: reciben el texto
// (normalizado con `normalize` de server/ai-provider.mjs: minúsculas, sin acentos ni signos) y devuelven qué pide la
// persona. No leen la base ni la red; quien decide qué contestar es server/replies.mjs.
import { bestMatch, normalize, similarity, stem, tokens } from '../ai-provider.mjs';

const plain = raw => normalize(raw).replace(/\s+/g, ' ').trim();

// ---- Elegir entre varias respuestas aprobadas del mismo tema cuando ninguna se parece lo bastante a la pregunta.
// Antes se tomaba «la primera del tema», que es la última tocada (la lista va por fecha de cambio): con dos respuestas de
// pago, «¿puedo pagar por OXXO?» recibía la de «¿dónde deposito?» sólo por haberse aprobado después. Ahora gana la que
// comparte alguna palabra con contenido y, si ninguna, la más antigua del tema (la base de la marca), que es estable.
export function pickByTopic(text, entries) {
  if (!entries.length) return null;
  const close = bestMatch(text, entries, 0.01);
  if (close) return close;
  const oldest = [...entries].sort((a, b) => (a.created_at || 0) - (b.created_at || 0))[0];
  return { entry: oldest, score: 0 };
}

// ---- Entre varias respuestas aprobadas que se parecen lo mismo a la pregunta, la más específica: «¿cuánto dura cada
// clase?» y «¿cuánto dura el curso?» se parecen igual a las dos respuestas de duración (para el motor «curso» es una
// palabra comodín), así que gana la que más de SUS palabras tiene en la pregunta; en empate, la más antigua de la marca.
export function pickSpecific(text, entries, threshold = 0.75) {
  const asked = new Set(tokens(text).map(stem));
  return (
    entries
      .map(e => {
        const own = [...new Set([e.question, ...(e.variants || [])].flatMap(tokens).map(stem))];
        return {
          entry: e,
          score: similarity(text, e),
          covered: own.length ? own.filter(t => asked.has(t)).length / own.length : 0,
        };
      })
      .filter(x => x.score >= threshold)
      .sort(
        (a, b) => b.score - a.score || b.covered - a.covered || (a.entry.created_at || 0) - (b.entry.created_at || 0),
      )[0] || null
  );
}

// ---- Duración: lo que una respuesta aprobada añade al calendario del catálogo (cuánto dura cada sesión, cuántas semanas…).
// El calendario de la apertura (inicio, fin, sesiones) va debajo, así que las frases que remiten a la ficha, la edición o el
// calendario sobran; si no queda ninguna frase con contenido propio, la respuesta aprobada no añade nada.
export function durationFacts(entry) {
  if (!entry?.answer) return null;
  const kept = String(entry.answer)
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s && !/\b(ficha|edicion|ediciones|calendario)\b/.test(plain(s)));
  return kept.length ? kept.join(' ') : null;
}

// ---- Pagos: «¿cómo pago?» no es lo mismo que «ya pagué», «pago mañana», «¿ya verificaron?», factura, meses o varias
// personas. Antes todo recibía «Puedes pagar con…».
// Ya pagó (verbo en pasado o un comprobante a la vista). Lo usan también el pase obligatorio a una persona y la reanudación.
const PAID_PAST =
  /\b(pague|pagamos|ya pague|transferi|transferimos|deposite|depositamos|(hice|hicimos|realice|ya hice) (la|el|mi|los) (transferencia|deposito|pago|pagos)|listo (el|mi) (pago|deposito)|ya (quedo|esta|estan) (el|mi|los) (pago|deposito|pagos)|(ahi|aqui) (va|esta|te va|le va|les va|van|estan) (la|el|mi|los) (captura|foto|comprobante|comprobantes|voucher|baucher|bauche|ticket))\b/;
const PARTIAL_PAID =
  /\b(?:abone|abonamos|(?:di|dimos|pague|depositamos|deposite|transferi|transferimos|pagamos) (?:solo |solamente )?(?:(?:un|el|mi) (?:anticipo|abono)|(?:la|una) (?:mitad|parte)|(?:el )?primer pago))\b/;
export const reportsPartial = t => PARTIAL_PAID.test(withoutDenied(t));
const RECEIPT =
  /\b(comprobante|comprobantes|voucher|baucher|bauche|captura del pago|ficha de deposito|(les |te |le )?(mande|envie|mandamos|enviamos) (el|mi|la|los|las) (captura|capturas|foto|fotos|ticket|recibo))\b/;
// «Todavía no pagué», «aún no deposité», «nunca me llegó el comprobante»: una negación delante del verbo no es un aviso de
// pago (revisión independiente, M2).
const DENIED =
  /\b(no|todavia no|aun no|nunca|ni)( (me|le|les|te|lo|la|he|hemos|han|ha|se))* (abone|abonamos|di|dimos|pague|pagamos|transferi|transferimos|deposite|depositamos|hice|hicimos|realice|mande|envie|mandamos|enviamos|llego|llega|ha llegado|han llegado)\b/;
export const deniesPaid = t => DENIED.test(t);
// Lo negado se quita antes de buscar el aviso: «pagué pero no me llegó nada» sí avisa un pago; «todavía no pagué», no.
// Sin acentos, «pague» y «deposite» son también el subjuntivo: «cuando pague», «a qué cuenta le deposite», «en cuanto
// paguemos». Tras esas palabras no avisan un pago hecho; se quitan antes de buscarlo (como lo negado).
const NOT_YET =
  /(?<!\b(?:ya|yo) )\b(cuando|si|en cuanto|apenas|para que|antes de que|hasta que|donde|a que cuenta|a que numero|a quien)( (yo|se|te|me|lo|la|le|les|nos))* (pague|paguemos|pagamos|deposite|depositemos|depositamos|transfiera|transfiramos)\b/g;
const withoutDenied = t => t.replace(new RegExp(DENIED.source, 'g'), ' ').replace(NOT_YET, ' ');
export const claimsPaid = t => {
  const rest = withoutDenied(t);
  return PAID_PAST.test(rest) || PARTIAL_PAID.test(rest) || (RECEIPT.test(rest) && !NOT_ARRIVED.test(t));
};
// «Nunca me llegó el comprobante de pago»: algo que no le llegó; lo ve una persona sin decir que se revisa un pago.
const NOT_ARRIVED = /\b(no|nunca|todavia no|aun no)( me)? (llego|llega|ha llegado|han llegado)\b/;
// «El link para pagar no abre»: una falla del enlace de pago.
const LINK_BROKEN =
  /\b(link|enlace|liga|pagina|boton)\b.*\b(no (me |nos )?(abre|funciona|carga|sirve|deja)|da error|marca error)\b/;
// «¿me reenvías el enlace para pagar?», «mándame otra vez el link»: el enlace de su pedido.
const LINK_AGAIN =
  /\b(reenvi\w*|vuelve\w* a mandar|vuelve\w* a enviar|me (mandas|pasas|envias|mandan|pasan) (otra vez |de nuevo )?(el|la)|mandame|pasame)\b.*\b(link|enlace|liga)\b/;
// «¿me guardan el lugar?»: pide apartar sin pagar.
const HOLD = /\b(guardan|guardas|apartan|apartas|reservan|reservas) (el|mi) lugar\b/;

const STATUS =
  /\b((ya )?(pudieron|pueden|podrian|alcanzaron a) (verificar|validar|revisar|confirmar|ver)|ya (verificaron|validaron|revisaron|confirmaron|vieron|checaron|registraron)|(les|te|le) llego (mi|el) (pago|deposito|transferencia|comprobante)|(estatus|status|estado) de mi (pago|pedido|inscripcion)|ya (quedo|se reflejo) (mi|el) pago|(ya )?quedo (mi |la )?(inscripcion|lugar)|ya estoy inscrit[oa]|ya tengo (mi )?lugar|(desde ayer|desde hace|y nada|y no me|nadie me (contesta|responde|dice)|no me (han )?(contestado|confirmado|respondido|dicho nada)))\b/;
const FUTURE =
  /\b(manana|pasado manana|quincena|ahorita|al rato|mas tarde|en un rato|en la tarde|en la noche|hoy (mismo|en la tarde|en la noche)|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|la (proxima|otra|siguiente) semana|fin de (semana|mes)|cuando (cobre|me paguen|me depositen)|en cuanto (pueda|cobre|me paguen)|en unos dias|esta semana|luego)\b/;
const PAY_VERB =
  /\b(pago|pagar|pagaria|pagare|pagamos|deposito|depositar|depositaria|transfiero|transferir|transferencia|mando|envio|hago|realizo)\b/;
const INVOICE = /\b(factura|facturas|facturan|facturar|facturacion|cfdi|rfc|iva|deducible|recibo fiscal)\b/;
const INSTALLMENTS =
  /\b(meses sin intereses|a meses|msi|parcialidades|parcialidad|mensualidades|abonos?|en (dos|2|tres|3|cuatro|4) (partes|pagos|exhibiciones)|pagos? (parciales|diferidos)|(pagar|pago|pagarlo|dar|doy|deposito|depositar|transferir) (en partes|una parte|la mitad|mitad)|la otra mitad|mitad y mitad|en partes|anticipo|apartar con)\b/;
export const GROUP =
  /\b((dos|2|tres|3|cuatro|4|cinco|5|varias|varios) (personas|lugares|inscripciones|alumnos|alumnas|companeros|companeras|amigas|amigos|colegas)|(los|las|el de|la de) (dos|2|tres|3) (personas|lugares)?|somos (dos|2|tres|3|cuatro|4|cinco|5|varios|varias)|(nos )?(inscribimos|inscribiriamos|inscribiremos|inscribirnos|apuntamos|apuntarnos|anotamos|anotarnos|registramos|registrarnos) (los |las )?(dos|2|tres|3|cuatro|4|cinco|5|varios|varias)|para (mi|un|una) (hermana|hermano|amiga|amigo|esposa|esposo|companera|companero|socio|socia|hija|hijo)|tambien a mi|(otra|otras) personas?|en un solo deposito|por (los|las) (dos|tres|2|3)|(mi|una|un) (hermana|hermano|amiga|amigo|esposa|esposo|companera|companero|socio|socia|hija|hijo|prima|primo|mama|papa) (tambien )?(quiere|se quiere|desea|va a|quisiera))\b/;
const ACCOUNT =
  /\b(numero de cuenta|cuenta (bancaria|para (depositar|transferir|pagar))|clabe|a nombre de quien|datos (bancarios|de (la )?cuenta|para (pagar|depositar|transferir))|a que cuenta)\b/;
// status · paid · later · invoice · installments · group · account · methods (la pregunta general de siempre)
export function paymentKind(t) {
  if (LINK_BROKEN.test(t)) return 'broken';
  if (
    STATUS.test(t) &&
    /\b(pago|pague|pedido|comprobante|deposito|transferencia|inscripcion|deposite|transferi|lugar)\b/.test(t)
  )
    return 'status';
  if (claimsPaid(t)) return 'paid';
  if (LINK_AGAIN.test(t) && /\bpag\w*/.test(t)) return 'link';
  // «¿Puedo pagar la mitad ahorita y la otra mitad la otra semana?» pide pagar en partes, aunque diga «la otra semana»
  // (antes se leía como «pago después» y recibía «sin prisa, cuando estés listo»).
  if (INSTALLMENTS.test(t)) return 'installments';
  if (HOLD.test(t)) return 'later';
  if (NOT_ARRIVED.test(t) && /\b(link|enlace|liga)\b/.test(t)) return 'link'; // «no me llegó el enlace de pago»
  if (DENIED.test(t) && NOT_ARRIVED.test(t)) return 'missing';
  if (FUTURE.test(t) && PAY_VERB.test(t)) return 'later';
  if (INVOICE.test(t)) return 'invoice';
  if (GROUP.test(t)) return 'group';
  if (ACCOUNT.test(t)) return 'account';
  return 'methods';
}
// Lo que una respuesta aprobada debe mencionar para contestar de verdad esa pregunta. La respuesta general de pago
// («Puedes pagar con tarjeta…») trae «factura» entre sus variantes, pero no dice nada de factura: no cuenta.
export const ANSWERS = {
  invoice: /\b(factura|facturas|facturamos|facturacion|cfdi|iva)\b/,
  installments: /\b(meses|parcialidades|mensualidades|partes|abonos)\b/,
  group: /\b(grupo|grupos|varias personas|personas|cada persona)\b/,
  account: /\b(cuenta|clabe|titular|a nombre de)\b/,
};

// ---- Validez del certificado: «¿tiene validez oficial?», «¿es válido ante la SEP?», «¿valor curricular?», «¿cédula?».
// Nunca se afirma una validez oficial que no consta.
export const VALIDITY =
  /\b(validez oficial|oficial|sep|curricular|cedula|valida ante|valido ante|reconocid[oa] (por|ante)|puntos para)\b/;
export const isValidity = t =>
  VALIDITY.test(t) &&
  (!/\boficial\b/.test(t) ||
    /\b(certificad\w*|constancia|diploma|validez|curso|titulo|reconocimiento|valid\w*)\b/.test(
      t.replace(/\boficial\b/, ''),
    ));
// Una respuesta aprobada que habla de propósito de la validez (la pregunta o sus variantes la mencionan).
export const VALIDITY_ENTRY = /\b(oficial|sep|curricular|cedula)\b/;

// ---- Datos para la constancia (nombre completo, correo, teléfono). Un NOMBRE sólo se toma con una señal explícita
// («mi nombre completo es…», «nombre para la constancia: …», «a nombre de … para el certificado», o una ficha de datos en
// varias renglones con nombre y teléfono o correo), nunca de un saludo, un agradecimiento, una queja o una frase de pago.
// Un correo o un teléfono sueltos sólo cuentan cuando ya hay un pedido (lo decide replies) y nunca traen un nombre.
// Lo que se toma es una propuesta: una persona del equipo la confirma antes de que salga en un certificado.
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const CERT = '(?:la constancia|el certificado|el diploma|el registro|la inscripci[oó]n)';
const EXPLICIT = [
  new RegExp('mi nombre completo(?: (?:para|en) ' + CERT + ')?\\s*(?:es|:|seria|sería)\\s*(.+)', 'i'),
  new RegExp('mi nombre (?:para|en) ' + CERT + '\\s*(?:es|:|seria|sería)\\s*(.+)', 'i'),
  new RegExp('nombre (?:completo )?(?:para|en) ' + CERT + '\\s*(?:es|:)?\\s*(.+)', 'i'),
  new RegExp('(?:a nombre de|con el nombre de)\\s+(.+?)\\s+(?:para|en) ' + CERT, 'i'),
  new RegExp('(?:para|en) ' + CERT + '\\s*(?:va |es |sale )?(?:a nombre de|:)\\s*(.+)', 'i'),
  /^\s*nombre(?: completo)?\s*:\s*(.+)$/im,
];
// «mi nombre es …» sólo cuenta si el mismo mensaje dice que es para la constancia o el registro.
const NAME_IS = /mi nombre es\s+(.+)/i;
// Palabras que nunca forman parte de un nombre: saludos, trato, quejas, pagos.
const NOT_A_NAME = new Set(
  'hola buenas buenos buen tardes dias noches gracias muchas mil nadie contesta contestan responde responden esposo esposa veo deposito deposite transferencia transferi pago pague pagar tarjeta quiero ok okey favor porfa ayuda curso asesor tengo estoy espero esperando urgente gracias perfecto listo correo telefono celular cel numero whatsapp datos constancia certificado diploma registro inscripcion para'.split(
    ' ',
  ),
);
const PAYMENT_WORDS = /\b(deposit\w*|transfer\w*|pag[oaue]\w*|tarjeta|cuenta|clabe|factura\w*|oxxo|spei)\b/;
const cleanName = candidate => {
  const words = String(candidate || '')
    .split(/[,;\n]| y | mi correo| mi cel| mi telefono| mi teléfono| correo| cel\b| tel[eé]fono|\(/i)[0]
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:]+$/, '')
    .split(' ')
    .filter(Boolean);
  if (words.length < 2 || words.length > 6) return '';
  if (!words.every(w => /^[\p{L}'’.-]{1,30}$/u.test(w))) return '';
  if (words.some(w => NOT_A_NAME.has(normalize(w).trim()))) return '';
  return words.join(' ');
};
// Una «ficha» de datos: dos o más renglones, uno con sólo un nombre y otro con correo, teléfono o el curso.
function cardName(text) {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return '';
  const other = lines.some(
    l => EMAIL.test(l) || /\d{10}/.test(l.replace(/\D/g, '')) || /^(curso|tel|cel|correo)/i.test(l),
  );
  if (!other) return '';
  for (const l of lines) {
    const n = cleanName(l.replace(/^nombre(?: completo)?\s*[:-]?\s*/i, ''));
    if (
      n &&
      n.split(' ').length ===
        l
          .replace(/^nombre(?: completo)?\s*[:-]?\s*/i, '')
          .trim()
          .split(/\s+/).length
    )
      return n;
  }
  return '';
}
export function certData(raw) {
  const text = String(raw || '').normalize('NFC'),
    email = (text.match(EMAIL) || [])[0] || '',
    noMail = text.replace(EMAIL, ' ');
  let phone = '';
  for (const m of noMail.match(PHONE) || []) {
    const digits = m.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13) {
      phone = (m.trim().startsWith('+') ? '+' : '') + digits;
      break;
    }
  }
  let name = '';
  const t = plain(text);
  if (!PAYMENT_WORDS.test(t)) {
    const body = noMail.replace(PHONE, ' ').replace(/[¿?¡!]/g, ' ');
    for (const re of EXPLICIT) {
      const m = re.exec(body);
      if (m && (name = cleanName(m[1]))) break;
    }
    if (!name && /\b(constancia|certificado|diploma|registro)\b/.test(t)) {
      const m = NAME_IS.exec(body);
      if (m) name = cleanName(m[1]);
    }
    if (!name) name = cardName(noMail);
  }
  return { name, email, phone };
}
export const hasCertData = d => Boolean(d.name || d.email || d.phone);
// Señal fuerte (se reconoce sin pedido): trae un nombre con señal explícita, ofrece sus datos, pregunta cómo escribir su
// nombre, o da correo o teléfono diciendo que son para la constancia o el registro.
const CERT_WORDS = /\b(constancia|certificado|diploma|registro|inscripcion)\b/;
const OFFERS =
  /\b((te|les|le) (paso|mando|envio|comparto|dejo) (mis|mi) (datos|nombre|correo|cel|celular|telefono|numero|whats)|mis datos (son|para|van)|aqui (van|estan|te van|les van) mis datos)\b/;
const HOW_NAME =
  /\b(el nombre va (con|en)|como (pongo|escribo|pongo mi|escribo mi) (mi |el )?nombre|nombre (va )?con mayusculas|cambiar (mi |el )?nombre)\b/;
// Un mensaje que pide algo (que le llamen, un asesor) no es sólo un dato: no se contesta con «anoté…».
export const ASKS_SOMETHING =
  /\b(llam\w*|marc(a|ar|en|ame|enme)|asesor\w*|persona|alguien|ayud\w*|contest\w*|urgente|queja|reembolso)\b/;
// Datos de otra persona («el número de mi hermana», «y el de mi esposo»): no son los suyos (revisión, M4).
const OTHERS =
  /\b(mi|de mi|tu|su) (hermana|hermano|esposa|esposo|mama|papa|madre|padre|hijo|hija|amiga|amigo|companer\w*|jefe|jefa|socio|socia|prima|primo|novia|novio|pareja)\b|\b(el|la) de (mi|mis)\b/;
// Pide información (precio, fechas, temario…): no es sólo un dato para la constancia.
const INFO_ASK = /\b(informacion|info|informes|precio|costo|cuanto|cuando|temario|fechas?|horario|detalles)\b/;
export function certDataSignal(t, raw) {
  if (ASKS_SOMETHING.test(t) && !HOW_NAME.test(t)) return false;
  if (/\b(factura|facturar|rfc|fiscal|quien)\b/.test(t)) return false; // «datos para la factura», «¿a nombre de quién?»
  if (OTHERS.test(t) || INFO_ASK.test(t)) return false;
  if (HOW_NAME.test(t)) return true;
  // «te mando mis datos para inscribirme»: quiere inscribirse; los datos del certificado se piden después
  if (OFFERS.test(t)) return !/\b(inscribirme|inscribir|registrarme|apuntarme)\b/.test(t) || CERT_WORDS_STRICT.test(t);
  const d = certData(raw);
  if (d.name) return true;
  return CERT_WORDS.test(t) && Boolean(d.email || d.phone);
}
const CERT_WORDS_STRICT = /\b(constancia|certificado|diploma)\b/;
// Señal débil: un correo o un teléfono sueltos (nunca un nombre). Sólo cuenta tras un pedido y no pisa lo ya guardado.
export const weakCertData = (t, raw) => {
  if (
    /[?¿]/.test(String(raw || '')) ||
    ASKS_SOMETHING.test(t) ||
    OTHERS.test(t) ||
    INFO_ASK.test(t) ||
    /\b(factura|rfc|fiscal|cuenta|clabe|quien)\b/.test(t)
  )
    return false;
  const d = certData(raw);
  return Boolean(d.email || d.phone);
};

// ---- Accesos después de pagar: «¿dónde entro?», «no me llegó el enlace», «no me han agregado al grupo», «no abre».
const ACCESS_NOUN =
  /\b(link|links|enlace|enlaces|liga|ligas|acceso|accesos|zoom|meet|grupo|clase|clases|sesion|plataforma|aula)\b/;
// Lo que pide un prospecto («el link para pagar», «me mandan información», «el temario»): nunca es posventa.
const PROSPECT = /\b(pagar|de pago|para el pago|precio|costo|temario|informacion|info|informes|datos|ficha|flyer)\b/;
const ACCESS_ASK =
  /\b(no (me )?(llega|llego|ha llegado|han llegado|abre|funciona|deja|carga|puedo entrar|aparece)|donde (entro|ingreso|veo|me conecto|esta|estan|lo veo|la veo)|como (entro|ingreso|accedo|veo|me meto)|me (pasan|pasas|pasa|mandan|mandas|envian|envias|comparten|agregan|agregas|agregaran)|cuando me (mandan|envian|agregan|pasan|llega|llegan|dan)|no me (agregan|han agregado|han mandado|han enviado|llega|llego)|nunca me (llego|llega|llegaron)|todavia no me|aun no me|ya empezo|como ingreso|despues del pago como|se (corto|cayo|trabo|congelo)|no se (escucha|oye|ve))\b/;
export const ACCESS_PROBLEM =
  /\b(no (abre|funciona|deja|carga|sirve|puedo entrar)|se (corto|cayo|trabo|congelo)|no se (escucha|oye|ve)|marca error|da error)\b/;
// Sólo la forma del mensaje: replies.mjs además exige una inscripción activa o un pedido pagado o en revisión.
// «Me inscribí pero no me llegó nada» (un pago lo atiende «ya pagué»): ya hizo su parte y no recibió nada; es posventa aunque no diga «acceso» ni «link»
// (prueba de GlobalVet del 11 dic 2026: iba a la IA).
export const NOTHING_ARRIVED =
  /\b(inscribi|registre)\b.{0,40}\bno me (llega|llego|ha llegado|han llegado|llegaron|mandaron|han mandado|enviaron|han enviado) (nada|ningun\w*|correo|mensaje|confirmacion)\b/;
export const isAccess = t =>
  (ACCESS_NOUN.test(t) && ACCESS_ASK.test(t) && !PROSPECT.test(t)) || NOTHING_ARRIVED.test(t);

// ---- Fechas que no son «¿cuándo empieza?»: hasta cuándo se puede inscribir, otra fecha y «avísame de la siguiente».
export const DEADLINE =
  /\b(hasta (que|cuando)|aun (me )?puedo (inscribir|registrar|entrar|apuntar)|todavia (me )?puedo (inscribir|registrar|entrar|apuntar)|todavia alcanzo|aun alcanzo|(?<!\bno )alcanzo a (entrar|inscribirme|registrarme)|ultimo dia|fecha limite|cuando cierran|cierran (las )?inscripciones)\b/;
export const NEXT =
  /\b(otra fecha|otras fechas|siguiente (fecha|apertura|edicion|generacion|grupo)|proxima (fecha|apertura|edicion|generacion)|vuelv\w* a (abrir|dar|impartir)|lo (vuelven|van) a (abrir|dar)|habra otr[oa]|otra generacion|otro grupo|de la siguiente|(hay|habra|abren|tienen|tendran|van a abrir) (otr[oa]|uno|una)( fecha| curso| grupo)? (para|en|el|la) (el |la )?(proximo|proxima|siguiente|otro|otra) (mes|semana|ano|quincena)|(proximo|siguiente) mes (hay|habra|abren|tienen|lo dan|va a haber)|(para )?cuando (hay|habra|abren|van a abrir|tienen|sale|seria) (otr[oa]|el siguiente|la siguiente|uno nuevo|una nueva)|cuando (es|seria|sera|abren|empieza|inicia) (el|la) (siguiente|proxim[oa])(?= *$| (curso|grupo|fecha|generacion|edicion|apertura)\b)|(hay|habra|tienen|abren|van a abrir|habra algun[oa]?) (otr[oa] |uno |una |algun[oa]? )?(en|para) (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre))\b/;
// Lo que pasa DESPUÉS de pagar, preguntado antes de pagar: «cuando pague, ¿me mandan los accesos?», «si me inscribo hoy,
// ¿cuándo me llega la info para entrar?», «después de pagar, ¿qué sigue?». La constancia, un descuento o el precio no
// entran: esas son otras preguntas («si lo pago hoy, ¿me llega la constancia?»).
const AFTER_WHEN =
  /\b(cuando|una vez que|en cuanto|despues de( que)?|ya que|si) (yo )?(pague|pago|pagar|haga el pago|realice el pago|deposite|depositar|transfiera|transferir|me inscriba|me inscribo|me registre|me registro|inscribirme|registrarme|quede inscrit[oa])\b|\bdespues del pago\b/;
const AFTER_WHAT =
  /\b(accesos?|enlace|enlaces|link|links|liga|ligas|info|informacion|datos para entrar|clases?|grupo|entrar|ingresar|conectarme|me (llega|llegan|mandan|envian|pasan|dan|agregan)|que sigue|que procede|como (entro|ingreso|me conecto))\b/;
export const isAfterPay = t =>
  AFTER_WHEN.test(t) &&
  AFTER_WHAT.test(t) &&
  !claimsPaid(t) &&
  !/\b(constancia|certificado|diploma|descuento|precio|cuesta|costo)\b/.test(t);
// «¿Cómo quedamos?», «¿en qué quedamos?», «¿en qué íbamos?»: pide en qué va la plática.
export const RECAP =
  /\b(como|en que) (quedamos|ibamos|nos quedamos)\b|\bque (paso|onda) con (lo mio|lo de mi|mi (lugar|inscripcion|curso))\b/;
export const NOTIFY = /\b(avisame|avisenme|me avisan|me avisas|me pueden avisar|aviseme|me avisen)\b/;

// ---- Objeciones con argumentos reales (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Objeciones»). Nada se inventa: lo que se añade sale
// del catálogo (sesiones, modalidad, fechas, promoción vigente, lugares) o de una respuesta aprobada.
// «Lo pienso», «lo consulto», «te aviso»: quiere pensarlo (se le deja la puerta abierta con lo que sí es cierto hoy). «Espera»,
// «un momento», «dame chance» NO: sólo pide un momento.
export const THINKING =
  /\b(pensar|pensarlo|pienso|consultar|consultarlo|consulto|platicar|platicarlo|platico|checarlo|checo|revisarlo|reviso|te aviso|les aviso|le aviso|te confirmo|les confirmo|mas adelante|en otra ocasion|para la proxima|cuando (cobre|me paguen))\b/;
// La respuesta aprobada de pago que habla de pagar en partes (si la marca la tiene): se añade a «está caro» tal cual. Se
// reconoce con las mismas palabras con que la persona lo pregunta (INSTALLMENTS) y las que usa quien redacta la respuesta.
const PARTS_ANSWER = /\b(partes|plazos?|dos pagos|apartar con|apartas con|enganche|liquidar|liquidas)\b/;
export const installments = entries =>
  (entries || []).find(k => {
    if (k.topic !== 'payment') return false;
    const t = plain([k.question, ...(Array.isArray(k.variants) ? k.variants : []), k.answer].join(' '));
    return INSTALLMENTS.test(t) || PARTS_ANSWER.test(t);
  }) || null;

// ---- Objeción de tiempo («no tengo tiempo», «salgo a las 8», «estoy de guardia»): no es una pregunta de fechas.
export const TIME_OBJECTION =
  /\b(no tengo tiempo|no me da tiempo|no llego|no alcanzo a (llegar|conectarme|entrar)|salgo (de \w+ )?(a las|tarde)|trabajo (en |por )?(las |la )?(tardes?|noches?)|estoy de guardia|tengo guardia|trabajo (en )?ese horario|se me (cruza|empalma)|no puedo (en|a) es[ea] hora(rio)?|(en|a) es[ea] hora(rio)? no puedo|esas fechas no)\b/;

// ---- Recomendar un curso sin IA, SÓLO con el catálogo de la marca (títulos y temarios) y palabras completas: nada de
// vocabulario de un ramo escrito en el código (hay marcas de veterinaria, odontología, dermocosmética…).
// Pide una recomendación o busca cursos de un tema («¿cuál me recomiendas?», «¿tienen algo de cirugía?»).
// «¿Y hay para vacas?», «¿tienen de gatos?»: el verbo seguido de la preposición y un tema (no «hay para cuándo», ni «hay de pago»).
const HAS_FOR =
  '(tienen|hay|tendran|manejan|dan|ofrecen) (de|sobre|para|con) (?!cuando|pagar|pago|pagos|hoy|manana|descuento|promocion)\\w+';
const ASKS_COURSE = new RegExp(
  '\\b(recomiend\\w*|me conviene|cual (me )?(sirve|conviene|tomo)|que curso|cual curso|por cual (empiezo|empezar)|(tienen|hay|manejan|dan|ofrecen) (algo|alguno|algun curso|algun diplomado|algun taller|cursos?|diplomados?|talleres?) (de|sobre|para|con)|tienen de|busco (algo|un curso|cursos?|algun curso) (de|sobre|para)|' +
    HAS_FOR +
    ')\\b',
);
// Cuenta su perfil y pregunta si le sirve («soy estudiante, ¿me sirve?»).
const SAYS_ROLE =
  /\bsoy (estudiante|tecnico|tecnica|pasante|principiante|profesional|egresad[oa]|recien egresad[oa])\b/;
// Lo que la persona dice que es, de una LISTA FIJA (nunca su texto libre): lo que recuerda el motor y lo que recibe la IA.
const ROLES = {
  estudiante: 'estudiante',
  tecnico: 'técnico',
  tecnica: 'técnica',
  pasante: 'pasante',
  principiante: 'principiante',
  profesional: 'profesional',
};
export const roleOf = (raw, previous = null) => {
  let role = previous;
  // Una condición no afirma el perfil. Una corrección sólo retira el perfil al que se refiere.
  for (const clause of String(raw ?? '').split(/[.,;!?¿¡\n]+/)) {
    const line = plain(clause.replace(/\bsí\s+soy\b/gi, 'soy'));
    for (const match of line.matchAll(new RegExp(SAYS_ROLE, 'g'))) {
      const before = line.slice(0, match.index);
      if (/\bsi (?:yo )?(?:ya )?(?:no )?$/.test(before)) continue;
      const profile = ROLES[match[1]] || (/egresada/.test(match[1]) ? 'egresada' : 'egresado');
      if (!/\bno (?:lo )?$/.test(before)) role = profile;
      else if (role === profile) role = null;
    }
  }
  return role;
};
export const FITS = /\b(me sirve|sirve|puedo tomar\w*|lo puedo tomar|es para mi|aplica para|me conviene este)\b/;
export const wantsCourses = t => ASKS_COURSE.test(t) || (SAYS_ROLE.test(t) && FITS.test(t));
export const RECOMMEND = { test: wantsCourses };
// Busca un tema concreto («¿tienen algo de cirugía?», «busco algo de citología»), no pide una recomendación abierta.
export const ASKS_TOPIC = new RegExp(
  '\\b((tienen|hay|manejan|dan|ofrecen) (algo|alguno|algun curso|algun diplomado|algun taller|cursos?|diplomados?|talleres?) (de|sobre|para|con)|tienen de|busco (algo|un curso|cursos?|algun curso) (de|sobre|para)|' +
    HAS_FOR +
    ')\\b',
);
// Palabras de la lengua que no dicen de qué tema se habla (no de un ramo).
const STOP = new Set(
  'curso cursos tienen tiene tengo tenemos algo alguno alguna algun hay quiero quisiera busco recomiendas recomienda recomiendan sirve conviene cual cuales manejan dan ofrecen diplomado diplomados taller talleres tomar tomarlo para sobre como este esta ese esa estos tambien trabajo trabajar soy estudiante tecnico tecnica pasante semestre informacion info favor gracias hola puedo puede aplica bien mucho muchos mas'.split(
    ' ',
  ),
);
// Palabra completa, con el plural y la vocal final de género quitados («perros» = «perro», «bovinas» = «bovino»). La «e»
// final también: el plural en «-es» le quita la «e» («ajolotes» → «ajolot») y el singular la conserva («ajolote»); sin
// esto «¿tienen curso de ajolotes?» no encontraba el curso del ajolote (prueba de Bioterra del 15 dic 2026).
const wordKey = w => {
  const s = stem(w);
  return s.length >= 5 ? s.replace(/[oae]$/, '') : s;
};
const contentWords = text => [
  ...new Set(
    tokens(text)
      .filter(w => w.length >= 4 && !STOP.has(w))
      .map(wordKey),
  ),
];
// Los cursos de la marca que coinciden con lo que dijo: por su TÍTULO, o por dos o más palabras de su temario. Una
// palabra que aparece en muchos títulos de la marca («clínica») no distingue nada y no cuenta.
// `courses`: [{id, title, syllabus, aliases?}]. `aliases` son las palabras parecidas que el equipo escribió en la ficha del
// curso (las variantes de su conocimiento aprobado ligado al curso: «vacas», «reses», «rancho»): valen como el título, así
// que una sola basta. Lo que muchas fichas comparten («para quién es el curso», «qué voy a aprender») no distingue nada.
export function recommend(text, courses, { max = 5 } = {}) {
  const said = new Set(contentWords(text));
  if (!said.size || !courses.length) return [];
  const bags = courses.map(k => ({
    k,
    title: contentWords(k.title),
    alias: contentWords((k.aliases || []).join(' ')),
    body: contentWords(k.syllabus || ''),
  }));
  const freq = new Map();
  for (const b of bags) for (const w of new Set([...b.title, ...b.alias])) freq.set(w, (freq.get(w) || 0) + 1);
  const common = w => (freq.get(w) || 0) >= Math.max(3, Math.ceil(courses.length / 4));
  return bags
    .map(b => {
      const inTitle = b.title.filter(w => said.has(w) && !common(w)).length,
        inAlias = b.alias.filter(w => said.has(w) && !common(w) && !b.title.includes(w)).length,
        inBody = b.body.filter(w => said.has(w) && !common(w)).length;
      return { k: b.k, inTitle, inAlias, inBody, score: 3 * (inTitle + inAlias) + inBody };
    })
    .filter(x => x.inTitle + x.inAlias >= 1 || x.inBody >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(x => x.k);
}
export { placeholderSyllabus, realSyllabus } from './syllabus-filler.mjs';
// Memoria de la conversación: los cursos de la marca con los que coincide lo que la persona contó ANTES («tengo un rancho
// con vacas», «trabajo con reptiles»). Se mira con la misma lectura que `recommend`, sobre sus mensajes anteriores juntos;
// así «¿cuál me recomiendas?» sin tema se contesta con lo que ya dijo en vez de volver a preguntar.
export const remembered = (texts, courses, opts) => recommend((texts || []).filter(Boolean).join('\n'), courses, opts);
// ¿Nombró un tema? (alguna palabra con contenido después de quitar las de la lengua y las de pedir)
export const topicWords = text => contentWords(text).filter(w => !/^(recomend|conveng|interes|algo|cursill)/.test(w));
// ¿Lo que dice nombra temas que el curso de la conversación no cubre? (palabras con contenido que ni su título ni su
// temario tienen). «¿este curso aplica para bovinos?» en un curso de aves: sí → no se contesta con «requisitos».
export function notCovered(text, course) {
  const own = new Set([
    ...contentWords(course?.title || ''),
    ...contentWords(course?.syllabus || ''),
    ...contentWords((course?.aliases || []).join(' ')),
  ]);
  return contentWords(text).filter(w => !own.has(w) && !/^(conocimient|previ|requisit|nivel|experienci)/.test(w));
}

// ---- «Sí, me interesa» (botón de una plantilla de seguimiento) dicho a media conversación.
export const INTERESTED =
  /^(si )?(me interesa|me interesa el curso|me interesa mucho|estoy interesad[oa]|si estoy interesad[oa])( gracias)?$/;

// ---- Saber si la persona busca trabajo, no un curso.
export const JOBS =
  /\b(vacantes? (de|para) (trabajo|empleo|auxiliar|asistente|docente|recepcion\w*|trabajar)|empleo|busco trabajo|bolsa de trabajo|contratan|estan contratando|dar clases con ustedes|ser (docente|instructor|instructora|ponente|maestro|maestra) con ustedes|trabajar con ustedes|colaborar con ustedes)\b/;

// «Quiero inscribirme a otro curso también»: no es una inscripción a ESTE curso (revisión, A1).
export const OTHER_COURSE = /\b(otro|otra|otros) (curso|cursos|apertura|taller|diplomado)\b/;

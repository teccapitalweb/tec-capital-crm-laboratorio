// Faltas de dedo en las palabras que deciden la intención de un mensaje («inscibirme», «infomacion», «trasferencia»,
// «holaaa»). Las reglas del asistente comparan palabras exactas: una letra de menos mandaba «Si quiero inscibirme» a
// «no la tengo a la mano» (prueba con teléfonos propios, 8 dic 2026). Aquí se corrige SÓLO la palabra clave, sobre el
// texto ya normalizado (minúsculas, sin acentos), antes de aplicar las reglas. No toca lo que se guarda ni lo que se
// muestra: es una lectura.
//
// Cómo se eligió qué corregir: con los mensajes reales de clientes de una consultora (sólo palabras sueltas y conteos).
// Dos reglas de seguridad que salieron de ahí:
//  · por parecido (una letra de diferencia) sólo las palabras LARGAS y sin vecinas de verdad; las cortas chocan con
//    palabras reales («precio»/«previo», «cuesta»/«cuenta», «fecha»/«ficha», «cuanto»/«cuando») y van por lista exacta;
//  · una palabra real que se parece a una clave se deja como está (KEEP): «deposite» no es «deposito», «escribirme»
//    no es «inscribirme», «presencia» no es «presencial».

// Lista exacta: lo que se vio escrito (o su variante obvia) → la palabra que quiso decir.
const EXACT = new Map(
  Object.entries({
    // saludos
    holaa: 'hola',
    holq: 'hola',
    ola: 'hola',
    hol: 'hola',
    holi: 'hola',
    hla: 'hola',
    hoal: 'hola',
    olaa: 'hola',
    // sí / gracias / por favor
    sii: 'si',
    porfavor: 'por favor',
    oky: 'ok',
    // precio y pagos (palabras cortas: sólo lo visto)
    presio: 'precio',
    presios: 'precios',
    prcio: 'precio',
    pecio: 'precio',
    preico: 'precio',
    prezio: 'precio',
    cuesra: 'cuesta',
    cuetsa: 'cuesta',
    cuezta: 'cuesta',
    cunto: 'cuanto',
    cusnto: 'cuanto',
    kuanto: 'cuanto',
    quanto: 'cuanto',
    acuanto: 'cuanto',
    pagr: 'pagar',
    targeta: 'tarjeta',
    rembolso: 'reembolso',
    renbolso: 'reembolso',
    // fechas
    fexha: 'fecha',
    fecga: 'fecha',
    fehca: 'fecha',
    fexhas: 'fechas',
    orario: 'horario',
    orarios: 'horarios',
    // ubicación con «v»
    uvican: 'ubican',
    uvica: 'ubica',
    uvicados: 'ubicados',
    uvicacion: 'ubicacion',
    // curso / querer
    curzo: 'curso',
    cuerso: 'curso',
    cirso: 'curso',
    curs: 'curso',
    kiero: 'quiero',
    quier: 'quiero',
    qiero: 'quiero',
    quiro: 'quiero',
    // grabaciones con «v»
    gravada: 'grabada',
    gravadas: 'grabadas',
    gravado: 'grabado',
    gravados: 'grabados',
    gravacion: 'grabacion',
    gravaciones: 'grabaciones',
    gravan: 'graban',
    // información, en corto
    imfo: 'info',
    infor: 'info',
  }),
);

// Por parecido: palabras largas (7 letras o más). `far: true` admite dos letras de diferencia (sólo la familia de
// «inscribir», que es la que vende, y sólo en palabras de 10 letras o más).
const FUZZY = [
  ['inscribirme', true],
  ['inscribirnos', true],
  ['inscribirse'],
  ['inscribir'],
  ['inscripcion', true],
  ['inscripciones'],
  ['registrarme'],
  ['registrarse'],
  ['temario'],
  ['horario'],
  ['horarios'],
  ['certificado'],
  ['constancia'],
  ['descuento'],
  ['descuentos'],
  ['promocion'],
  ['requisitos'],
  ['presencial'],
  ['grabacion'],
  ['grabaciones'],
  ['informacion'],
  ['informes'],
  ['transferencia'],
  ['deposito'],
  ['comprobante'],
  ['interesa'],
  ['gracias'],
].map(([word, far]) => ({ word, far: Boolean(far) }));
const TARGETS = new Set(FUZZY.map(f => f.word));

// Palabras reales que se parecen a una clave: no se tocan.
const KEEP = new Set([
  // escribir no es inscribir
  'escribirme',
  'escribirnos',
  'escribirse',
  'escribirles',
  'describirme',
  'suscribirme',
  'suscribirse',
  'transcribir',
  'prescribir',
  // conjugaciones de verdad: «ya me inscribí» avisa que ya lo hizo, no pide inscribirse
  'inscribi',
  'inscribio',
  'inscribo',
  'inscribe',
  'inscribes',
  'inscriba',
  'inscriben',
  'inscriban',
  'inscribimos',
  'inscribieron',
  'inscribire',
  'inscribira',
  'inscribiera',
  'inscribirte',
  'inscribirlo',
  'inscribirla',
  'inscribirlos',
  'inscribirlas',
  'inscribirle',
  'inscribiria',
  // ya lo hizo (avisa de un pago o de un registro): otra intención
  'deposite',
  'deposita',
  'depositan',
  'depositos',
  'registrare',
  'registrarte',
  'registrarlo',
  'registrarla',
  'registrarnos',
  'registrarle',
  'descuentas',
  'descuenten',
  'informo',
  'registraste',
  'registraron',
  // formas de verdad de las demás
  'temarios',
  'horaria',
  'certificados',
  'certifica',
  'certifican',
  'certificador',
  'certificadora',
  'constancias',
  'instancia',
  'descuenta',
  'descuente',
  'descuentan',
  'promociones',
  'promocional',
  'promociono',
  'requisito',
  'presencia',
  'presenciales',
  'credencial',
  'grabaciones',
  'informaciones',
  'formacion',
  'inflamacion',
  'informe',
  'informen',
  'informar',
  'informa',
  'uniformes',
  'transferencias',
  'comprobantes',
  'interesan',
  'interese',
  'intereso',
  'interesar',
  'intereses',
  'interes',
  'interna',
  'gracia',
  'garcia',
  'gratis',
]);

// Distancia de edición con transposición (dos letras cambiadas de lugar cuentan una), cortada en `max`.
export function editDistance(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null,
    prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

const cache = new Map();
// Palabras cortas de trato que la gente alarga («holaaa», «siii», «graciasss»).
const COMMON = new Set(
  'hola si no ok gracias porfa buenas buenos bueno claro va sale ya que info precio costo quiero curso listo perfecto'.split(
    ' ',
  ),
);
// La palabra clave que quiso escribir, o null si la palabra no se parece a ninguna (o es una palabra de verdad).
function known(w) {
  if (EXACT.has(w)) return EXACT.get(w);
  if (TARGETS.has(w) || COMMON.has(w)) return w;
  if (w.length < 6 || KEEP.has(w)) return null;
  let best = null;
  for (const f of FUZZY) {
    const max = f.far && w.length >= 10 ? 2 : 1;
    if (Math.abs(f.word.length - w.length) > max) continue;
    const d = editDistance(w, f.word, max);
    if (d <= max && (!best || d < best.d)) best = { word: f.word, d };
  }
  return best ? best.word : null;
}
function fixWord(raw) {
  if (raw.length < 2 || !/^[a-z]+$/.test(raw)) return raw;
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  // «holaaaa», «siiii», «inscibirmeee»: tres o más letras iguales seguidas son una (ninguna palabra del español las lleva).
  // Sólo si así sale una palabra clave: «www» o un nombre con letras repetidas se quedan como llegaron.
  const squeezed = raw.replace(/([a-z])\1{2,}/g, '$1');
  const w = (squeezed !== raw && known(squeezed)) || known(raw) || raw;
  if (cache.size > 5000) cache.clear();
  cache.set(raw, w);
  return w;
}

// Texto normalizado (minúsculas, sin acentos, palabras separadas por un espacio) → el mismo, con las claves corregidas.
export const fixTypos = text =>
  String(text || '')
    .split(' ')
    .map(fixWord)
    .join(' ');

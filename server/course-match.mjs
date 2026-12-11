import { normalize, stem } from './ai-provider.mjs';

// Reconocer de qué curso habla una persona (docs/PLAN_NUMERO_POR_CONSULTORA.md). Un número de WhatsApp puede atender todos los cursos de una
// marca: el curso sale del anuncio por el que llegó, de lo que escribe o de la lista que el asistente le ofrece.
// Todo aquí trabaja con los cursos de UNA marca: nunca se compara contra cursos de otra.

// Palabras que aparecen en casi cualquier título y no distinguen un curso de otro.
const GENERIC = new Set([
  'curso',
  'cursos',
  'diplomado',
  'diplomados',
  'taller',
  'talleres',
  'seminario',
  'certificacion',
  'programa',
  'basico',
  'basica',
  'avanzado',
  'avanzada',
  'intensivo',
  'practico',
  'practica',
  'online',
  'linea',
  'introduccion',
  'para',
  'sobre',
  'desde',
  'como',
  'plan',
  'manejo',
  'nivel',
  'modulo',
]);
// «bovino», «bovinos» y «bovinas» son la misma palabra: además del plural se quita la vocal final de género.
const root = w => {
  const s = stem(w);
  return s.length >= 5 ? s.replace(/[oa]$/, '') : s;
};
const words = v => [
  ...new Set(
    normalize(v)
      .split(/\s+/)
      .filter(w => w.length >= 4 && !GENERIC.has(w))
      .map(root),
  ),
];
// Señal de que la persona habla de un curso («el de aves», «también me interesa…»), y no sólo usa una palabra que coincide con un título.
const CUE =
  /\b(curso|cursos|diplomado|taller|el de|la de|los de|las de|el otro|otro|tambien|cambiar|cambio|cambiame|mejor|informacion|info|informes|interesa)\b/;
// Señal ESPECÍFICA de curso, para cambiar el curso que una conversación ya tiene desde el mensaje que inició un recorrido
// (`strict: 'course'`): «curso de…», «el de…», «cambiar a…», «mejor el de…», «diplomado de…». Los genéricos «info»,
// «información» o «me interesa», que están en casi cualquier primer mensaje, no bastan solos.
const COURSE_CUE =
  /\b((curso|cursos|diplomado|diplomados|taller|talleres|seminario) (de|del|sobre|en)|(el|la|los|las) de|el otro|la otra|cambia(r|me)? (a|al|de)|mejor (el|la) de)\b/;

const AUDIENCE =
  /\b((es|son|esta|sirve|aplica) (solo |solamente |nada mas |unicamente )?(para|a) (medicos|veterinari\w*|mvz|estudiantes?|tecnicos?|auxiliares|profesionales|quien|quienes|cualquiera|principiantes|personas)|para quien(es)? (es|son|esta)|dirigido (a|para))\b/;

// Sólo interpretamos abreviaturas en la lista disponible de la propia marca.
export function courseMentions(list, text) {
  let plain = normalize(text).replace(/\s+/g, ' ').trim();
  const titles = list.map(k => normalize(k.title).trim().replace(/\s+/g, ' '));
  const counts = new Map();
  for (const title of titles)
    for (const word of new Set(title.split(' '))) counts.set(word, (counts.get(word) || 0) + 1);
  // No sustituir una palabra que figure literalmente en otro título ni adivinar entre dos especialidades iguales.
  const aliases = new Map([
    ['citolojia', 'citologia'],
    ['cito', 'citologia'],
    ['derma', 'dermatologia'],
    ['dermato', 'dermatologia'],
    ['dermatolojia', 'dermatologia'],
  ]);
  plain = plain.replace(/\b(?:citolojia|cito|derma|dermato|dermatolojia)\b/g, (word, offset) => {
    if (word === 'cito' && /\bcito (?:a|al|lo|textualmente|sus|tus|las|los)\b/.test(plain.slice(offset))) return word;
    const full = aliases.get(word);
    return !counts.has(word) && counts.get(full) === 1 ? full : word;
  });
  const named = list.filter((_, i) => {
    const title = titles[i],
      first = title.split(' ')[0];
    // «Primeros», «manejo» o «medicina» por sí solos no identifican una edición.
    return (
      (' ' + plain + ' ').includes(' ' + title + ' ') ||
      (first.endsWith('logia') && counts.get(first) === 1 && plain.split(' ').includes(first))
    );
  });
  return { plain, named };
}

// Cursos activos de la marca que tienen una edición disponible, por título. Es la lista que se ofrece y contra la que se reconoce.
export function brandCourses(db, catalogue, brandId) {
  const editions = db
    .prepare(
      "SELECT e.* FROM editions e JOIN courses k ON k.id=e.course_id WHERE e.brand_id=? AND e.status='published' AND k.active=1 ORDER BY e.starts_at IS NULL,e.starts_at",
    )
    .all(brandId)
    .filter(e => {
      try {
        return !catalogue.editionState(e);
      } catch {
        return false;
      }
    });
  const out = [];
  for (const k of db
    .prepare('SELECT id,title FROM courses WHERE brand_id=? AND active=1 ORDER BY title')
    .all(brandId)) {
    const e = editions.find(x => x.course_id === k.id);
    if (e) out.push({ id: k.id, title: k.title, editionId: e.id });
  }
  return out;
}

// El curso que nombra el texto, o null si no nombra ninguno o nombra varios por igual. Cuenta las palabras del título que SÓLO tiene ese curso
// dentro de la marca («aves», «perros»); una palabra compartida («nutrición» en dos cursos) no decide. `strict` es para cambiar de curso a media
// conversación: además de la palabra hace falta una señal («el de…», «curso», «también») o dos palabras propias, para que «tengo 200 aves» no cambie nada.
export function matchCourse(list, text, { strict = false } = {}) {
  const plain = normalize(text).replace(/\s+/g, ' ').trim(),
    said = new Set(words(text));
  if (!said.size || !list.length) return null;
  const bags = list.map(k => words(k.title)),
    freq = new Map();
  for (const b of bags) for (const w of b) freq.set(w, (freq.get(w) || 0) + 1);
  let best = null,
    tie = false;
  list.forEach((k, i) => {
    const own = bags[i].filter(w => freq.get(w) === 1 && said.has(w)).length;
    if (!own) return;
    // `strict: 'course'` (cambiar el curso que ya tiene la conversación desde un recorrido): dos palabras propias, o
    // una señal específica de curso más una propia; `strict: true`, cualquier señal (como siempre).
    if (strict && own < 2 && !(strict === 'course' ? COURSE_CUE : CUE).test(plain)) return;
    const score = own * 10 + bags[i].filter(w => said.has(w)).length;
    if (!best || score > best.score) {
      best = { course: k, score };
      tie = false;
    } else if (score === best.score) tie = true;
  });
  if (best && !tie) return best.course;
  if (best) return null;
  // Sin ninguna palabra propia («manejo clínico de reptiles»: «clínico» y «reptiles» están en varios cursos) gana el curso que
  // junta MÁS palabras del mensaje, si son dos o más y ningún otro llega a tantas; con una sola palabra compartida sigue sin decidir.
  // A media conversación hace falta además la señal de curso, como siempre.
  if (strict && !(strict === 'course' ? COURSE_CUE : CUE).test(plain)) return null;
  const overlap = bags.map(b => b.filter(w => said.has(w)).length),
    top = Math.max(0, ...overlap);
  if (top < 2 || overlap.filter(n => n === top).length !== 1) return null;
  return list[overlap.indexOf(top)];
}

// Una rectificación identifica su destino antes de la siguiente pregunta, que puede volver a mencionar el curso anterior.
export function correctedCourse(list, text) {
  // En una ráfaga, la última rectificación explícita prevalece sobre el primer curso.
  if (String(text).includes('\n')) {
    for (const line of String(text).split('\n').reverse()) {
      const found = correctedCourse(list, line);
      if (found) return found;
    }
    return null;
  }
  const correction =
    /^\s*(?:perd[oó]n\s*[,.:]?\s*)?(?:me equivoqu[eé]\s*[,.:]?\s*era|quise decir|me refer[ií]a a|mejor)\s+(?:(?:el curso de|el de)\s+)?([^.,;¿?!\n]+)/iu.exec(
      text,
    );
  if (!correction) return null;
  const target = normalize(correction[1]).trim().replace(/\s+/g, ' ');
  const match = matchCourse(list, target);
  if (!match) return null;
  const title = normalize(match.title).trim().replace(/\s+/g, ' ');
  return title === target || title.startsWith(target + ' ') ? match : null;
}

// Cuando el texto nombra algo que comparten varios cursos («el de reptiles», «el de perros y gatos») y ninguno gana: esos cursos, para preguntar
// «¿cuál de estos?» en lugar de repetir la lista completa. Vacío si no nombra nada, y también si son demasiados para ser una lista corta.
// `strict: 'course'` pide la señal específica de curso («curso de…», «el de…»), como matchCourse: es la que usa un recorrido
// para no pasar de largo con el curso que la conversación ya tenía cuando el mensaje pide otro.
export function candidates(list, text, { strict = false, max = 6 } = {}) {
  const plain = normalize(text).replace(/\s+/g, ' ').trim(),
    said = new Set(words(text));
  if (!said.size || list.length < 2) return [];
  if (strict && !(strict === 'course' ? COURSE_CUE : CUE).test(plain)) return [];
  // «¿Es para médicos veterinarios o también estudiantes?» pregunta para quién es el curso, no pide otro curso: «veterinarios»
  // coincide con varios títulos, pero no es un tema (prueba de GlobalVet del 11 dic 2026, salía la lista de 4 cursos).
  if (AUDIENCE.test(plain)) return [];
  const scored = list.map(k => ({ k, n: words(k.title).filter(w => said.has(w)).length })).filter(x => x.n > 0),
    top = Math.max(0, ...scored.map(x => x.n)),
    some = scored.filter(x => x.n === top).map(x => x.k);
  return some.length >= 2 && some.length <= max ? some : [];
}

// «2» después de una lista numerada: el curso que ESA lista mostraba en el renglón 2 (se lee del propio mensaje, así vale para la lista completa
// y para una corta, y no depende de que el catálogo siga en el mismo orden).
// También en palabras, como contesta la gente por WhatsApp: «el segundo», «la primera», «opción 2», «el 2», «número 3»,
// «la última», «2️⃣», «el segundo por favor». Nunca un número dentro de otra frase («2 personas», «el precio es 2 mil»).
const ORDINALS = {
  primer: 1,
  primero: 1,
  primera: 1,
  segundo: 2,
  segunda: 2,
  tercer: 3,
  tercero: 3,
  tercera: 3,
  cuarto: 4,
  cuarta: 4,
  quinto: 5,
  quinta: 5,
  sexto: 6,
  sexta: 6,
  septimo: 7,
  septima: 7,
  octavo: 8,
  octava: 8,
  noveno: 9,
  novena: 9,
  decimo: 10,
  decima: 10,
};
const CHOICE =
  /^(?:el|la|lo|los|las|opcion|la opcion|el numero|numero|num|no|el de|la de|quiero el|quiero la|quiero|me interesa el|me interesa la|me interesa|elijo|elijo el|elijo la|dame el|dame la|escojo|escojo el|escojo la)?\s*(\d{1,2}|[a-z]+)\s*(?:[.)]|opcion|por favor|porfa|pls|gracias)?\s*$/;
export const chosenIndex = (text, count = 99) => {
  const plain = normalize(String(text || ''))
    .replace(/[\uFE0F\u20E3]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[¡!¿?,;:*_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = CHOICE.exec(plain);
  if (!m) return null;
  const word = m[1];
  if (/^\d{1,2}$/.test(word)) return Number(word);
  if (word === 'ultimo' || word === 'ultima') return count;
  return ORDINALS[word] ?? null;
};
export const byNumber = (list, text, shown = '') => {
  const lines = [...String(shown || '').matchAll(/^(\d{1,2})\. (.+)$/gm)];
  if (!lines.length) return null;
  const n = chosenIndex(text, Math.max(...lines.map(l => Number(l[1]))));
  if (!n) return null;
  const line = lines.find(l => Number(l[1]) === n);
  return line ? list.find(k => k.title === line[2].trim()) || null : null;
};

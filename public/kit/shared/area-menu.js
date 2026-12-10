/**
 * Los renglones de la lista «¿Qué área te interesa?» (docs/PLAN_CARRUSEL_POR_AREA.md). Puro, sin DOM: lo usan el
 * asistente (server/lib/course-areas.mjs) y la vista previa de la pantalla «Áreas de cursos», para que lo que enseña
 * «Así le llega» sea exactamente lo que se manda.
 *
 * WhatsApp no deja poner imágenes ni colores en una lista: cada renglón lleva un título de hasta 24 letras y una
 * descripción de hasta 72, y la lista un encabezado de hasta 60. Con los emojis de la marca encendidos, cada área lleva
 * el emoji que corresponde a su nombre; la descripción dice cuántos cursos tiene y los primeros que caben.
 */
export const OTHERS = 'Otros cursos';
export const TITLE_MAX = 24;
export const DESCRIPTION_MAX = 72;
export const HEADER_MAX = 60;
// Lo fijo de la lista (maqueta aprobada por el dueño el 10 dic 2026): el botón que abre la lista, el título de la sección y
// el pie del mensaje. WhatsApp: botón hasta 20, sección hasta 24, pie hasta 60.
export const BUTTON = 'Elegir área';
export const SECTION = 'Elige tu área';
export const FOOTER = 'Escríbeme tu duda cuando quieras';

const plain = s =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// El primero que coincide gana: «Bovinos y granja» es de bovinos antes que de aves.
const EMOJIS = [
  [/\botros\b/, '📚'],
  [/\b(?:mascota|perro|gato|canin|felin|compania)/, '🐶'],
  [/\b(?:bovin|vaca|ganad|lecher)/, '🐄'],
  [/\b(?:equin|caball)/, '🐴'],
  [/\b(?:porcin|cerdo)/, '🐷'],
  [/\b(?:granja|gallin|aves?\b|pollo|avicol)/, '🐔'],
  [/\b(?:reptil|exotic|no convencional)/, '🦎'],
  [/\b(?:pez|peces|acuicult|camaron|tilapia|acuatic)/, '🐟'],
  [/\b(?:fauna|silvestre)/, '🦌'],
  [/\b(?:laborator|diagnost|analisis)/, '🧪'],
  [/\b(?:dental|odonto|diente)/, '🦷'],
  [/\b(?:fisio|rehabilit|deport)/, '💪'],
  [/\b(?:piel|derma|estetic|cosmet|belleza)/, '✨'],
  [/\b(?:nutric|alimenta)/, '🥗'],
  [/\b(?:agro|cultivo|planta|suelo|agricol)/, '🌱'],
  [/\b(?:ambient|ecolog)/, '🌎'],
  [/\b(?:cirug|quirurg|clinic|medic|salud)/, '🩺'],
];

/** El emoji de un área por su nombre («Mascotas» → 🐶); 🎓 si ninguno coincide. */
export function areaEmoji(name) {
  const p = plain(name);
  return EMOJIS.find(([re]) => re.test(p))?.[1] || '🎓';
}

/** El título del renglón: con emoji si la marca los usa y si cabe en las 24 letras. */
export function areaTitle(name, emojis = true) {
  const withEmoji = areaEmoji(name) + ' ' + name;
  return emojis && withEmoji.length <= TITLE_MAX ? withEmoji : name;
}

// El nombre corto de un curso: hasta la primera palabra de enlace («Medicina clínica en animales…» → «Medicina
// clínica»). Si el título empieza con una de ellas o no tiene ninguna, va completo.
const shortTitle = title => {
  const t = String(title || '').trim();
  const m = / (?:en|para|de|del|y|con|a|al|e) /.exec(t);
  return m && m.index > 0 ? t.slice(0, m.index) : t;
};

/** «14 dic»: el día del próximo inicio, corto, en la zona de la apertura. null si no hay fecha válida. */
export function shortDay(at, zone) {
  if (!Number.isFinite(Number(at)) || !at) return null;
  try {
    return new Intl.DateTimeFormat('es-MX', {
      day: 'numeric',
      month: 'short',
      timeZone: zone || 'America/Mexico_City',
    })
      .format(Number(at))
      .replace('.', '');
  } catch {
    return null;
  }
}

/**
 * «8 cursos · el próximo inicia el 14 dic» cuando se sabe el próximo inicio del área; si no, «8 cursos · Dermatología
 * veterinaria, Esterilización quirúrgica y más». Siempre en 72 letras o menos.
 */
export function areaDescription(titles, next = null) {
  const n = titles.length;
  const head = n === 1 ? '1 curso' : n + ' cursos';
  if (next) {
    const withDay = head + ' · ' + (n === 1 ? 'inicia el ' : 'el próximo inicia el ') + next;
    if (withDay.length <= DESCRIPTION_MAX) return withDay;
  }
  const picked = [];
  for (const t of titles.map(shortTitle)) {
    const next = [...picked, t].join(', ');
    const rest = picked.length + 1 < n ? ' y más' : '';
    if ((head + ' · ' + next + rest).length <= DESCRIPTION_MAX) picked.push(t);
  }
  if (!picked.length) return head;
  return head + ' · ' + picked.join(', ') + (picked.length < n ? ' y más' : '');
}

/**
 * Los renglones y el encabezado de la lista. `groups` son [{name, titles, next}] en el orden en que se ofrecen (`next`:
 * el próximo inicio del área ya dicho corto, «14 dic», o null); `total` es el número de cursos de la marca.
 */
export function areaMenuRows(groups, total, { emojis = true, brandName = '' } = {}) {
  const rows = groups.map((g, i) => ({
    id: 'area:' + (i + 1),
    title: areaTitle(g.name, emojis),
    description: areaDescription(g.titles, g.next || null),
  }));
  const all = (emojis ? '🎓 ' : '') + (total === 1 ? 'Ver el curso' : 'Ver los ' + total + ' cursos');
  const of = brandName ? 'Todo el catálogo de ' + brandName : 'Todo el catálogo';
  rows.push({
    id: 'area:all',
    title: all.length <= TITLE_MAX ? all : 'Ver todos',
    description: of.length <= DESCRIPTION_MAX ? of : 'Todo el catálogo',
  });
  const header = brandName ? (emojis ? '🎓 ' : '') + 'Cursos de ' + brandName : '';
  return {
    rows,
    header: header.length <= HEADER_MAX ? header : '',
    button: BUTTON,
    section: SECTION,
    footer: FOOTER,
  };
}

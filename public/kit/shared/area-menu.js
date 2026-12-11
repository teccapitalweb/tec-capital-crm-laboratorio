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

/** «8 cursos · Dermatología veterinaria, Esterilización quirúrgica y más», en 72 letras o menos. */
export function areaDescription(titles) {
  const n = titles.length;
  const head = n === 1 ? '1 curso' : n + ' cursos';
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
 * Los renglones y el encabezado de la lista. `groups` son [{name, titles}] en el orden en que se ofrecen; `total` es el
 * número de cursos de la marca.
 */
export function areaMenuRows(groups, total, { emojis = true, brandName = '' } = {}) {
  const rows = groups.map((g, i) => ({
    id: 'area:' + (i + 1),
    title: areaTitle(g.name, emojis),
    description: areaDescription(g.titles),
  }));
  const all = (emojis ? '📋 ' : '') + 'Ver todos';
  const of = brandName ? 'Los ' + total + ' cursos de ' + brandName : 'Los ' + total + ' cursos';
  rows.push({
    id: 'area:all',
    title: all,
    description: of.length <= DESCRIPTION_MAX ? of : 'Los ' + total + ' cursos',
  });
  const header = brandName ? 'Cursos de ' + brandName : '';
  return { rows, header: header.length <= HEADER_MAX ? header : '' };
}

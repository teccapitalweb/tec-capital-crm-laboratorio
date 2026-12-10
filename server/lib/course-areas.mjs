// Áreas de cursos (docs/PLAN_CARRUSEL_POR_AREA.md). Quien escribe «Hola» a un número que atiende toda la marca recibe
// «¿Qué área te interesa?» como lista para tocar; al tocar un área le llegan sólo los cursos de esa área, como carrusel
// con el flyer aprobado de cada uno (o, si a alguno le falta flyer, como lista para tocar); al tocar «Ver curso» recibe
// la ficha de siempre. El texto que guarda el CRM lleva las mismas opciones numeradas, así que escribir «2» o el nombre
// también funciona, y en el laboratorio (que no muestra listas ni carruseles) se lee igual.
//
// Sólo lee. El área de cada curso la elige una persona (Catálogo → Áreas de cursos); sin áreas no cambia nada.
import { areaMenuRows, shortDay } from '../../public/kit/shared/area-menu.js';
import { normalize } from '../ai-provider.mjs';
import { chosenIndex } from '../course-match.mjs';
import { isRealBrand } from './real-mode.mjs';

export const AREA_MAX = 24; // un renglón de lista de WhatsApp
export const OTHERS = 'Otros cursos';
const MAX_GROUPS = 9; // 9 áreas + «Ver todos» = 10 renglones, el máximo de una lista
const CARDS = { min: 2, max: 10 }; // carrusel de Meta
export const AREA_ID = /^area:(\d{1,2}|all)$/;
export const COURSE_ID = /^course:([A-Za-z0-9_-]{1,64})$/;

const plain = t =>
  normalize(String(t || ''))
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Limpia el nombre de un área: espacios, largo y que no esté vacío. null si no hay nombre (= sin área).
export function cleanArea(value) {
  const name = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) return null;
  if (name.length > AREA_MAX)
    throw Object.assign(Error('El nombre del área es de ' + AREA_MAX + ' letras como mucho.'), { field: 'area' });
  return name;
}

// El área de cada curso de la marca: Map(courseId → área).
export function areasOf(db, brandId) {
  return new Map(
    db
      .prepare('SELECT course_id,area FROM course_areas WHERE brand_id=?')
      .all(brandId)
      .map(r => [r.course_id, r.area]),
  );
}

// Los cursos que se ofrecen (brandCourses) agrupados por área: [{name, courses}], las áreas con más cursos primero y,
// a igual número, por nombre; los cursos sin área van al final en «Otros cursos». null si no hay al menos dos grupos
// (entonces se pregunta con la lista de cursos de siempre) o si son más de los que caben en una lista.
export function areaGroups(db, list, brandId) {
  const areas = areasOf(db, brandId);
  if (!areas.size || list.length < 2) return null;
  const byName = new Map();
  for (const k of list) {
    const name = areas.get(k.id) || OTHERS;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(k);
  }
  const groups = [...byName]
    .map(([name, courses]) => ({ name, courses }))
    .sort((a, b) =>
      a.name === OTHERS
        ? 1
        : b.name === OTHERS
          ? -1
          : b.courses.length - a.courses.length || a.name.localeCompare(b.name, 'es'),
    );
  return groups.length >= 2 && groups.length <= MAX_GROUPS ? groups : null;
}

// ¿Qué área eligió? Contra las áreas que se le mostraron (`shown`, en ese orden): el renglón que tocó (`area:N`,
// `area:all`), el número o el nombre del área. 'all' = pidió ver todos los cursos; null = no eligió un área.
export function pickArea(groups, shown, text, tapped = null) {
  if (!groups?.length || !shown?.length) return null;
  const find = name => groups.find(g => g.name === name) || null;
  const tap = AREA_ID.exec(String(tapped || ''));
  if (tap) return tap[1] === 'all' ? 'all' : find(shown[Number(tap[1]) - 1]);
  const said = plain(text);
  if (!said) return null;
  const n = chosenIndex(text, shown.length + 1);
  if (n) return n === shown.length + 1 ? 'all' : n <= shown.length ? find(shown[n - 1]) : null;
  if (
    /^(?:ver |mostrar |quiero ver |dame )?(?:todos(?: los cursos)?|la lista(?: completa)?|lista completa|todos los cursos|los \d+ cursos|el curso)$/.test(
      said,
    )
  )
    return 'all';
  const exact = shown.filter(name => plain(name) === said || plain(name).replace(/ cursos$/, '') === said);
  if (exact.length === 1) return find(exact[0]);
  // «el de mascotas», «reptiles»: una palabra del nombre del área (de 4 letras o más) que sólo tiene esa área
  const words = new Set(said.split(' ').filter(w => w.length >= 4));
  const hits = shown.filter(name =>
    plain(name)
      .split(' ')
      .some(w => w.length >= 4 && w !== 'cursos' && words.has(w)),
  );
  return hits.length === 1 ? find(hits[0]) : null;
}

// El id del renglón o botón que tocó la persona en WhatsApp (messages.reply), o null.
export function tappedId(db, messageId) {
  try {
    const r = db.prepare('SELECT reply FROM messages WHERE id=?').get(messageId)?.reply;
    const x = r ? JSON.parse(r) : null;
    return typeof x?.id === 'string' ? x.id : null;
  } catch {
    return null;
  }
}

const day = (t, zone) =>
  new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', timeZone: zone || 'America/Mexico_City' }).format(
    t,
  );
const cut = (t, n) => (t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…');

// El flyer que puede llevar la tarjeta del curso: el aprobado y vigente de su edición para WhatsApp (el mismo que manda
// la ficha), nunca uno de demostración en una marca real. Devuelve el id del archivo de la biblioteca o null.
export function cardFlyer(db, catalogue, brandId, k) {
  const real = isRealBrand(db, brandId);
  for (const f of db
    .prepare(
      "SELECT f.*,l.builtin_id,l.mime FROM flyers f JOIN library_files l ON l.id=f.file_id WHERE f.edition_id=? AND f.brand_id=? AND f.status='approved' AND f.channel IN ('all','whatsapp') ORDER BY f.updated_at DESC,f.id",
    )
    .all(k.editionId, brandId)) {
    if (real && f.builtin_id) continue;
    if (!['image/jpeg', 'image/png'].includes(f.mime)) continue;
    try {
      if (catalogue.flyerState(f) === 'Listo para enviar') return f.file_id;
    } catch {}
  }
  return null;
}

// Lo que sale por WhatsApp con los cursos de un área (columna messages.interactive): un carrusel si cada curso tiene su
// flyer y son de 2 a 10; si no, una lista para tocar (hasta 10). En los dos, tocar lleva el id `course:<id>`. La lista va
// también como plan B por si Meta rechaza el carrusel. null si no cabe en ninguno (sale sólo el texto numerado).
export function areaInteractive(db, catalogue, brandId, group, { body, listBody, emojis = true }) {
  const courses = group.courses;
  if (courses.length > 10) return null;
  const editions = new Map(
    courses.map(k => [k.id, db.prepare('SELECT starts_at,timezone FROM editions WHERE id=?').get(k.editionId)]),
  );
  const list = {
    type: 'list',
    body: listBody,
    button: 'Ver cursos',
    sections: [
      {
        rows: courses.map(k => {
          const e = editions.get(k.id);
          return {
            id: 'course:' + k.id,
            title: cut(k.title, 24),
            description: cut(
              k.title.length > 24 ? k.title : e?.starts_at ? 'Inicia el ' + day(e.starts_at, e.timezone) : k.title,
              72,
            ),
          };
        }),
      },
    ],
  };
  const flyers = courses.map(k => cardFlyer(db, catalogue, brandId, k));
  if (courses.length < CARDS.min || courses.length > CARDS.max || flyers.some(f => !f)) return list;
  return {
    type: 'carousel',
    body,
    cards: courses.map((k, i) => {
      const e = editions.get(k.id),
        title = emojis ? '*' + cut(k.title, 120) + '*' : cut(k.title, 120),
        when = e?.starts_at ? (emojis ? '📅 ' : '') + 'Inicia el ' + day(e.starts_at, e.timezone) : '';
      return {
        courseId: k.id,
        fileId: flyers[i],
        text: cut(title + (when ? '\n' + when : ''), 160),
        button: { id: 'course:' + k.id, title: 'Ver curso' },
      };
    }),
    list,
  };
}

// El próximo inicio entre unos cursos (los que se ofrecen, con su edición): { at, timezone } de la apertura que arranca
// primero desde ahora, o null si ninguna tiene fecha por venir. Sólo lee el catálogo: nunca se inventa una fecha.
export function nextStart(db, courses, now = Date.now()) {
  let best = null;
  for (const k of courses || []) {
    if (!k?.editionId) continue;
    const e = db.prepare('SELECT starts_at,timezone FROM editions WHERE id=?').get(k.editionId);
    if (!e || !Number.isFinite(e.starts_at) || e.starts_at < now) continue;
    if (!best || e.starts_at < best.at) best = { at: e.starts_at, timezone: e.timezone };
  }
  return best;
}

// La lista de áreas para tocar (columna messages.interactive): un renglón por área con cuántos cursos tiene y cuándo
// inicia el próximo y, al final, «Ver los N cursos». Con `db` se busca el próximo inicio de cada área.
export function areaMenuInteractive(groups, body, total, { emojis = true, brandName = '', db = null } = {}) {
  // Los renglones (emoji, descripción) y el encabezado salen del mismo módulo que usa la vista previa de la pantalla.
  const { rows, header, button, section, footer } = areaMenuRows(
    groups.map(g => {
      const next = db ? nextStart(db, g.courses) : null;
      return { name: g.name, titles: g.courses.map(k => k.title), next: next && shortDay(next.at, next.timezone) };
    }),
    total,
    { emojis, brandName },
  );
  return {
    type: 'list',
    ...(header ? { header } : {}),
    body,
    footer,
    button,
    sections: [{ title: section, rows }],
  };
}

// ---- Imagen de bienvenida (docs/PLAN_CARRUSEL_POR_AREA.md, «Imagen de bienvenida»): una imagen de la biblioteca de la
// marca que sale como mensaje aparte justo antes del saludo con la lista de áreas (WhatsApp no deja poner imagen dentro
// de una lista). Sólo JPG o PNG de hasta 5 MB: lo que WhatsApp acepta como imagen.
export const WELCOME_MIME = ['image/jpeg', 'image/png'];
export const WELCOME_MAX_BYTES = 5 * 1024 * 1024;
const usable = f => Boolean(f && WELCOME_MIME.includes(f.mime) && !(f.size > WELCOME_MAX_BYTES));

// Las imágenes de la biblioteca de la marca que sirven de bienvenida (sin el arte de demostración), la más reciente primero.
export function welcomeChoices(db, brandId) {
  return db
    .prepare(
      "SELECT id,filename,mime,size FROM library_files WHERE brand_id=? AND mime IN ('image/jpeg','image/png') AND builtin_id IS NULL ORDER BY created_at DESC LIMIT 60",
    )
    .all(brandId)
    .filter(usable)
    .map(f => ({ id: f.id, filename: f.filename }));
}

// Un archivo de ESTA marca que sirve de bienvenida, o null.
export function welcomeFile(db, brandId, fileId) {
  if (!fileId) return null;
  const f = db
    .prepare('SELECT id,filename,mime,size FROM library_files WHERE id=? AND brand_id=?')
    .get(String(fileId), brandId);
  return usable(f) ? f : null;
}

// Lo guardado para la marca: {fileId, updatedAt} (fileId null si no hay imagen o el archivo ya no sirve).
export function welcomeSetting(db, brandId) {
  let row = null;
  try {
    row = db.prepare('SELECT welcome_file_id,updated_at FROM course_area_settings WHERE brand_id=?').get(brandId);
  } catch {
    row = null;
  }
  return {
    fileId: row && welcomeFile(db, brandId, row.welcome_file_id) ? row.welcome_file_id : null,
    updatedAt: row?.updated_at || 0,
  };
}

// La imagen que acompaña el saludo de esta conversación: la de la marca, salvo que ya le haya llegado en las últimas 24
// horas (un «Hola» repetido vuelve a dar el menú, pero no la misma imagen otra vez).
export function welcomeFor(db, c, now = Date.now()) {
  const { fileId } = welcomeSetting(db, c.brand_id);
  if (!fileId) return null;
  const sent = db
    .prepare(
      "SELECT 1 FROM messages WHERE conversation_id=? AND sender_kind='automation' AND created_at>? AND json_extract(flyer_snapshot,'$.libraryFileId')=? LIMIT 1",
    )
    .get(c.id, now - 24 * 60 * 60 * 1000, fileId);
  return sent ? null : fileId;
}

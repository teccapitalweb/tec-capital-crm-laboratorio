// Áreas de cursos (docs/PLAN_CARRUSEL_POR_AREA.md): el área de cada curso de una marca. Con dos áreas o más, quien
// escribe «Hola» a un número que atiende toda la marca recibe «¿Qué área te interesa?» como lista para tocar y, al
// elegir, sólo los cursos de esa área como carrusel con su flyer. Sin áreas, todo sigue como antes.
//
// Rutas (con sesión del equipo; alcance por marca):
//   GET /api/course-areas                {canManage, maxLength, brands[]}: cada marca con sus cursos (área, si se
//                                        ofrece hoy y si su flyer puede ir en el carrusel), las áreas que ya usa y
//                                        cómo queda el menú
//   PUT /api/course-areas/:brandId       {areas: {courseId: 'Área' | ''}, expectedVersion} → guarda (sólo administración)
//   PUT /api/course-areas/:brandId/welcome-image  {fileId | null, expectedVersion} → la imagen de bienvenida que sale
//                                        justo antes del saludo (una imagen JPG o PNG de la biblioteca de la marca;
//                                        null la quita). Sólo administración.
// Tiempo real: 'course_areas.changed' {brandId}.
import { brandCourses } from '../../course-match.mjs';
import {
  areaGroups,
  areasOf,
  cardFlyer,
  cleanArea,
  nextStart,
  welcomeChoices,
  welcomeFile,
  welcomeSetting,
} from '../../lib/course-areas.mjs';
import { areaQuestion } from '../../reply-copy.mjs';
import { AREA_MAX } from '../../lib/course-areas.mjs';

const BRAND_ID = /^\/api\/course-areas\/([A-Za-z0-9_-]{1,64})$/;
const WELCOME = /^\/api\/course-areas\/([A-Za-z0-9_-]{1,64})\/welcome-image$/;
const fileUrl = id => '/api/library/files/' + id;

export default {
  name: 'course-areas',
  create(host) {
    const { db, fail, json, body, audit, transaction } = host;
    const { crm, catalogue } = host.services;
    const isAdmin = user => user?.role === 'admin';
    const scope = (user, brandId) => {
      const brand = crm.brandsFor(user).find(b => b.id === brandId);
      if (!brand) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      return brand;
    };
    // La versión de lo guardado: cambia con cualquier área que alguien ponga o quite.
    const versionOf = brandId =>
      db
        .prepare('SELECT course_id,area,updated_at FROM course_areas WHERE brand_id=? ORDER BY course_id')
        .all(brandId)
        .map(r => r.course_id + '=' + r.area + '@' + r.updated_at)
        .join('|') || 'vacio';
    const emit = brandId => {
      try {
        host.realtime.emit('course_areas.changed', { brandId, data: { brandId } });
      } catch {}
    };

    function card(brand) {
      const areas = areasOf(db, brand.id),
        offered = brandCourses(db, catalogue, brand.id),
        byId = new Map(offered.map(k => [k.id, k]));
      const courses = db
        .prepare('SELECT id,title FROM courses WHERE brand_id=? AND active=1 ORDER BY title')
        .all(brand.id)
        .map(k => {
          const o = byId.get(k.id);
          // el inicio de su apertura (si es por venir): la vista previa dice cuándo inicia el próximo de cada área
          const next = o ? nextStart(db, [o]) : null;
          return {
            id: k.id,
            title: k.title,
            area: areas.get(k.id) || '',
            offered: Boolean(o),
            flyer: o ? Boolean(cardFlyer(db, catalogue, brand.id, o)) : false,
            startsAt: next?.at || null,
            timezone: next?.timezone || null,
          };
        });
      const groups = areaGroups(db, offered, brand.id);
      let multi = false;
      try {
        multi = Boolean(
          db.prepare('SELECT 1 FROM wa_numbers WHERE brand_id=? AND multi=1 AND enabled=1 LIMIT 1').get(brand.id),
        );
      } catch {}
      const emojis = Boolean(
        (db.prepare('SELECT emojis FROM reply_settings WHERE brand_id=?').get(brand.id) || { emojis: 1 }).emojis,
      );
      const welcome = welcomeSetting(db, brand.id),
        welcomeName = welcome.fileId ? welcomeFile(db, brand.id, welcome.fileId)?.filename : null;
      return {
        brandId: brand.id,
        brandName: brand.name,
        // la imagen de bienvenida (sale como mensaje aparte justo antes del saludo) y las que se pueden elegir
        welcome: {
          fileId: welcome.fileId,
          url: welcome.fileId ? fileUrl(welcome.fileId) : null,
          filename: welcomeName || null,
          version: String(welcome.updatedAt),
        },
        welcomeChoices: welcomeChoices(db, brand.id).map(f => ({ ...f, url: fileUrl(f.id) })),
        // el saludo tal como lo manda el asistente (sin el nombre de la persona, que sólo se sabe en el chat)
        greeting: areaQuestion(brand.name, {
          ctx: { style: { emojis } },
          total: offered.length,
          next: nextStart(db, offered),
        }),
        version: versionOf(brand.id),
        courses,
        names: [...new Set(areas.values())].sort((a, b) => a.localeCompare(b, 'es')),
        multi,
        // los emojis de la marca (Operación → Seguimientos): sin ellos, la lista de áreas va sin emoji
        emojis,
        menu: groups
          ? groups.map(g => ({
              name: g.name,
              courses: g.courses.map(k => k.title),
              carousel:
                g.courses.length >= 2 &&
                g.courses.length <= 10 &&
                g.courses.every(k => courses.find(x => x.id === k.id)?.flyer),
            }))
          : null,
      };
    }

    function view(user) {
      host.requireStaff(user);
      return { canManage: isAdmin(user), maxLength: AREA_MAX, brands: crm.brandsFor(user).map(card) };
    }

    function save(user, brandId, input) {
      host.requireAdmin(user);
      const brand = scope(user, brandId);
      if (typeof input?.expectedVersion !== 'string' || input.expectedVersion !== versionOf(brandId))
        throw fail(409, 'Alguien cambió las áreas de esta marca mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const areas = input.areas;
      if (!areas || typeof areas !== 'object' || Array.isArray(areas))
        throw fail(400, 'Manda el área de cada curso.', { field: 'areas' });
      const own = new Set(
        db
          .prepare('SELECT id FROM courses WHERE brand_id=?')
          .all(brandId)
          .map(k => k.id),
      );
      const changes = [];
      for (const [courseId, value] of Object.entries(areas)) {
        if (!own.has(courseId)) throw fail(404, 'Ese curso no es de esta marca.', { code: 'not_found' });
        let name;
        try {
          name = cleanArea(value);
        } catch (e) {
          throw fail(400, e.message, { field: 'area', details: { courseId } });
        }
        changes.push([courseId, name]);
      }
      const t = Date.now();
      transaction(db, () => {
        for (const [courseId, name] of changes) {
          if (!name) db.prepare('DELETE FROM course_areas WHERE course_id=? AND brand_id=?').run(courseId, brandId);
          else
            db.prepare(
              `INSERT INTO course_areas(course_id,brand_id,area,updated_by,updated_at) VALUES(?,?,?,?,?)
               ON CONFLICT(course_id) DO UPDATE SET area=excluded.area,updated_by=excluded.updated_by,updated_at=excluded.updated_at
               WHERE course_areas.area IS NOT excluded.area`,
            ).run(courseId, brandId, name, user.id, t);
        }
      });
      audit(user, 'course_areas.saved', brandId);
      emit(brandId);
      return card(brand);
    }

    function saveWelcome(user, brandId, input) {
      host.requireAdmin(user);
      const brand = scope(user, brandId);
      if (
        typeof input?.expectedVersion !== 'string' ||
        input.expectedVersion !== String(welcomeSetting(db, brandId).updatedAt)
      )
        throw fail(409, 'Alguien cambió la imagen de bienvenida mientras tanto. Recarga para ver la versión actual.', {
          code: 'stale_record',
        });
      const wanted = input.fileId === null || input.fileId === '' ? null : input.fileId;
      if (wanted !== null && typeof wanted !== 'string')
        throw fail(400, 'Elige una imagen de la biblioteca de la marca o ninguna.', { field: 'fileId' });
      if (wanted && !welcomeFile(db, brandId, wanted))
        throw fail(
          400,
          'Esa imagen no sirve de bienvenida: tiene que ser JPG o PNG de hasta 5 MB y de la biblioteca de esta marca.',
          { field: 'fileId' },
        );
      const t = Math.max(Date.now(), welcomeSetting(db, brandId).updatedAt + 1);
      transaction(db, () => {
        db.prepare(
          `INSERT INTO course_area_settings(brand_id,welcome_file_id,updated_by,updated_at) VALUES(?,?,?,?)
           ON CONFLICT(brand_id) DO UPDATE SET welcome_file_id=excluded.welcome_file_id,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
        ).run(brandId, wanted, user.id, t);
      });
      audit(user, wanted ? 'course_areas.welcome_image' : 'course_areas.welcome_image_removed', brandId);
      emit(brandId);
      return card(brand);
    }

    return {
      view,
      save,
      saveWelcome,
      async handle(req, res, path, user, url) {
        void url;
        if (path === '/api/course-areas' && req.method === 'GET') {
          json(res, 200, view(user));
          return true;
        }
        const w = path.match(WELCOME);
        if (w && req.method === 'PUT') {
          json(res, 200, { brand: saveWelcome(user, w[1], await body(req)) });
          return true;
        }
        const m = path.match(BRAND_ID);
        if (m && req.method === 'PUT') {
          json(res, 200, { brand: save(user, m[1], await body(req)) });
          return true;
        }
        if (path.startsWith('/api/course-areas')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};

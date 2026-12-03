// Persisted review drafts only. No connector, timer, publish or send route.
import { createRepo } from './repo.mjs';
const ID = /^[A-Za-z0-9-]{1,64}$/;
const REF = /^[A-Za-z0-9-]{16,100}$/;
export default {
  name: 'carousels',
  create(host) {
    const { db, fail, body, json, access } = host;
    const { crm, catalogue, replies } = host.services;
    const repo = createRepo(db);
    function allowed(user, brand) {
      crm.requireBrand(user, brand);
      access.require(user, 'templates.manage', brand);
    }
    function card(brand, input) {
      if (
        !input ||
        !ID.test(input.courseId || '') ||
        !ID.test(input.editionId || '') ||
        Object.keys(input).some(k => !['courseId', 'editionId'].includes(k))
      )
        throw fail(400, 'Cada tarjeta debe indicar curso y edición.');
      const course = db.prepare('SELECT * FROM courses WHERE id=? AND brand_id=?').get(input.courseId, brand);
      const edition = db
        .prepare('SELECT * FROM editions WHERE id=? AND course_id=? AND brand_id=?')
        .get(input.editionId, input.courseId, brand);
      if (!course || !edition) throw fail(404, 'El curso o la edición no pertenece a esta marca.');
      const info = catalogue.info(course.id, edition.id);
      const images = repo.flyers(brand, course.id, edition.id).map(f => ({
        source: 'catalogue',
        flyerId: f.id,
        fileId: f.file_id,
        revision: f.revision,
        status: f.status,
        filename: f.filename,
        fileUrl: '/api/library/files/' + f.file_id,
        availability: catalogue.flyerState(f),
      }));
      // This module only previews drafts. Show a pending correction before the approved art;
      // catalogue.prepare still requires approval and cannot use this preview selection.
      const image =
        images.find(f => f.status === 'draft') ||
        images.find(f => f.availability === 'Listo para enviar') ||
        images[0] ||
        null;
      return {
        courseId: course.id,
        editionId: edition.id,
        title: course.title,
        priceCents: info.priceCents,
        currency: info.currency,
        startsAt: edition.starts_at,
        timezone: edition.timezone,
        instructor: edition.instructor,
        location: edition.location,
        unavailable: info.reason || '',
        button: 'Me interesa',
        image,
        imagePending: !image,
      };
    }
    function view(item) {
      const cards = item.cards.map(c => card(item.brand_id, c));
      return {
        ...item,
        cards,
        cannotSend: true,
        warnings: [
          'Borrador de tarjetas: envíos deshabilitados.',
          'La plantilla para Meta sigue pendiente. Revisa la fecha y el precio impresos en cada imagen.',
          ...cards.filter(c => !c.image).map(c => c.title + ': sin flyer para revisar de esta edición en Catálogo.'),
          ...cards
            .filter(c => c.image && c.image.availability !== 'Listo para enviar')
            .map(c => c.title + ': flyer de referencia — ' + c.image.availability + '. No está listo para enviar.'),
          ...cards.filter(c => c.unavailable).map(c => c.title + ': ' + c.unavailable),
        ],
      };
    }
    function inputOf(brand, a) {
      if (
        !a ||
        Object.keys(a).some(k => !['brandId', 'title', 'body', 'cards', 'clientRef', 'expectedRevision'].includes(k))
      )
        throw fail(400, 'Hay campos no admitidos en este borrador.');
      if (
        typeof a.title !== 'string' ||
        !a.title.trim() ||
        a.title.length > 100 ||
        typeof a.body !== 'string' ||
        !a.body.trim() ||
        a.body.length > 1000
      )
        throw fail(400, 'Escribe un título y un mensaje de hasta 100 y 1000 caracteres.');
      if (!Array.isArray(a.cards) || a.cards.length < 2 || a.cards.length > 10)
        throw fail(400, 'Selecciona entre 2 y 10 tarjetas.');
      const cards = a.cards.map(c => {
        card(brand, c);
        return { courseId: c.courseId, editionId: c.editionId };
      });
      if (new Set(cards.map(c => c.courseId)).size !== cards.length)
        throw fail(400, 'Un curso sólo puede aparecer una vez.');
      return {
        title: a.title.trim(),
        body: a.body.trim(),
        cards,
        clientRef: a.clientRef,
        expectedRevision: a.expectedRevision,
      };
    }
    return {
      async handle(req, res, path, user, url) {
        host.requireStaff(user);
        if (path === '/api/carousels/brands' && req.method === 'GET') {
          const brands = db
            .prepare('SELECT id,name FROM brands ORDER BY name')
            .all()
            .filter(b => crm.canBrand(user, b.id) && access.can(user, 'templates.manage', b.id));
          json(res, 200, { brands });
          return true;
        }
        const match = path.match(/^\/api\/carousels\/([a-f0-9-]{36})(\/simulate)?$/);
        if (path !== '/api/carousels' && path !== '/api/carousels/options' && !match) return false;
        const a = req.method === 'GET' ? null : await body(req);
        const brand = a?.brandId || url.searchParams.get('brand');
        if (typeof brand !== 'string' || !ID.test(brand)) throw fail(400, 'Selecciona una marca.');
        allowed(user, brand);
        if (req.method === 'GET' && path === '/api/carousels/options') {
          const cards = db
            .prepare(
              "SELECT e.course_id courseId,e.id editionId FROM editions e JOIN courses c ON c.id=e.course_id WHERE e.brand_id=? AND c.brand_id=? AND c.active=1 AND e.status='published' ORDER BY c.title,e.starts_at",
            )
            .all(brand, brand)
            .map(c => card(brand, c));
          json(res, 200, { cards });
          return true;
        }
        if (req.method === 'GET') {
          const item = match ? repo.get(brand, match[1]) : null;
          if (match && !item) throw fail(404, 'Carrusel no disponible en esta marca.');
          json(res, 200, match ? { item: view(item) } : { items: repo.list(brand).map(view) });
          return true;
        }
        if (match?.[2] && req.method === 'POST') {
          const item = repo.get(brand, match[1]);
          if (!item) throw fail(404, 'Carrusel no disponible en esta marca.');
          if (a.expectedRevision !== item.revision)
            throw fail(409, 'El borrador cambió. Recarga la prueba.', { code: 'stale_record' });
          if (
            Object.keys(a).some(k => !['brandId', 'expectedRevision', 'initialCourseId', 'turns'].includes(k)) ||
            !Array.isArray(a.turns) ||
            !a.turns.length ||
            a.turns.length > 10
          )
            throw fail(400, 'Usa entre uno y diez turnos de prueba.');
          const initial = db
            .prepare('SELECT * FROM courses WHERE id=? AND brand_id=? AND active=1')
            .get(a.initialCourseId, brand);
          if (!initial) throw fail(404, 'Curso inicial no disponible en esta marca.');
          const turns = a.turns.map(t => {
            if (t?.cardIndex !== undefined) {
              if (
                Object.keys(t).some(k => k !== 'cardIndex') ||
                !Number.isInteger(t.cardIndex) ||
                !item.cards[t.cardIndex]
              )
                throw fail(400, 'Tarjeta no disponible.');
              const chosen = card(brand, item.cards[t.cardIndex]);
              if (chosen.unavailable) throw fail(409, chosen.unavailable);
              return {
                rol: 'alumno',
                mensaje: 'Quiero cambiar al curso ' + chosen.title,
                seleccionCursoId: chosen.courseId,
                seleccionEdicionId: chosen.editionId,
              };
            }
            // The shared simulator validates all allowed advisor/student fields.
            if (t?.seleccionCursoId !== undefined || t?.seleccionEdicionId !== undefined)
              throw fail(400, 'Selecciona una tarjeta del borrador.');
            return t;
          });
          const result = replies.testThread(user, initial, turns);
          json(res, 200, {
            ...result,
            draftId: item.id,
            revision: item.revision,
            aviso: 'Simulación: no se enviaron mensajes, no se generaron cobros ni se consultó a la IA.',
          });
          return true;
        }
        if ((req.method === 'POST' && path === '/api/carousels') || (req.method === 'PUT' && match && !match[2])) {
          const input = inputOf(brand, a);
          if (!match && !REF.test(input.clientRef || ''))
            throw fail(400, 'clientRef debe tener entre 16 y 100 letras, números o guiones.');
          if (match && !Number.isSafeInteger(input.expectedRevision)) throw fail(400, 'Falta la revisión vigente.');
          const result = repo.save(brand, user, input, match?.[1]);
          if (!result.duplicate) host.audit(user, 'carousel.draft.saved', result.item.id);
          json(res, match ? 200 : 201, { item: view(result.item), duplicate: result.duplicate });
          return true;
        }
        return false;
      },
    };
  },
};

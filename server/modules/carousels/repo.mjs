import { randomUUID } from 'node:crypto';
import { fail } from '../../app/http.mjs';
const unpack = r => (r ? { ...r, cards: JSON.parse(r.cards) } : null);
export function createRepo(db) {
  const get = (brand, id) =>
    unpack(db.prepare('SELECT * FROM course_carousels WHERE brand_id=? AND id=?').get(brand, id));
  const equivalent = (a, b) =>
    a.title === b.title && a.body === b.body && JSON.stringify(a.cards) === JSON.stringify(b.cards);
  return {
    get,
    // Reuse Catalog references. Never copy a file or fall back to another edition/brand.
    flyers: (brand, course, edition) =>
      db
        .prepare(
          `SELECT f.*,l.filename,l.mime FROM flyers f
        JOIN library_files l ON l.id=f.file_id AND l.brand_id=f.brand_id
        WHERE f.brand_id=? AND f.course_id=? AND f.edition_id=? AND f.status IN ('approved','draft')
          AND f.channel IN ('all','whatsapp') AND l.mime IN ('image/jpeg','image/png','image/webp')
          AND l.builtin_id IS NULL
        ORDER BY f.updated_at DESC,f.id`,
        )
        .all(brand, course, edition),
    list: brand =>
      db
        .prepare('SELECT * FROM course_carousels WHERE brand_id=? ORDER BY updated_at DESC,id LIMIT 100')
        .all(brand)
        .map(unpack),
    save(brand, user, input, id = null) {
      const old = id
        ? get(brand, id)
        : unpack(
            db.prepare('SELECT * FROM course_carousels WHERE brand_id=? AND client_ref=?').get(brand, input.clientRef),
          );
      if (id && !old) throw fail(404, 'Carrusel no disponible en esta marca.');
      if (old && equivalent(old, input)) return { item: old, duplicate: true };
      if (old && !id) throw fail(409, 'La referencia ya pertenece a otro contenido. Abre el borrador para editarlo.');
      if (old && old.revision !== input.expectedRevision)
        throw fail(409, 'El borrador cambió. Recarga antes de guardar.', { code: 'stale_record' });
      const now = Date.now();
      if (old)
        db.prepare(
          'UPDATE course_carousels SET title=?,body=?,cards=?,revision=revision+1,updated_at=? WHERE id=? AND brand_id=?',
        ).run(input.title, input.body, JSON.stringify(input.cards), now, id, brand);
      else {
        id = randomUUID();
        db.prepare(
          'INSERT INTO course_carousels(id,brand_id,client_ref,title,body,cards,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        ).run(id, brand, input.clientRef, input.title, input.body, JSON.stringify(input.cards), user.id, now, now);
      }
      return { item: get(brand, id), duplicate: false };
    },
  };
}

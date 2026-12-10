// Imagen de bienvenida del menú por áreas (docs/PLAN_CARRUSEL_POR_AREA.md, «Imagen de bienvenida»): una imagen de la
// biblioteca de la marca que sale justo antes del saludo con la lista de áreas. WhatsApp no deja poner imagen dentro de
// una lista, así que va como mensaje aparte. Sin imagen elegida, nada cambia.
//
//   course_area_settings  una fila por marca: welcome_file_id (archivo de library_files de esa marca, JPG o PNG; NULL =
//                         sin imagen), updated_by/updated_at.
export default {
  name: 'course-areas/0002-welcome-image',
  after: ['course-areas/0001-areas'],
  up(db) {
    db.exec(`CREATE TABLE course_area_settings(
      brand_id TEXT PRIMARY KEY REFERENCES brands(id),
      welcome_file_id TEXT REFERENCES library_files(id),
      updated_by TEXT REFERENCES users(id),
      updated_at INTEGER NOT NULL
    );`);
  },
};

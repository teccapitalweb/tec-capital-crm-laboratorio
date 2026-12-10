// Áreas de cursos (docs/PLAN_CARRUSEL_POR_AREA.md): el área de cada curso de una marca («Mascotas», «Bovinos y granja»…),
// para que el asistente salude a quien escribe a un número que atiende toda la marca con la lista de áreas para tocar y
// después le muestre sólo los cursos de esa área (carrusel con el flyer de cada uno). Sin áreas, nada cambia.
//
//   course_areas  una fila por curso con área: brand_id (la marca del curso), area (el nombre, hasta 24 letras, el
//                 largo de un renglón de lista de WhatsApp), updated_by/updated_at. Quitar el área borra la fila.
export default {
  name: 'course-areas/0001-areas',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE course_areas(
      course_id TEXT PRIMARY KEY REFERENCES courses(id),
      brand_id TEXT NOT NULL REFERENCES brands(id),
      area TEXT NOT NULL CHECK(length(area) BETWEEN 1 AND 24),
      updated_by TEXT REFERENCES users(id),
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX course_areas_brand ON course_areas(brand_id);`);
  },
};

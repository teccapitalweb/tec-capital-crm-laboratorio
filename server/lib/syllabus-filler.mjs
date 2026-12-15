// Un temario que todavía es de relleno («Por completar por el equipo: copiar aquí el temario…», «Temario de ejemplo para la
// prueba (pendiente el real)»): no se le manda a un cliente ni sirve para reconocer de qué trata un curso. Prueba de
// Bioterra del 15 dic 2026: los 9 cursos con grupo abierto lo tenían así y el asistente lo mandaba tal cual.
// Sin dependencias: lo usan los textos del asistente (funciones puras) y el motor.

const FILLER =
  /\b(por completar|copiar aqui|temario de ejemplo|de ejemplo para la prueba|pendiente el real|pendiente de cargar|lorem ipsum)\b/;

const plain = text =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Vacío o de relleno.
export const placeholderSyllabus = text => !plain(text) || FILLER.test(plain(text));
// El temario tal cual, o '' si es de relleno.
export const realSyllabus = text => (placeholderSyllabus(text) ? '' : String(text));

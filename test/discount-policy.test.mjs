import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedDiscount, discountAudience } from '../server/lib/discount-policy.mjs';

test('el seguimiento de tarifas necesita un perfil y una consulta comercial', () => {
  for (const [text, priorPrice, expected] of [
    ['¿Con credencial escolar me sale más barato?', false, 'estudiante'],
    ['¿CUÁNTO ME SALE COMO EX ALUMNA?', false, 'exalumno'],
    ['¿Deskuento para estudiEntes?', false, 'estudiante'],
    ['¿Y para estudiantes?', true, 'estudiante'],
    ['soy estudiante, ¿en cuanto me keda con credensial?', false, 'estudiante'],
    ['soy estudihambre jaja, ¿en cuánto me queda derma con mi credencial?', false, 'estudiante'],
    ['No soy estudihambre, ¿en cuánto me keda?', false, null],
    ['Soy estudiante, ¿cuánto me queda por ver de la grabación?', false, null],
    ['¿Y para estudiantes?', false, null],
    ['¿Para egresados?', true, 'exalumno'],
    ['Soy estudiante, ¿quién da la clase?', true, null],
    ['¿Hay beca para estudiantes?', false, null],
    ['¿Y el precio si no soy estudiante?', true, null],
    ['¿Hay descuento para estudiantes y egresados?', false, 'ambos'],
  ])
    assert.equal(
      discountAudience(text, () => priorPrice),
      expected,
      text,
    );
});

test('la elegibilidad respeta curso, variantes, contradicciones y propuestas incompletas', () => {
  const make = (course_id, answer) => ({
    course_id,
    question: '¿Qué condiciones aplican?',
    variants: ['¿Hay precio de estudiante?'],
    answer,
  });
  const base = make(null, 'Presenta tu credencial.');
  const special = make('curso-a', 'Para este curso el equipo revisa la credencial vigente.');
  assert.equal(approvedDiscount([base, special], 'estudiante', 'curso-a'), special);
  assert.equal(approvedDiscount([base, special], 'estudiante', 'curso-b'), base);
  assert.equal(approvedDiscount([special], 'estudiante', null), null);
  assert.equal(approvedDiscount([base, make(null, 'Otra regla')], 'estudiante', null), null);
  assert.equal(approvedDiscount([base], 'ambos', null), null);
  for (const answer of [
    'Por completar por el equipo',
    'Te queda en 950',
    'Hay 20% de descuento',
    'Tienes diez por ciento',
  ]) {
    assert.equal(approvedDiscount([make(null, answer)], 'estudiante', null), null, answer);
  }
});

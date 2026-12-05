import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WORDS,
  checkRequests,
  countEmojis,
  lengthChange,
  pairBlocks,
  wordDiff,
} from '../public/screens/por-aprobar/diff.js';

// «Antes / Ahora» de «Por aprobar» (docs/PLAN_POR_APROBAR.md): las funciones puras que dicen qué cambió entre el texto
// que la persona vio al escribir su nota y el de ahora. Datos inventados.

const changed = side => side.filter(c => c.changed).map(c => c.text.trim());
const whole = side => side.map(c => c.text).join('');

test('wordDiff marca lo que se quitó y lo nuevo, y conserva cada texto entero', () => {
  const antes = 'Sí. Las sesiones son en vivo, pero si un día no puedes conectarte las ves después.';
  const ahora = 'Sí. Si no puedes conectarte en vivo, ves la grabación después.';
  const d = wordDiff(antes, ahora);
  assert.equal(d.compared, true);
  assert.equal(whole(d.before), antes, 'los trozos de antes arman el texto de antes');
  assert.equal(whole(d.after), ahora, 'los trozos de ahora arman el texto de ahora');
  assert.ok(changed(d.before).join(' ').includes('Las sesiones son'));
  assert.ok(changed(d.after).join(' ').includes('grabación'));
  assert.ok(!changed(d.before).join(' ').includes('Sí.'), 'lo que no cambió no se marca');
  assert.ok(!changed(d.after).join(' ').includes('después.'));
});

test('wordDiff: textos iguales, vacíos, con saltos de línea y demasiado largos', () => {
  const igual = wordDiff('Hola,\n\nya abrimos.', 'Hola,\n\nya abrimos.');
  assert.deepEqual(changed(igual.before), []);
  assert.deepEqual(changed(igual.after), []);
  assert.equal(whole(igual.after), 'Hola,\n\nya abrimos.');

  const nuevo = wordDiff('', 'Texto nuevo.');
  assert.deepEqual(nuevo.before, []);
  assert.deepEqual(nuevo.after, [{ text: 'Texto nuevo.', changed: true }]);

  const quitado = wordDiff('Se quitó todo.', '');
  assert.deepEqual(quitado.before, [{ text: 'Se quitó todo.', changed: true }]);
  assert.deepEqual(quitado.after, []);

  const largo = Array.from({ length: MAX_WORDS + 1 }, (_, i) => 'p' + i).join(' ');
  const sinMarcar = wordDiff(largo, 'corto');
  assert.equal(sinMarcar.compared, false);
  assert.deepEqual(sinMarcar.after, [{ text: 'corto', changed: false }]);
  assert.equal(whole(sinMarcar.before), largo);
});

test('lengthChange lo dice para una persona', () => {
  assert.equal(lengthChange(400, 200), 'Quedó 50 % más corta (de 400 a 200 caracteres).');
  assert.equal(lengthChange(200, 300), 'Quedó 50 % más larga (de 200 a 300 caracteres).');
  assert.equal(lengthChange(200, 204), 'Quedó casi del mismo largo (de 200 a 204 caracteres).');
  assert.equal(lengthChange(0, 50), 'Pasó de 0 a 50 caracteres.');
});

test('pairBlocks empareja por rótulo: lo nuevo, lo que sigue y lo que se quitó', () => {
  const pares = pairBlocks(
    [
      { label: 'Encabezado', text: 'Tu curso empieza pronto' },
      { label: '', text: 'Cuerpo largo.' },
      { label: 'Pie', text: 'GlobalVet' },
    ],
    [
      { label: '', text: 'Cuerpo corto.' },
      { label: 'Encabezado', text: 'Tu curso empieza pronto' },
    ],
  );
  assert.deepEqual(pares, [
    { label: '', before: 'Cuerpo largo.', after: 'Cuerpo corto.' },
    { label: 'Encabezado', before: 'Tu curso empieza pronto', after: 'Tu curso empieza pronto' },
    { label: 'Pie', before: 'GlobalVet', after: null },
  ]);
  assert.deepEqual(pairBlocks(null, [{ label: '', text: 'x' }]), [{ label: '', before: null, after: 'x' }]);
});

test('wordDiff: una palabra corta suelta entre dos cambios se marca con ellos; la que abre o cierra, no', () => {
  const d = wordDiff('Te mandamos el temario y el horario completo hoy.', 'Te enviamos las fechas y los precios hoy.');
  assert.deepEqual(changed(d.before), ['mandamos el temario y el horario completo']);
  assert.deepEqual(changed(d.after), ['enviamos las fechas y los precios']);
  assert.equal(whole(d.before), 'Te mandamos el temario y el horario completo hoy.');
  assert.equal(whole(d.after), 'Te enviamos las fechas y los precios hoy.');
  // tres palabras iguales seguidas ya no son isla: se quedan sin marcar
  const largo = wordDiff('Antes uno de los tres cambió', 'Ahora uno de los cuatro cambió');
  assert.deepEqual(changed(largo.before), ['Antes', 'tres']);
  assert.deepEqual(changed(largo.after), ['Ahora', 'cuatro']);
});

test('countEmojis cuenta emojis y no letras, números ni signos', () => {
  assert.equal(countEmojis('¡Claro que sí! 🙌 Te esperamos 😊🎓'), 3);
  assert.equal(countEmojis('Sesión 1 de 4, de 7 a 9 p. m. (100 % en vivo) #curso *negrita*'), 0);
  assert.equal(countEmojis(''), 0);
  assert.equal(countEmojis(null), 0);
});

test('checkRequests revisa sólo lo que se puede contar de la nota', () => {
  const antes = {
    blocks: [
      { label: '', text: '¡Hola! 🙌 ' + 'Te contamos con mucho detalle cómo son las clases. '.repeat(4) + '😊' },
      { label: 'Pie', text: 'Equipo' },
    ],
    buttons: ['Quiero informes'],
  };
  const bien = {
    blocks: [{ label: '', text: 'Hola. Las clases son en vivo.' }],
    buttons: ['Quiero informes', 'Ver fechas'],
  };
  assert.deepEqual(
    checkRequests(
      'Hazla más corta. Sin emojis. Quita el pie. Agrega un botón de respuesta. Más cálida y cercana.',
      antes,
      bien,
    ),
    [
      { ok: true, text: 'Más corta: sí, 87 % menos texto.' },
      { ok: true, text: 'Sin emojis: sí, ya no tiene.' },
      { ok: true, text: 'Sin pie: sí, ya no lo trae.' },
      { ok: true, text: 'Un botón más: sí (de 1 a 2).' },
    ],
    'lo que no se puede contar («más cálida») no se juzga',
  );
  const mal = {
    blocks: [
      { label: '', text: antes.blocks[0].text + ' Y además te mandamos el temario 🎓' },
      { label: 'Pie', text: 'Equipo' },
    ],
    buttons: ['Quiero informes'],
  };
  assert.deepEqual(checkRequests('HAZLA MAS CORTA, sin emoji; quítale el pie y agrégale otro botón', antes, mal), [
    { ok: false, text: 'Más corta: no, quedó más larga.' },
    { ok: false, text: 'Sin emojis: todavía tiene 3.' },
    { ok: false, text: 'Sin pie: todavía lo trae.' },
    { ok: false, text: 'Un botón más: no, sigue con 1.' },
  ]);
  assert.deepEqual(checkRequests('Hazla más corta.', antes, antes), [
    { ok: false, text: 'Más corta: casi no cambió de largo.' },
  ]);
  assert.deepEqual(checkRequests('Cambia el saludo, por favor.', antes, bien), []);
  assert.deepEqual(checkRequests('', antes, bien), []);
});

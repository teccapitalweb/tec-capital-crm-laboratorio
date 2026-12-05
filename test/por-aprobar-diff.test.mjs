import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WORDS, lengthChange, pairBlocks, wordDiff } from '../public/screens/por-aprobar/diff.js';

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

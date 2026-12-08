import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, fixTypos } from '../server/lib/typos.mjs';
import { classifyText } from '../server/replies.mjs';

// Faltas de dedo en las palabras que deciden la intención (prueba con teléfonos propios del 8 dic 2026: «Si quiero
// inscibirme» recibió «no logré darte una buena respuesta»). Las frases son inventadas, con los errores que se ven en
// los mensajes reales: una letra de menos, de más, cambiada o fuera de lugar, y letras repetidas.

test('distancia de edición: una letra de menos, de más, cambiada o dos cambiadas de lugar cuentan uno', () => {
  assert.equal(editDistance('inscibirme', 'inscribirme'), 1);
  assert.equal(editDistance('inscribirmee', 'inscribirme'), 1);
  assert.equal(editDistance('inscrivirme', 'inscribirme'), 1);
  assert.equal(editDistance('inscirbirme', 'inscribirme'), 1);
  assert.equal(editDistance('incrivirme', 'inscribirme'), 2);
  assert.ok(editDistance('escribir', 'inscribirme') > 2);
});

test('corrige la palabra clave mal escrita y deja igual todo lo demás', () => {
  const fixed = [
    ['si quiero inscibirme', 'si quiero inscribirme'],
    ['kiero incribirme al curso', 'quiero inscribirme al curso'],
    ['quiero incrivirme', 'quiero inscribirme'],
    ['holaaa quiero infomacion', 'hola quiero informacion'],
    ['holq', 'hola'],
    ['siii porfavor', 'si por favor'],
    ['cual es el presio', 'cual es el precio'],
    ['me pasan el temaro', 'me pasan el temario'],
    ['aceptan trasferencia', 'aceptan transferencia'],
    ['ya mande el comprobantw', 'ya mande el comprobante'],
    ['dan certificaod', 'dan certificado'],
    ['hay decuento', 'hay descuento'],
    ['quedan gravadas', 'quedan grabadas'],
    ['donde se uvican', 'donde se ubican'],
    ['graciasss', 'gracias'],
    ['me intereza', 'me interesa'],
    ['quiero mi rembolso', 'quiero mi reembolso'],
    ['quiero inscibirmeee', 'quiero inscribirme'],
    ['hooolaaa', 'hola'],
  ];
  for (const [said, meant] of fixed) assert.equal(fixTypos(said), meant, said);
});

test('una palabra de verdad que se parece a una clave no se toca', () => {
  for (const said of [
    'pueden escribirme mañana',
    'ya deposite ayer',
    'un pago previo',
    'a que cuenta deposito',
    'ya vi la ficha',
    'cuando empieza',
    'tengo mi credencial',
    'es por una inflamacion',
    'su presencia',
    'apellido garcia',
    'es gratis',
    'quiero inscribirlo a mi hijo',
    'me interesan los dos',
    'www punto com',
    'mmm no se',
  ]) {
    const plain = said.replace('ñ', 'n');
    assert.equal(fixTypos(plain), plain, said);
  }
});

test('con la falta de dedo, la intención es la misma que con la palabra bien escrita', () => {
  const pairs = [
    ['Si quiero inscibirme', 'enroll'],
    ['kiero incribirme', 'enroll'],
    ['quiero incrivirme al curso', 'enroll'],
    ['holaaa', 'greeting'],
    ['holq buenas', 'greeting'],
    ['quiero infomacion', 'greeting'],
    ['me intereza', 'greeting'],
    ['cual es el presio?', 'price'],
    ['hay decuento?', 'price'],
    ['me pasan el temaro?', 'syllabus'],
    ['cual es el orario?', 'schedule'],
    ['aceptan trasferencia?', 'payment'],
    ['dan certificaod?', 'certificate'],
    ['dan contancia?', 'certificate'],
    ['quedan gravadas las clases?', 'recording'],
    ['es precencial?', 'modality'],
    ['quiero mi rembolso', 'refund'],
    ['graciasss', 'thanks'],
    ['siii', 'affirm'],
  ];
  for (const [said, intent] of pairs) assert.equal(classifyText(said).intent, intent, said);
  // y lo que no debe cambiar de intención por parecerse
  assert.notEqual(classifyText('¿pueden escribirme mañana?').intent, 'enroll');
  assert.equal(classifyText('ya deposité ayer').intent, 'payment');
});

// Frases que la gente escribe de verdad y que caían en «unknown» (medido con mensajes reales, sólo conteos).
test('frases frecuentes que antes no se reconocían', () => {
  const pairs = [
    ['quiero mi lugar', 'enroll'],
    ['apártame un lugar', 'enroll'],
    ['¿aún está disponible?', 'seats'],
    ['todavía se puede?', 'seats'],
    ['sigue disponible', 'seats'],
    ['aún puedo entrar?', 'schedule'], // «¿hasta cuándo puedo entrar?»: el plazo, con la fecha del catálogo
    ['hay disponibilidad?', 'seats'],
    ['¿dónde se ubican?', 'modality'],
    ['de dónde son?', 'modality'],
    ['cómo son las clases', 'modality'],
    ['¿quiénes son los ponentes?', 'schedule'],
    ['a qué hr es', 'schedule'],
    ['aceptan paypal?', 'payment'],
    ['¿dónde se paga?', 'payment'],
    ['a qué cuenta', 'payment'],
    ['me pasa los datos para transferir', 'payment'],
    ['cuánto cuestan', 'price'],
    ['es gratis?', 'price'],
    ['¿es solo para veterinarios?', 'requirements'],
    ['no soy veterinaria', 'requirements'],
    ['es para público en general?', 'requirements'],
    ['a quién está dirigido', 'requirements'],
    ['se necesita algún conocimiento previo?', 'requirements'],
    ['qué tiempo dura el curso', 'duration'],
    ['es solo un día?', 'duration'],
    ['de cuántos meses es', 'duration'],
    ['en qué consiste el curso', 'syllabus'],
    ['qué servicios ofrecen', 'courses'],
    ['ya me inscribí', 'payment'],
    ['si porfavor', 'affirm'],
    ['si me gustaría', 'affirm'],
    ['así es', 'affirm'],
    ['no por le momento', 'decline'],
    ['estoy interesada', 'greeting'],
    ['inf', 'greeting'],
    ['qué tal', 'greeting'],
    ['quedo al pendiente', 'thanks'],
    ['le agradezco mucho', 'thanks'],
    ['tengo duda', 'help'],
    ['¿cuál es el siguiente paso?', 'help'],
  ];
  for (const [said, intent] of pairs) assert.equal(classifyText(said).intent, intent, said);
  // y las que NO deben caer ahí
  assert.notEqual(classifyText('aún no puedo conectarme a la clase').intent, 'seats');
  assert.notEqual(classifyText('¿todavía puedo pagar mañana?').intent, 'seats');
  assert.notEqual(classifyText('¿el curso vale la pena?').intent, 'price');
  assert.equal(classifyText('¿tienen becas?').intent, 'unknown'); // la beca la contesta el conocimiento aprobado o una persona, no la ficha de precio
});

// Lo que la revisión contra los mensajes reales mostró que las reglas nuevas leían mal (sólo conteos; las frases son inventadas).
test('las reglas nuevas no le quitan el mensaje a la intención correcta', () => {
  const pairs = [
    ['gracias, bonita tarde', 'thanks'], // se despide: no es un saludo
    ['bonita tarde', 'greeting'],
    ['¿por cuánto tiempo quedan las grabaciones?', 'recording'], // no pregunta cuánto dura el curso
    ['por cuánto tiempo es el curso', 'duration'],
    ['cuánto voy a transferir', 'price'],
    ['gracias ya me inscribí', 'payment'],
  ];
  for (const [said, intent] of pairs) assert.equal(classifyText(said).intent, intent, said);
  assert.notEqual(classifyText('no gracias, ya me inscribí a otro').intent, 'payment');
  assert.notEqual(classifyText('si aún soy estudiante ¿puedo tomarlo?').intent, 'seats');
  assert.notEqual(classifyText('no me interesa por lo pronto, gracias de todos modos, saludos').intent, 'greeting');
});

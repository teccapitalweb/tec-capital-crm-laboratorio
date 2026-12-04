import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { priorTurns, replyContext } from '../server/lib/reply-context.mjs';
import { distinctKnowledge, rankKnowledge } from '../server/retrieval.mjs';
import { conversationFollowup } from '../server/lib/conversation-followup.mjs';
const customer = text => ({ role: 'customer', text });
test('contexto acotado al ciclo, cambio de curso e inicio de ráfaga, sin mensajes del sistema', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE conversation_cycles(id,opened_at); INSERT INTO conversation_cycles VALUES ('nuevo',30); CREATE TABLE conversation_quote_scope(conversation_id,after_seq); INSERT INTO conversation_quote_scope VALUES ('a',1); CREATE TABLE messages(conversation_id,seq,created_at,sender_kind,text); INSERT INTO messages VALUES ('a',1,31,'customer','curso anterior'),('a',2,20,'customer','ciclo anterior'),('b',3,36,'customer','otra marca'),('a',4,40,'customer','consulta'),('a',5,41,'system','interno'),('a',6,42,'agent','respuesta'),('a',7,43,'customer','parte 1'),('a',8,44,'customer','parte 2'),('a',9,45,'customer','futuro');",
  );
  const c = { id: 'a', cycle_id: 'nuevo' },
    trigger = { seq: 8, contextBeforeSeq: 7 };
  assert.deepEqual(
    priorTurns(db, c, trigger).map(x => x.text),
    ['respuesta', 'consulta'],
  );
  assert.deepEqual(priorTurns(db, c, trigger, { changed: true }), []);
  assert.deepEqual(
    priorTurns(db, c, { seq: 8 }).map(x => x.text),
    ['parte 1', 'respuesta', 'consulta'],
  );
});
test('rescata la duda antigua relevante y su corrección sin repetir la pregunta ni contactos', () => {
  const question = 'Volviendo a mi constancia, ¿puedo corregirla?';
  const rows = [
    customer(question),
    customer('Muchas gracias'),
    customer('Me interesa el horario'),
    customer('Me interesa el horario'),
    { role: 'agent', text: 'Sesiones en línea. '.repeat(80) },
    customer('¿Hay temario?'),
    customer('Quiero fechas'),
    ...Array.from({ length: 26 }, (_, i) => customer('Otra duda ' + i)),
    customer('Corrijo mi constancia, es para mi escuela. ana@example.com'),
    customer('No relacionado'),
    customer('Texto anterior '.repeat(40) + 'Necesito constancia para mi trabajo 5512345678'),
  ];
  const ctx = replyContext(rows, question);
  assert.equal(ctx.history.length, 4);
  assert.ok(ctx.history.every(m => m.text.length <= 360));
  assert.match(ctx.summary, /constancia para mi trabajo.*\nCorrijo mi constancia/);
  assert.ok(ctx.summary.length <= 441);
  assert.doesNotMatch(JSON.stringify(ctx), /example.com|5512345678|Volviendo|No relacionado|Muchas gracias/);
  assert.equal(replyContext(rows, '¿Hay factura fiscal?').extraQuery, '');
});
test('una referencia breve recupera la fuente del tema y no la del tema desplazado', () => {
  const ctx = replyContext(
    [customer('Gracias'), customer('Necesito una constancia'), customer('¿Cómo pago?')],
    '¿Y eso incluye folio?',
  );
  const entries = [
    { id: 'cert', question: 'Constancia', answer: 'Digital' },
    { id: 'pago', question: 'Cómo pago', answer: 'Transferencia' },
  ];
  assert.deepEqual(
    rankKnowledge('¿Y eso incluye folio?', entries, { extraQuery: ctx.extraQuery }).selected.map(x => x.entry.id),
    ['cert'],
  );
});
test('varias cortesías no borran el enlace de clase, pero una pregunta nueva sí cambia el referente', () => {
  const recent = Array.from({ length: 10 }, (_, i) =>
    i % 2 ? { sender_kind: 'customer', text: 'Gracias' } : { intent: 'thanks', text: 'Con gusto' },
  );
  recent.push({ intent: 'modality', question: '¿Por dónde dan la clase?', text: 'En línea' });
  const db = { prepare: sql => ({ all: () => recent.slice(0, Number(sql.match(/LIMIT (\d+)/)[1])) }) };
  const follow = () => conversationFollowup(db, { id: 'a' }, { seq: 50 }, 'no me llego el enlace');
  assert.equal(follow(), 'access');
  recent.unshift({ intent: 'price', question: '¿Cuánto cuesta?', text: 'Precio regular' });
  assert.equal(follow(), 'ask_link');
});

test('recupera una constancia antigua aunque ahora pregunten por el diploma', () => {
  const rows = ['horario', 'inicio', 'lugar', 'modalidad', 'Necesito la constancia para mi escuela'].map(customer);
  assert.match(replyContext(rows, '¿Y el diploma?').summary, /constancia para mi escuela/);
});
test('únicamente consolida fuentes idénticas y conserva las variantes y condiciones', () => {
  const first = {
    id: 'a',
    question: '¿Hay acceso?',
    answer: 'Durante dos días',
    topic: 'recording',
    variants: ['video'],
  };
  const selected = distinctKnowledge([
    first,
    { ...first, id: 'b', variants: ['grabación'] },
    { ...first, id: 'c', answer: 'Durante tres días' },
    { ...first, id: 'd', course_id: 'otro' },
  ]);
  assert.deepEqual(
    selected.map(x => x.id),
    ['a', 'c', 'd'],
  );
  assert.deepEqual(selected[0].variants, ['video', 'grabación']);
});

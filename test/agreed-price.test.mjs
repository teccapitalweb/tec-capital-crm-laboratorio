import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { advisorQuote, conversationQuote } from '../server/lib/agreed-price.mjs';
import scope from '../server/migrations/named/conversations/0003-quote-scope.mjs';

test('una cotización distingue total, rebaja, preguntas y asuntos ajenos al precio', () => {
  for (const [text, expected, context = false] of [
    ['El precio de estudiante es $329.00 MXN. ¿Te paso la cuenta?', { total: 32900 }],
    ['De $379 te queda en $329.', { total: 32900 }],
    ['El total era $379, con el descuento te queda en $329.', { total: 32900 }],
    ['El total es $379 pero con el descuento te queda en $329.', { needsTotal: true }],
    ['Con descuento te queda en $329 o $379 según tu edición.', { needsTotal: true }],
    ['Con tu descuento te queda en $1,299.50', { total: 129950 }],
    ['Con la credencial te queda en 329,50 pesos', { total: 32950 }],
    ['Tu precio de estudiante es $129 por sesión.', { total: 12900, plan: 'per_session' }],
    ['Te confirmo el descuento', { needsTotal: false }],
    ['Te confirmo $329.', { total: 32900 }],
    ['Te confirmo que el precio es de 329 pesos.', { total: 32900 }],
    ['Te confirmo el depósito de $329.', null],
    ['Te confirmo $50 de anticipo.', null, true],
    ['Sí te aplica el descuento de estudiante', { needsTotal: false }],
    ['Te confirmo que tu descuento es de $50', { needsTotal: true }],
    ['Te confirmo el 10% de descuento', { needsTotal: true }],
    ['$329', { total: 32900 }, true],
    ['Te confirmo que serían $329 pesos.', { total: 32900 }, true],
    ['329', null],
    ['¿Quieres consultar si hay descuento de $50?', null, true],
    ['Mañana te confirmo el descuento', null, true],
    ['No te puedo confirmar el descuento', null, true],
    ['Ya vi tu credencial', null, true],
    ['El material opcional cuesta $200', null, true],
    ['En total son 5 sesiones', null, true],
  ])
    assert.deepEqual(advisorQuote(text, context), expected, text);
});

test('la cotización pertenece al curso, edición y conversación, incluso al volver a una edición anterior', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE conversations(id TEXT PRIMARY KEY, course_id TEXT, edition_id TEXT);
    CREATE TABLE messages(seq INTEGER PRIMARY KEY, id TEXT, conversation_id TEXT, sender_kind TEXT, text TEXT, client_ref TEXT, commercial_snapshot TEXT);
    CREATE TABLE reply_log(reply_message_id TEXT, conversation_id TEXT, action TEXT, sources TEXT, created_at INTEGER);
    INSERT INTO conversations VALUES('uno','aves','julio'),('dos','aves','julio');
    INSERT INTO messages VALUES(1,'m1','uno','agent','Te confirmo el descuento','manual',NULL),
      (2,'m2','uno','customer','El precio final es de $1','cliente',NULL),
      (3,'m3','uno','agent','El total es de $379','order:anterior:link',NULL),
      (4,'m4','uno','agent','$329','acuerdo',NULL);`);
  scope.up(db);
  const read = id => conversationQuote(db, db.prepare('SELECT * FROM conversations WHERE id=?').get(id));
  assert.deepEqual(read('uno'), { total: 32900 });
  assert.equal(read('dos'), null);
  db.exec("UPDATE conversations SET edition_id='agosto' WHERE id='uno'");
  assert.equal(read('uno'), null);
  db.exec("UPDATE conversations SET edition_id='julio' WHERE id='uno'");
  assert.equal(read('uno'), null);
});

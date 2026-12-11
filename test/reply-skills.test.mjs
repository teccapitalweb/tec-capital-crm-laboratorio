import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { durationPerClass } from '../server/lib/reply-skills.mjs';
import migration from '../server/migrations/named/reply-skills/0001-decision.mjs';

test('la migración de decisiones conserva el historial y acepta una segunda ejecución', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      "CREATE TABLE reply_log(id TEXT PRIMARY KEY, reason TEXT); INSERT INTO reply_log VALUES('antes','Respuesta histórica')",
    );
    migration.up(db);
    migration.up(db);
    assert.deepEqual(
      { ...db.prepare('SELECT reason,skill_decision FROM reply_log').get() },
      { reason: 'Respuesta histórica', skill_decision: null },
    );
  } finally {
    db.close();
  }
});

test('distingue minutos de la clase, duración del programa y disponibilidad de grabaciones', () => {
  const q = 'cuanto dura cada clase';
  assert.match(durationPerClass(q, [{ duration_min: 60 }]).reply, /dura 1 hora\./);
  assert.match(durationPerClass(q, [{ duration_min: 120 }]).reply, /dura 2 horas\./);
  assert.match(
    durationPerClass(q, [{ duration_min: 45 }, { duration_min: 90 }]).reply,
    /entre 45 minutos y 1 hora y 30 minutos/,
  );
  assert.equal(durationPerClass(q, []).trace.reason, 'falta_horario');
  // sin dato: no pasa a una persona, el equipo lo confirma por dentro (docs/PLAN_IA_SIEMPRE_VENDE.md)
  assert.equal(durationPerClass(q, [{ duration_min: null }]).handoff, false);
  assert.equal(durationPerClass(q, [{ duration_min: null }]).task.kind, 'confirm');
  const general = {
    id: 'general',
    topic: 'duration',
    question: '¿Cuánto dura cada clase?',
    variants: [],
    course_id: null,
    answer: 'Cada clase dura dos horas.',
  };
  const local = { ...general, id: 'local', course_id: 'aves', answer: 'Dura una hora.' };
  assert.equal(durationPerClass(q, [], [general, local], 'aves').entry.id, 'local');
  assert.equal(durationPerClass(q, [{ duration_min: 45 }], [local], 'aves').trace.reason, 'sesiones_de_la_edicion');
  assert.equal(durationPerClass(q, [], [general, { ...local, course_id: null }]).task.kind, 'confirm');
  for (const other of ['cuanto dura el curso', 'cuanto dura el acceso a las clases', 'cuantas clases tiene el curso'])
    assert.equal(durationPerClass(other, []), null);
});

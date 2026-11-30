// Mi meta (docs/PLAN_MI_META.md): la meta mensual que cada persona del equipo se pone por marca. No guarda cifras de
// venta (esas se leen de orders/conversations/reply_log al mostrar el tablero); sólo el objetivo.
//
//   sales_goals   una fila por persona y marca: goal_enrollments (inscripciones del mes que quiere lograr),
//                 goal_amount_cents (monto del mes), revision (para no pisar un cambio ajeno). La meta es mensual y
//                 permanente: el tablero siempre mide el mes en curso contra ella.
export default {
  name: 'metas/0001-goals',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE sales_goals(
      user_id TEXT NOT NULL REFERENCES users(id),
      brand_id TEXT NOT NULL REFERENCES brands(id),
      goal_enrollments INTEGER NOT NULL DEFAULT 0 CHECK(goal_enrollments>=0),
      goal_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(goal_amount_cents>=0),
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,brand_id)
    );`);
  },
};

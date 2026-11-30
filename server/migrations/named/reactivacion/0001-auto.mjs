// Reactivación (docs/PLAN_REACTIVACION.md): a quién retomar (los que pidieron precio/informes y no compraron) se lee de lo
// que ya hay (reply_log, orders, sequence_enrollments); lo único que se guarda es el ajuste de la reactivación
// AUTOMÁTICA por marca.
//
//   reactivation_settings  una fila por marca: enabled (apagada por omisión), sequence_id (con qué secuencia retoma),
//                          min_days (desde hace cuántos días se considera frío), daily_cap (cuántos inscribe el reloj por
//                          día, para no inundar), revision (expectedRevision).
export default {
  name: 'reactivacion/0001-auto',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE reactivation_settings(
      brand_id TEXT PRIMARY KEY REFERENCES brands(id),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      sequence_id TEXT REFERENCES sequences(id),
      min_days INTEGER NOT NULL DEFAULT 3 CHECK(min_days BETWEEN 1 AND 90),
      daily_cap INTEGER NOT NULL DEFAULT 20 CHECK(daily_cap BETWEEN 1 AND 500),
      revision INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT REFERENCES users(id),
      updated_at INTEGER NOT NULL
    );`);
  },
};

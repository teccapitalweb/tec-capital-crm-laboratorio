// Resumen diario (docs/PLAN_RESUMEN_DIARIO.md): a quién, cuándo y por dónde le llega el resumen de cada marca, y el
// registro de cada envío (uno por persona, marca y día, para no repetirlo).
//
//   digest_recipients   una fila por persona del equipo: enabled, hour/minute en la zona de cada marca, scope
//                       ('per_brand' = un mensaje por marca, 'single' = un solo mensaje, 'brand' = sólo brand_id),
//                       parts (JSON con qué incluye), channel ('app' = aviso en la app, 'whatsapp' = plantilla aprobada
//                       al teléfono guardado), phone (sólo dígitos, del propio miembro del equipo), revision.
//   digest_runs         cada resumen que salió o falló: run_key único (persona:marca:día:scheduled, o manual con la hora),
//                       texto completo, canal, estado y detalle.
export default {
  name: 'resumen-diario/0001-digest',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE digest_recipients(
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      hour INTEGER NOT NULL DEFAULT 21 CHECK(hour BETWEEN 0 AND 23),
      minute INTEGER NOT NULL DEFAULT 0 CHECK(minute BETWEEN 0 AND 59),
      scope TEXT NOT NULL DEFAULT 'per_brand' CHECK(scope IN ('per_brand','single','brand')),
      brand_id TEXT REFERENCES brands(id),
      parts TEXT NOT NULL DEFAULT '{}',
      channel TEXT NOT NULL DEFAULT 'app' CHECK(channel IN ('app','whatsapp')),
      phone TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE digest_runs(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      brand_id TEXT REFERENCES brands(id),
      for_day TEXT NOT NULL,
      run_key TEXT NOT NULL UNIQUE,
      channel TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sent','failed')),
      detail TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX digest_runs_user ON digest_runs(user_id,created_at);`);
  },
};

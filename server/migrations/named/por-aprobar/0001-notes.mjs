// «Por aprobar» (docs/PLAN_POR_APROBAR.md): la bandeja única de lo que espera el visto bueno de una persona. La
// bandeja no guarda lo pendiente (lo lee de cada módulo); lo único propio son las notas «Pedir cambio a Claude».
//
//   approval_notes   una nota del equipo sobre algo pendiente: marca, de qué tipo es (propuesta, plantilla de
//                    WhatsApp, difusión, conocimiento) y su id, el nombre visible en ese momento, el texto de la nota,
//                    la «huella» de la cosa cuando se escribió (su revisión: si después cambia, se sabe que alguien la
//                    tocó tras la nota), quién la escribió y cuándo, y cuándo se cerró (a mano, o sola cuando la cosa
//                    deja de estar pendiente).
//
// No guarda datos de clientes: sólo texto del equipo sobre borradores. Índices para las consultas de
// server/modules/por-aprobar/repo.mjs: notas abiertas por marca y por cosa, y el historial por marca.
//
// Además, un índice sobre la actividad del conector (mcp_activity, de mcp-activity/0001) para saber «quién dejó esto»
// buscando por la cosa, sin recorrer toda la actividad de la marca. Va después en el registro; si esa tabla no existiera
// (una base armada sin ese módulo), el índice no se crea y la consulta sólo es más lenta.
export default {
  name: 'por-aprobar/0001-notes',
  after: [], // tabla propia; el índice sobre mcp_activity sólo se crea si esa tabla ya existe
  up(db) {
    db.exec(`
      CREATE TABLE approval_notes(
        id TEXT PRIMARY KEY,
        brand_id TEXT NOT NULL REFERENCES brands(id),
        kind TEXT NOT NULL CHECK(kind IN ('proposal','wa_template','broadcast','knowledge')),
        entity_id TEXT NOT NULL,
        entity_name TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL,
        stamp TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        closed_at INTEGER,
        closed_by TEXT REFERENCES users(id),
        client_ref TEXT UNIQUE
      );
      CREATE INDEX approval_notes_open ON approval_notes(brand_id, kind, entity_id) WHERE closed_at IS NULL;
      CREATE INDEX approval_notes_brand ON approval_notes(brand_id, created_at);`);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mcp_activity'").get())
      db.exec(`CREATE INDEX IF NOT EXISTS mcp_activity_entity_writes ON mcp_activity(entity_type, entity_id, id)
        WHERE kind='write' AND entity_id IS NOT NULL;`);
  },
};

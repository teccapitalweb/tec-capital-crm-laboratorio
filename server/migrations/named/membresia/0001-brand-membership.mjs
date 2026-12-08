// Membresía por marca (docs/PLAN_MEMBRESIA.md): la ficha del club o plataforma de cursos grabados de cada consultora,
// para que el asistente la mencione UNA vez por conversación en los momentos en que sirve («lo pienso», «está caro»,
// «no puedo a esa hora», grabaciones, otros cursos, o después de comprar). Apagada por omisión y vacía: nadie la llena
// por la marca; los precios los escribe una persona de la empresa (no se copian de una página).
//
//   brand_memberships  una fila por marca: enabled (apagada por omisión), name (cómo se llama), url (dónde se ve),
//                      summary (qué es, en una frase), monthly_cents / annual_cents (NULL = no se dice el precio),
//                      includes (un renglón por cosa que incluye), live_discount_pct (0 = no se menciona), trial (la
//                      prueba gratis, si la hay), revision (expectedRevision).
export default {
  name: 'membresia/0001-brand-membership',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE brand_memberships(
      brand_id TEXT PRIMARY KEY REFERENCES brands(id),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      name TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      monthly_cents INTEGER CHECK(monthly_cents IS NULL OR monthly_cents>0),
      annual_cents INTEGER CHECK(annual_cents IS NULL OR annual_cents>0),
      currency TEXT NOT NULL DEFAULT 'MXN',
      includes TEXT NOT NULL DEFAULT '',
      live_discount_pct INTEGER NOT NULL DEFAULT 0 CHECK(live_discount_pct BETWEEN 0 AND 90),
      trial TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT REFERENCES users(id),
      updated_at INTEGER NOT NULL
    );`);
  },
};

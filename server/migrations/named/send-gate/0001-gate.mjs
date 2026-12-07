// Puerta única de envíos (docs/PLAN_PUERTA_DE_ENVIOS.md). Dos tablas propias; ninguna guarda un teléfono en claro: la
// persona va como huella con llave de la instalación (server/lib/peer-key.mjs).
//
//   wa_preferences   lo que la persona fijó en su propio WhatsApp («detener promociones» / «reanudar»), una fila por
//                    persona, número y categoría. La baja queda además en el consentimiento del contacto; esta tabla
//                    es la red para quien todavía no tiene contacto.
//   send_gate_log    cada plantilla que llegó a la puerta: `passed` (salió hacia Meta), `rejected` (pasó la puerta y
//                    Meta la rechazó: no cuenta para el tope) o el motivo por el que la puerta la frenó. Sirve para
//                    contar el tope por persona sumando todas las vías y para explicar por qué algo no salió. Se
//                    borra a los 35 días. `send_key` es la llave del envío (el mensaje del chat o el destinatario
//                    de una difusión): un reintento del MISMO envío reutiliza su fila y no cuenta dos veces.
export default {
  name: 'send-gate/0001-gate',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE wa_preferences(
      peer TEXT NOT NULL,
      number_id TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'marketing_messages',
      value TEXT NOT NULL CHECK(value IN ('stop','resume')),
      at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(peer,number_id,category)
    );
    CREATE TABLE send_gate_log(
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      peer TEXT NOT NULL,
      number_id TEXT NOT NULL DEFAULT '',
      brand_id TEXT,
      category TEXT NOT NULL CHECK(category IN ('marketing','utility')),
      template TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL,
      exempt INTEGER NOT NULL DEFAULT 0 CHECK(exempt IN (0,1)),
      send_key TEXT
    );
    CREATE INDEX send_gate_log_peer ON send_gate_log(peer,at);
    CREATE INDEX send_gate_log_brand ON send_gate_log(brand_id,at);
    CREATE INDEX send_gate_log_key ON send_gate_log(send_key) WHERE send_key IS NOT NULL;`);
  },
};

// Consultas de «Por aprobar» (docs/PLAN_POR_APROBAR.md). Sólo lee lo pendiente de las tablas de cada módulo; lo único
// que escribe son las notas del equipo (approval_notes) y los avisos de la campana (notifications).
const marks = list => list.map(() => '?').join(',');

export function createRepo(db) {
  const one = sql => {
    const st = db.prepare(sql);
    return (...args) => st.get(...args);
  };
  const run = sql => {
    const st = db.prepare(sql);
    return (...args) => st.run(...args);
  };
  const inBrands = (sql, brandIds, ...rest) =>
    brandIds.length ? db.prepare(sql.replace('%IN%', marks(brandIds))).all(...brandIds, ...rest) : [];

  return {
    brandName: id => one('SELECT name FROM brands WHERE id=?')(id)?.name || id,
    userName: id => (id ? one('SELECT name FROM users WHERE id=?')(id)?.name || null : null),

    // ---- lo pendiente, por tipo (lo más reciente primero)
    waDrafts: (brandIds, limit) =>
      inBrands(
        "SELECT * FROM wa_templates WHERE status='draft' AND archived_at IS NULL AND brand_id IN (%IN%) ORDER BY updated_at DESC LIMIT ?",
        brandIds,
        limit,
      ),
    waTemplate: one('SELECT * FROM wa_templates WHERE id=?'),
    broadcastDrafts: (brandIds, limit) =>
      inBrands(
        "SELECT * FROM campaigns WHERE kind='template' AND status='draft' AND brand_id IN (%IN%) ORDER BY updated_at DESC LIMIT ?",
        brandIds,
        limit,
      ),
    knowledgeDrafts: (brandIds, limit) =>
      inBrands(
        `SELECT k.id,k.brand_id,k.course_id,k.topic,k.question,k.answer,k.revision,k.created_by,k.created_at,k.updated_at,
                c.title course_title
           FROM knowledge_entries k LEFT JOIN courses c ON c.id=k.course_id
          WHERE k.status='draft' AND k.brand_id IN (%IN%) ORDER BY k.updated_at DESC LIMIT ?`,
        brandIds,
        limit,
      ),
    certNames: (brandIds, limit) =>
      inBrands(
        `SELECT r.id,r.brand_id,r.requested_name,r.conversation_id,r.created_at,r.updated_at,
                e.id enrollment_id,ed.coordinator_id,ed.name edition_name,co.title course_title,ct.name contact_name
           FROM certificate_name_requests r
           JOIN enrollments e ON e.order_id=r.order_id AND e.status='enrolled'
           JOIN editions ed ON ed.id=e.edition_id
           JOIN courses co ON co.id=e.course_id
           JOIN contacts ct ON ct.id=r.contact_id
          WHERE r.status='pending' AND r.requested_name!='' AND r.brand_id IN (%IN%)
            AND NOT EXISTS(SELECT 1 FROM certificates x WHERE x.enrollment_id=e.id AND x.status='issued')
          ORDER BY r.updated_at DESC LIMIT ?`,
        brandIds,
        limit,
      ),

    // ---- cuántos hay, sin armar las tarjetas (el contador del menú)
    countProposals: brandIds =>
      inBrands(
        "SELECT brand_id,count(*) n FROM mcp_proposals WHERE status IN ('pending','approving') AND brand_id IN (%IN%) GROUP BY brand_id",
        brandIds,
      ),
    countWa: brandIds =>
      inBrands(
        "SELECT brand_id,count(*) n FROM wa_templates WHERE status='draft' AND archived_at IS NULL AND brand_id IN (%IN%) GROUP BY brand_id",
        brandIds,
      ),
    countBroadcasts: brandIds =>
      inBrands(
        "SELECT brand_id,count(*) n FROM campaigns WHERE kind='template' AND status='draft' AND brand_id IN (%IN%) GROUP BY brand_id",
        brandIds,
      ),
    countKnowledge: brandIds =>
      inBrands(
        "SELECT brand_id,count(*) n FROM knowledge_entries WHERE status='draft' AND brand_id IN (%IN%) GROUP BY brand_id",
        brandIds,
      ),

    // ---- qué dejó el asistente conectado: la última escritura del conector sobre cada cosa, con el nombre de la conexión
    // (sólo de las cosas listadas: la consulta no recorre toda la actividad de la marca)
    assistantTouched: (type, ids) =>
      ids.length
        ? db
            .prepare(
              `SELECT a.entity_id,a.created_at,COALESCE(k.name,g.client_name,'') source_name
                 FROM mcp_activity a LEFT JOIN api_keys k ON k.id=a.key_id LEFT JOIN mcp_oauth_grants g ON g.id=a.grant_id
                WHERE a.entity_type=? AND a.entity_id IN (${marks(ids)}) AND a.kind='write' AND a.outcome='ok'
                ORDER BY a.id`,
            )
            .all(type, ...ids)
        : [],

    // ---- ¿sigue pendiente? (para cerrar solas las notas de lo que ya se decidió)
    stillPending(kind, id) {
      // «aprobando» todavía puede volver a pendiente si la aprobación falla: la nota se conserva hasta que se decida
      if (kind === 'proposal')
        return Boolean(one("SELECT 1 FROM mcp_proposals WHERE id=? AND status IN ('pending','approving')")(id));
      if (kind === 'wa_template')
        return Boolean(one("SELECT 1 FROM wa_templates WHERE id=? AND status='draft' AND archived_at IS NULL")(id));
      if (kind === 'broadcast')
        return Boolean(one("SELECT 1 FROM campaigns WHERE id=? AND kind='template' AND status='draft'")(id));
      if (kind === 'knowledge')
        return Boolean(one("SELECT 1 FROM knowledge_entries WHERE id=? AND status='draft'")(id));
      return false;
    },

    // ---- notas «Pedir cambio a Claude»
    openNotes: brandIds =>
      inBrands(
        `SELECT n.*,u.name author FROM approval_notes n LEFT JOIN users u ON u.id=n.created_by
          WHERE n.closed_at IS NULL AND n.brand_id IN (%IN%) ORDER BY n.created_at`,
        brandIds,
      ),
    allOpenNotes: () =>
      db.prepare('SELECT id,kind,entity_id FROM approval_notes WHERE closed_at IS NULL LIMIT 500').all(),
    note: one('SELECT * FROM approval_notes WHERE id=?'),
    noteByRef: one('SELECT * FROM approval_notes WHERE client_ref=?'),
    insertNote: run(
      'INSERT INTO approval_notes(id,brand_id,kind,entity_id,entity_name,note,stamp,created_by,created_at,client_ref,before_preview) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    ),
    closeOpenNotesOf: run(
      'UPDATE approval_notes SET closed_at=?,closed_by=? WHERE brand_id=? AND kind=? AND entity_id=? AND closed_at IS NULL',
    ),
    closeNote: run('UPDATE approval_notes SET closed_at=?,closed_by=? WHERE id=? AND closed_at IS NULL'),
    // Cómo estaba una respuesta en la revisión que la nota vio (para las notas que no guardaron su «antes»).
    knowledgeVersion: one('SELECT snapshot FROM knowledge_versions WHERE entry_id=? AND revision=?'),
    knowledgeDraft: one(
      `SELECT k.id,k.brand_id,k.course_id,k.question,k.answer,k.revision,c.title course_title
         FROM knowledge_entries k LEFT JOIN courses c ON c.id=k.course_id
        WHERE k.id=? AND k.status='draft'`,
    ),

    // ---- avisos de la campana (la tabla de notificaciones de siempre; un aviso repetido no se duplica)
    staff: () => db.prepare("SELECT id,role FROM users WHERE role IN ('admin','agent') AND disabled=0").all(),
    notify: run(
      'INSERT OR IGNORE INTO notifications(id,user_id,brand_id,conversation_id,kind,title,event_key,created_at) VALUES(?,?,?,NULL,?,?,?,?)',
    ),
    brandIds: () =>
      db
        .prepare('SELECT id FROM brands ORDER BY created_at,id')
        .all()
        .map(b => b.id),
    recentProposals: since =>
      db
        .prepare(
          "SELECT id,brand_id,action,entity_name,created_at FROM mcp_proposals WHERE status='pending' AND created_at>=? ORDER BY created_at LIMIT 200",
        )
        .all(since),
    recentAssistant: (type, since) =>
      db
        .prepare(
          "SELECT brand_id,entity_id,max(created_at) last_at FROM mcp_activity WHERE entity_type=? AND kind='write' AND outcome='ok' AND entity_id IS NOT NULL AND created_at>=? GROUP BY brand_id,entity_id LIMIT 500",
        )
        .all(type, since),
    campaign: one("SELECT * FROM campaigns WHERE id=? AND kind='template'"),
    knowledgeDraftCount: one("SELECT count(*) n FROM knowledge_entries WHERE brand_id=? AND status='draft'"),

    // ---- vigía: una firma barata, por marca, de lo pendiente que cambia en otros módulos sin avisar en vivo
    knowledgeSignature: () =>
      db
        .prepare(
          "SELECT brand_id,count(*) n,max(updated_at) m,sum(revision) r FROM knowledge_entries WHERE status='draft' GROUP BY brand_id",
        )
        .all(),
    certNameSignature: () =>
      db
        .prepare(
          "SELECT brand_id,count(*) n,max(updated_at) m FROM certificate_name_requests WHERE status='pending' AND requested_name!='' GROUP BY brand_id",
        )
        .all(),
  };
}

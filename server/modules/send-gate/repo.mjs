// Consultas de la puerta única de envíos (docs/PLAN_PUERTA_DE_ENVIOS.md). Todas son lecturas o escrituras de UNA
// sentencia: la puerta corre justo antes de pedirle un envío a Meta, sin transacción abierta.
const DAY = 24 * 3600_000;

export function createRepo(db) {
  const cache = new Map();
  const q = sql => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  return {
    number: id => q('SELECT phone_number_id,brand_id,listen_allow FROM wa_numbers WHERE phone_number_id=?').get(id),
    // UNIQUE(name, language): si el idioma no coincide se toma la de ese nombre (la categoría es de la plantilla).
    template: (name, language) =>
      q('SELECT category FROM wa_templates WHERE name=? AND language=?').get(name, language ?? '') ??
      q('SELECT category FROM wa_templates WHERE name=? ORDER BY updated_at DESC LIMIT 1').get(name),

    // ---- baja
    stopped: peer => Boolean(q("SELECT 1 FROM wa_preferences WHERE peer=? AND value='stop' LIMIT 1").get(peer)),
    // Con la lista de marcas por delante el índice (brand_id, phone_key) sirve; sin ella habría que recorrer contactos.
    optedOutByPhone: key =>
      Boolean(
        q(
          "SELECT 1 FROM contacts c JOIN contact_consent k ON k.contact_id=c.id WHERE c.brand_id IN (SELECT id FROM brands) AND c.phone_key=? AND k.status='opted_out' LIMIT 1",
        ).get(key),
      ),
    optedOutByConversation: id =>
      Boolean(
        q(
          "SELECT 1 FROM conversation_opportunities co JOIN opportunities o ON o.id=co.opportunity_id JOIN contact_consent k ON k.contact_id=o.contact_id WHERE co.conversation_id=? AND k.status='opted_out' LIMIT 1",
        ).get(id),
      ),
    setPreference: (peer, numberId, category, value, at, t) =>
      q(
        'INSERT INTO wa_preferences(peer,number_id,category,value,at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(peer,number_id,category) DO UPDATE SET value=excluded.value,at=excluded.at,updated_at=excluded.updated_at WHERE excluded.at>=wa_preferences.at',
      ).run(peer, numberId, category, value, at, t).changes,
    contactsByPhone: key =>
      q("SELECT id,brand_id FROM contacts WHERE brand_id IN (SELECT id FROM brands) AND phone_key=? AND phone_key!=''")
        .all(key)
        .map(r => r),
    // Teléfonos conocidos de quien se identifica por su identificador de usuario de WhatsApp (identity_keys).
    phonesOfUser: id =>
      q(
        "SELECT p.value v FROM identity_keys k JOIN identity_keys p ON p.user_id=k.user_id AND p.kind='wa_phone' WHERE k.kind IN ('wa_bsuid','wa_parent_bsuid') AND k.value=? UNION SELECT wa_id v FROM identity_keys WHERE kind IN ('wa_bsuid','wa_parent_bsuid') AND value=? AND wa_id IS NOT NULL AND wa_id!=''",
      )
        .all(id, id)
        .map(r => r.v),
    contactsByPeer: (numberId, peer) =>
      q(
        'SELECT DISTINCT o.contact_id id,c.brand_id FROM conversations c JOIN conversation_opportunities co ON co.conversation_id=c.id JOIN opportunities o ON o.id=co.opportunity_id WHERE c.wa_number=? AND c.wa_peer=?',
      ).all(numberId, peer),

    // ---- tope por persona: lo que pasó la puerta (y Meta no rechazó), sin los teléfonos del equipo
    // `key`: la llave de ESTE envío; su propia fila (un intento anterior del mismo mensaje) no cuenta contra él.
    counts(peer, t, key = null) {
      const r = q(
        "SELECT COALESCE(SUM(category='marketing' AND at>?),0) marketingDay, COALESCE(SUM(category='marketing'),0) marketingWeek, COALESCE(SUM(at>?),0) templatesDay FROM send_gate_log WHERE peer=? AND at>? AND outcome='passed' AND exempt=0 AND (send_key IS NULL OR send_key!=?)",
      ).get(t - DAY, t - DAY, peer, t - 7 * DAY, key ?? '');
      return { marketingDay: r.marketingDay, marketingWeek: r.marketingWeek, templatesDay: r.templatesDay };
    },
    log: (t, peer, numberId, brandId, category, template, outcome, exempt, key = null) =>
      Number(
        q(
          'INSERT INTO send_gate_log(at,peer,number_id,brand_id,category,template,outcome,exempt,send_key) VALUES(?,?,?,?,?,?,?,?,?)',
        ).run(t, peer, numberId, brandId, category, template, outcome, exempt ? 1 : 0, key).lastInsertRowid,
      ),
    // El intento anterior de este mismo envío que pasó la puerta (salió, o Meta lo rechazó), si lo hubo.
    attempt: key =>
      q(
        "SELECT seq FROM send_gate_log WHERE send_key=? AND outcome IN ('passed','rejected') ORDER BY seq DESC LIMIT 1",
      ).get(key)?.seq ?? null,
    // el reintento cuenta desde AHORA: una fila de hace días no debe quedar fuera de la ventana del tope
    again: (seq, t) => q("UPDATE send_gate_log SET outcome='passed',at=? WHERE seq=?").run(t, seq),
    reject: seq => q("UPDATE send_gate_log SET outcome='rejected' WHERE seq=? AND outcome='passed'").run(seq),
    prune: before => q('DELETE FROM send_gate_log WHERE at<?').run(before).changes,

    // ---- lectura para la pantalla y el conector (sólo cifras: nunca la persona)
    byOutcome: (brandId, since) =>
      q(
        'SELECT outcome,category,count(*) n,count(DISTINCT peer) people FROM send_gate_log WHERE brand_id=? AND at>? GROUP BY outcome,category',
      ).all(brandId, since),
    recentBlocks: (brandId, since, limit) =>
      q(
        "SELECT at,number_id,category,template,outcome FROM send_gate_log WHERE brand_id=? AND at>? AND outcome NOT IN ('passed','rejected') ORDER BY seq DESC LIMIT ?",
      ).all(brandId, since, limit),
    stops: brandId =>
      q(
        "SELECT count(DISTINCT p.peer) n FROM wa_preferences p JOIN wa_numbers n ON n.phone_number_id=p.number_id WHERE n.brand_id=? AND p.value='stop'",
      ).get(brandId).n,
    teamPhones: () => [
      ...q("SELECT phone FROM digest_recipients WHERE phone!=''")
        .all()
        .map(r => r.phone),
    ],
    listenAllow: () =>
      q("SELECT listen_allow FROM wa_numbers WHERE listen_allow IS NOT NULL AND listen_allow!=''")
        .all()
        .map(r => r.listen_allow),
  };
}

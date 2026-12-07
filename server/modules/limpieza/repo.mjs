// Consultas de «Empezar en limpio» (sólo lectura; el borrado lo hace server/lib/purge.mjs). Todo va por marca.
export function createRepo(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const n = (sql, ...args) => one(sql, ...args)?.n ?? 0;

  return {
    brands: () => all('SELECT id,name FROM brands ORDER BY created_at,id'),
    brand: brandId => one('SELECT id,name FROM brands WHERE id=?', brandId),
    // ¿La marca puede tener clientes de verdad? Modo real encendido, un número real de WhatsApp o chats que llegaron por él.
    live: brandId =>
      one('SELECT enabled FROM brand_real_mode WHERE brand_id=?', brandId)?.enabled === 1 ||
      n('SELECT count(*) n FROM wa_numbers WHERE brand_id=? AND enabled=1', brandId) > 0 ||
      n('SELECT count(*) n FROM conversations WHERE brand_id=? AND wa_number IS NOT NULL', brandId) > 0,
    // Algo que está escribiendo en la marca ahora mismo: una difusión saliendo o una importación a medias.
    sending: brandId => n("SELECT count(*) n FROM campaigns WHERE brand_id=? AND status='sending'", brandId) > 0,
    importing: brandId =>
      n("SELECT count(*) n FROM contact_imports WHERE brand_id=? AND state IN ('validating','applying')", brandId) > 0,
    // Una demostración o una jornada simulada en marcha escribe en la marca: hay que terminarla antes.
    simulating(brandId) {
      const runs = all("SELECT brand_ids FROM simulator_runs WHERE state='running'");
      const demo = runs.some(run => {
        try {
          return JSON.parse(run.brand_ids).includes(brandId);
        } catch {
          return false;
        }
      });
      return (
        demo || n("SELECT count(*) n FROM jornada_runs WHERE brand_id=? AND state IN ('running','paused')", brandId) > 0
      );
    },
    totals: brandId => ({
      contacts: n('SELECT count(*) n FROM contacts WHERE brand_id=?', brandId),
      conversations: n('SELECT count(*) n FROM conversations WHERE brand_id=?', brandId),
      messages: n(
        'SELECT count(*) n FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.brand_id=?',
        brandId,
      ),
      orders: n('SELECT count(*) n FROM orders WHERE brand_id=?', brandId),
      enrollments: n('SELECT count(*) n FROM enrollments WHERE brand_id=?', brandId),
    }),
    // Conversaciones de la marca cuyo cliente no tiene contacto en ella: se van con la limpieza.
    orphans: brandId =>
      n(
        `SELECT count(*) n FROM conversations v WHERE v.brand_id=? AND NOT EXISTS
          (SELECT 1 FROM contacts c WHERE c.brand_id=v.brand_id AND c.source_user_id=v.customer_id)`,
        brandId,
      ),
    contacts: brandId =>
      all(
        `SELECT c.id,c.name,c.phone,c.source_user_id,c.created_at,u.role user_role,
          COALESCE((SELECT w.wa_id FROM wa_identities w WHERE w.user_id=c.source_user_id),
            (SELECT k.wa_id FROM identity_keys k WHERE k.user_id=c.source_user_id AND k.wa_id IS NOT NULL LIMIT 1)) wa_id,
          -- Vino por un WhatsApp de verdad: tiene identidad de WhatsApp (con o sin teléfono) o un chat por un número real.
          (EXISTS(SELECT 1 FROM wa_identities w WHERE w.user_id=c.source_user_id)
            OR EXISTS(SELECT 1 FROM identity_keys k WHERE k.user_id=c.source_user_id AND k.kind LIKE 'wa%')
            OR EXISTS(SELECT 1 FROM conversations v WHERE v.brand_id=c.brand_id AND v.customer_id=c.source_user_id
              AND v.wa_number IS NOT NULL)) wa,
          EXISTS(SELECT 1 FROM contact_consent k WHERE k.contact_id=c.id AND k.status='opted_out') opted_out,
          EXISTS(SELECT 1 FROM simulator_actors s WHERE s.user_id=c.source_user_id) demo,
          (SELECT count(*) FROM conversations v WHERE v.brand_id=c.brand_id AND v.customer_id=c.source_user_id) conversations,
          (SELECT count(*) FROM messages m JOIN conversations v ON v.id=m.conversation_id
            WHERE v.brand_id=c.brand_id AND v.customer_id=c.source_user_id) messages,
          (SELECT max(v.updated_at) FROM conversations v WHERE v.brand_id=c.brand_id AND v.customer_id=c.source_user_id) last_at,
          (SELECT count(*) FROM orders o WHERE o.contact_id=c.id) orders,
          (SELECT count(*) FROM enrollments e WHERE e.contact_id=c.id AND e.status='enrolled') enrollments
        FROM contacts c LEFT JOIN users u ON u.id=c.source_user_id WHERE c.brand_id=?
        ORDER BY wa DESC,COALESCE(last_at,c.created_at) DESC,c.id`,
        brandId,
      ),
    stillUsed: storageName => Boolean(one('SELECT 1 x FROM attachments WHERE storage_name=? LIMIT 1', storageName)),
  };
}

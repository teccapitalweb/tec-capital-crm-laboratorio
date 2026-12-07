// Motor de «Empezar en limpio» (docs/PLAN_EMPEZAR_EN_LIMPIO.md): borra de una marca los contactos de prueba y todo lo que
// cuelga de ellos (conversaciones, mensajes, pedidos, inscripciones, intereses…), conservando intactos los contactos que
// la persona elige. No tiene rutas: lo usa el módulo server/modules/limpieza.
//
// Cómo decide qué borrar:
//   1. Semillas: los contactos de la marca que no se conservan y las conversaciones de la marca cuyo cliente no es el
//      de un contacto conservado.
//   2. Cierre: desde las semillas sigue las llaves foráneas de la lista CASCADE (hijo → padre) hasta que no aparece
//      nada nuevo. Cada arista está escrita aquí a mano: una tabla nueva que apunte a algo borrable y no esté
//      clasificada detiene la limpieza (y hace fallar test/purge.test.mjs) en lugar de dejar filas colgando.
//   3. Guardas: nada de otra marca ni de un contacto o conversación que se conserva puede caer en el cierre.
//   4. Borra con las llaves foráneas diferidas y, antes de confirmar, comprueba que no quedó ninguna rota.
//
// La vista previa ejecuta exactamente lo mismo dentro de una transacción y la deshace: lo que enseña es lo que pasaría.
// Las personas (users de tipo cliente y persons) sólo se borran si se quedan sin nada en ninguna marca.
import { createHash } from 'node:crypto';

// hijo.columna>padre.columna: al borrarse la fila del padre se borra la del hijo.
export const CASCADE = Object.freeze([
  'appointments.conversation_id>conversations.id',
  'appointments.reminder_id>scheduled_messages.id',
  'attachments.conversation_id>conversations.id',
  'attendance.enrollment_id>enrollments.id',
  'audience_members.contact_id>contacts.id',
  'automation_events.step_id>automation_steps.id',
  'automation_rule_runs.conversation_id>conversations.id',
  'automation_runs.conversation_id>conversations.id',
  'automation_runs.step_id>automation_steps.id',
  'automation_steps.conversation_id>conversations.id',
  'campaign_recipients.contact_id>contacts.id',
  'campaign_recipients.conversation_id>conversations.id',
  'campaign_recipients.message_id>messages.id',
  'campaign_recipients.step_id>automation_steps.id',
  'certificate_credits.certificate_id>certificates.id',
  'certificate_name_events.contact_id>contacts.id',
  'certificate_name_events.order_id>orders.id',
  'certificate_name_requests.contact_id>contacts.id',
  'certificate_name_requests.conversation_id>conversations.id',
  'certificate_name_requests.message_id>messages.id',
  'certificate_name_requests.order_id>orders.id',
  'certificates.contact_id>contacts.id',
  'certificates.enrollment_id>enrollments.id',
  'channel_events.conversation_id>conversations.id',
  'channel_events.message_id>messages.id',
  'chatflow_events.session_id>chatflow_sessions.id',
  'chatflow_sessions.conversation_id>conversations.id',
  'commission_entries.ledger_id>ledger_entries.id',
  'contact_attribute_values.contact_id>contacts.id',
  'contact_consent.contact_id>contacts.id',
  'contact_tag_links.contact_id>contacts.id',
  'conversation_cycles.conversation_id>conversations.id',
  'conversation_cycles.opportunity_id>opportunities.id',
  'conversation_opportunities.conversation_id>conversations.id',
  'conversation_opportunities.opportunity_id>opportunities.id',
  'conversation_quote_scope.conversation_id>conversations.id',
  'conversation_summaries.conversation_id>conversations.id',
  'course_access_deliveries.conversation_id>conversations.id',
  'course_access_deliveries.enrollment_id>enrollments.id',
  'course_access_deliveries.message_id>messages.id',
  'crm_events.opportunity_id>opportunities.id',
  'enrollments.contact_id>contacts.id',
  'enrollments.opportunity_id>opportunities.id',
  'enrollments.order_id>orders.id',
  'flow_runs.conversation_id>conversations.id',
  'internal_notes.contact_id>contacts.id',
  'jobs.conversation_id>conversations.id',
  'jobs.message_id>messages.id',
  'jornada_alerts.conversation_id>conversations.id',
  'jornada_arrivals.actor_id>simulator_actors.id',
  'ledger_entries.contact_id>contacts.id',
  'ledger_entries.enrollment_id>enrollments.id',
  'ledger_entries.order_id>orders.id',
  'messages.attachment_id>attachments.id',
  'messages.conversation_id>conversations.id',
  'notifications.conversation_id>conversations.id',
  'operation_events.conversation_id>conversations.id',
  'opportunities.contact_id>contacts.id',
  'opportunity_events.opportunity_id>opportunities.id',
  'orders.contact_id>contacts.id',
  'orders.conversation_id>conversations.id',
  'orders.enrollment_id>enrollments.id',
  'orders.opportunity_id>opportunities.id',
  'payment_events.order_id>orders.id',
  'receipts.attachment_id>attachments.id',
  'receipts.conversation_id>conversations.id',
  'receipts.message_id>messages.id',
  'receipts.order_id>orders.id',
  'reply_log.conversation_id>conversations.id',
  'reply_log.reply_message_id>messages.id',
  'reply_log.trigger_message_id>messages.id',
  'scheduled_messages.conversation_id>conversations.id',
  'scheduled_messages.message_id>messages.id',
  'sequence_enrollments.conversation_id>conversations.id',
  'sequence_events.conversation_id>conversations.id',
  'sequence_events.enrollment_id>sequence_enrollments.id',
  'service_state.conversation_id>conversations.id',
  'session_payments.enrollment_id>enrollments.id',
  'session_payments.order_id>orders.id',
  'simulator_actors.conversation_id>conversations.id',
  'survey_answers.token>survey_invites.token',
  'survey_invites.contact_id>contacts.id',
  'survey_invites.conversation_id>conversations.id',
  'survey_invites.enrollment_id>enrollments.id',
  'tasks.opportunity_id>opportunities.id',
  'transfers.conversation_id>conversations.id',
]);

// hijo.columna>padre.columna: la fila del hijo se queda y sólo pierde el vínculo.
export const NULLIFY = Object.freeze([
  'conversations.previous_id>conversations.id',
  'legacy_records.contact_id>contacts.id', // un histórico importado deja de estar ligado al contacto
]);

// Lo que es de un perfil de cliente y se va con él. Cualquier otra referencia a ese perfil hace que se conserve.
export const USER_OWNED = Object.freeze([
  'sessions.user_id',
  'user_mfa.user_id',
  'wa_identities.user_id',
  'identity_keys.user_id',
  'wa_peer_state.user_id',
  'preferences.user_id',
  'push_prefs.user_id',
  'push_subscriptions.user_id',
  'recovery_tokens.user_id',
  'jornada_arrivals.user_id',
  'simulator_actors.user_id',
]);

// Lo que es de una persona (persons) y se va con ella.
export const PERSON_OWNED = Object.freeze([
  'person_identities.person_id',
  'person_consent_events.person_id',
  'person_candidates.person_a',
  'person_candidates.person_b',
]);

const SEEDS = ['contacts', 'conversations'];
const q = name => '"' + String(name).replace(/"/g, '""') + '"';
const key = e => `${e.child}.${e.col}>${e.parent}.${e.to}`;

// Todas las llaves foráneas de la base: {child, col, parent, to}.
export function foreignKeys(db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map(row => row.name);
  const pk = new Map();
  const primary = table => {
    if (!pk.has(table))
      pk.set(
        table,
        db
          .prepare(`PRAGMA table_info(${q(table)})`)
          .all()
          .find(c => c.pk === 1)?.name ?? 'rowid',
      );
    return pk.get(table);
  };
  const edges = [];
  for (const child of tables)
    for (const f of db.prepare(`PRAGMA foreign_key_list(${q(child)})`).all())
      edges.push({ child, col: f.from, parent: f.table, to: f.to || primary(f.table) });
  return edges;
}

// El mapa de la limpieza para esta base: las aristas que seguirá, las tablas que puede tocar y las que NO están
// clasificadas (una llave foránea hacia una tabla borrable que no figura en CASCADE ni en NULLIFY).
export function purgeGraph(db) {
  const all = foreignKeys(db);
  const cascade = new Set(CASCADE),
    nullify = new Set(NULLIFY);
  const reachable = new Set(SEEDS);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of all)
      if (cascade.has(key(e)) && reachable.has(e.parent) && !reachable.has(e.child)) {
        reachable.add(e.child);
        grew = true;
      }
  }
  const present = new Set(all.map(key));
  return {
    reachable: [...reachable].sort(),
    cascade: all.filter(e => cascade.has(key(e)) && reachable.has(e.parent)),
    nullify: all.filter(e => nullify.has(key(e)) && reachable.has(e.parent)),
    unclassified: all
      .filter(e => reachable.has(e.parent) && !cascade.has(key(e)) && !nullify.has(key(e)))
      .map(key)
      .sort(),
    // Aristas escritas aquí que la base ya no tiene (una tabla renombrada o retirada): hay que quitarlas de la lista.
    stale: [...CASCADE, ...NULLIFY].filter(k => !present.has(k)).sort(),
  };
}

export function createPurge({ db, fail, now = Date.now }) {
  const stop = (message, code, details) =>
    fail ? fail(409, message, { code, details }) : Object.assign(new Error(message), { status: 409, code, details });
  const scalar = (sql, ...args) => Object.values(db.prepare(sql).get(...args) ?? { n: 0 })[0];
  const columns = table =>
    db
      .prepare(`PRAGMA table_info(${q(table)})`)
      .all()
      .map(c => c.name);
  const withoutRowid = () =>
    new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE '%WITHOUT ROWID%'")
        .all()
        .map(row => row.name),
    );
  const violations = () => {
    const out = new Map();
    for (const v of db.prepare('PRAGMA foreign_key_check').all()) out.set(v.table, (out.get(v.table) ?? 0) + 1);
    return out;
  };
  // Filas de `table` marcadas para borrar.
  const marked = table => `(SELECT rid FROM limpieza_rows WHERE tbl='${table}')`;
  const markedKeys = (table, column) => `(SELECT ${q(column)} FROM ${q(table)} WHERE rowid IN ${marked(table)})`;

  function prepareTemp() {
    db.exec(`
      DROP TABLE IF EXISTS temp.limpieza_rows;
      DROP TABLE IF EXISTS temp.limpieza_keep;
      DROP TABLE IF EXISTS temp.limpieza_ids;
      DROP TABLE IF EXISTS temp.limpieza_users;
      DROP TABLE IF EXISTS temp.limpieza_persons;
      CREATE TEMP TABLE limpieza_rows(tbl TEXT NOT NULL, rid INTEGER NOT NULL, PRIMARY KEY(tbl, rid)) WITHOUT ROWID;
      CREATE TEMP TABLE limpieza_keep(id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TEMP TABLE limpieza_ids(id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TEMP TABLE limpieza_users(id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TEMP TABLE limpieza_persons(id TEXT PRIMARY KEY) WITHOUT ROWID;
    `);
  }
  function dropTemp() {
    try {
      db.exec(`
        DROP TABLE IF EXISTS temp.limpieza_rows;
        DROP TABLE IF EXISTS temp.limpieza_keep;
        DROP TABLE IF EXISTS temp.limpieza_ids;
        DROP TABLE IF EXISTS temp.limpieza_users;
        DROP TABLE IF EXISTS temp.limpieza_persons;
      `);
    } catch {
      // Las tablas temporales se van solas al cerrar la conexión.
    }
  }

  // Todo el trabajo, dentro de una transacción que el llamador confirma o deshace.
  function work(brandId, keepIds, { events = null, actorId = null, runId = null } = {}) {
    const graph = purgeGraph(db);
    if (graph.unclassified.length)
      throw stop(
        'Esta versión del CRM tiene tablas que la limpieza todavía no conoce. No se borró nada.',
        'purge_unclassified',
        { edges: graph.unclassified },
      );
    const leaves = withoutRowid();
    const before = violations();
    db.exec('PRAGMA defer_foreign_keys=ON');

    // ---- 1. A quién se conserva --------------------------------------------------------------------------------------
    const keep = [...new Set(keepIds)];
    db.prepare(
      'INSERT INTO limpieza_keep SELECT id FROM contacts WHERE brand_id=? AND id IN (SELECT value FROM json_each(?))',
    ).run(brandId, JSON.stringify(keep));
    if (scalar('SELECT count(*) n FROM limpieza_keep') !== keep.length)
      throw stop('Uno de los contactos que quieres conservar ya no existe. Vuelve a revisar la lista.', 'keep_unknown');

    // ---- 2. Semillas y cierre ----------------------------------------------------------------------------------------
    db.prepare(
      "INSERT INTO limpieza_rows SELECT 'contacts',rowid FROM contacts WHERE brand_id=? AND id NOT IN (SELECT id FROM limpieza_keep)",
    ).run(brandId);
    db.prepare(
      `INSERT INTO limpieza_rows SELECT 'conversations',rowid FROM conversations WHERE brand_id=? AND customer_id NOT IN
        (SELECT source_user_id FROM contacts WHERE brand_id=? AND source_user_id IS NOT NULL AND id IN (SELECT id FROM limpieza_keep))`,
    ).run(brandId, brandId);
    const inner = graph.cascade.filter(e => !leaves.has(e.child));
    const leafEdges = graph.cascade.filter(e => leaves.has(e.child));
    for (const e of graph.cascade)
      if (leaves.has(e.parent)) throw stop('La limpieza no sabe borrar desde ' + e.parent + '.', 'purge_unsupported');
    const grow = inner.map(e =>
      db.prepare(
        `INSERT OR IGNORE INTO limpieza_rows SELECT '${e.child}',c.rowid FROM ${q(e.child)} c JOIN ${q(e.parent)} p ON c.${q(e.col)}=p.${q(e.to)}
          JOIN limpieza_rows x ON x.tbl='${e.parent}' AND x.rid=p.rowid`,
      ),
    );
    for (let grew = true; grew;) {
      grew = false;
      for (const statement of grow) if (statement.run().changes) grew = true;
    }
    const touched = db
      .prepare('SELECT tbl,count(*) n,total(rid) sum FROM limpieza_rows GROUP BY tbl ORDER BY tbl')
      .all();

    // ---- 3. Guardas: nada de otra marca ni de lo que se conserva -----------------------------------------------------
    for (const { tbl } of touched) {
      const cols = columns(tbl);
      const where = [];
      if (cols.includes('brand_id')) where.push({ sql: 'brand_id IS NOT NULL AND brand_id<>?', args: [brandId] });
      if (cols.includes('contact_id') && tbl !== 'contacts')
        where.push({ sql: 'contact_id IN (SELECT id FROM limpieza_keep)', args: [] });
      // La conversación de una fila que se borra tiene que borrarse también: ni una conservada ni una de otra marca.
      if (cols.includes('conversation_id'))
        where.push({
          sql: `conversation_id IS NOT NULL AND conversation_id NOT IN ${markedKeys('conversations', 'id')}`,
          args: [],
        });
      for (const w of where)
        if (scalar(`SELECT count(*) n FROM ${q(tbl)} WHERE rowid IN ${marked(tbl)} AND ${w.sql}`, ...w.args))
          throw stop(
            'Hay registros cruzados entre algo que se borra y algo que se conserva. No se borró nada.',
            'purge_crossed',
            { table: tbl },
          );
    }
    if (
      scalar(
        `SELECT count(*) n FROM contacts WHERE rowid IN ${marked('contacts')} AND id IN (SELECT id FROM limpieza_keep)`,
      )
    )
      throw stop('Un contacto que se conserva quedó marcado para borrar. No se borró nada.', 'purge_crossed');

    // ---- 4. Lo que hay que anotar antes de borrar --------------------------------------------------------------------
    const counts = new Map(touched.map(row => [row.tbl, row.n]));
    const add = (table, n) => n && counts.set(table, (counts.get(table) ?? 0) + n);
    for (const { tbl } of touched)
      if (columns(tbl).includes('id'))
        db.exec(
          `INSERT OR IGNORE INTO limpieza_ids SELECT CAST(id AS TEXT) FROM ${q(tbl)} WHERE rowid IN ${marked(tbl)} AND id IS NOT NULL`,
        );
    db.exec(`
      INSERT OR IGNORE INTO limpieza_users SELECT customer_id FROM conversations WHERE rowid IN ${marked('conversations')};
      INSERT OR IGNORE INTO limpieza_users SELECT source_user_id FROM contacts WHERE rowid IN ${marked('contacts')} AND source_user_id IS NOT NULL;
      INSERT OR IGNORE INTO limpieza_persons SELECT persona_id FROM contacts WHERE rowid IN ${marked('contacts')} AND persona_id IS NOT NULL;
      DELETE FROM limpieza_users WHERE id NOT IN (SELECT id FROM users WHERE role='customer');
    `);
    const removed = db
      .prepare(`SELECT id FROM contacts WHERE rowid IN ${marked('contacts')} ORDER BY id`)
      .all()
      .map(row => row.id);
    // Las listas llevan su cuenta guardada: se recalcula para las que pierden a alguien.
    const lists = db
      .prepare(
        `SELECT DISTINCT audience_id id FROM audience_members WHERE contact_id IN ${markedKeys('contacts', 'id')}`,
      )
      .all()
      .map(row => row.id);
    const files = db
      .prepare(`SELECT id,storage_name FROM attachments WHERE rowid IN ${marked('attachments')}`)
      .all()
      .map(row => row.storage_name);
    const seats = db
      .prepare(
        `SELECT edition_id,count(*) n FROM enrollments WHERE rowid IN ${marked('enrollments')} AND status='enrolled' GROUP BY edition_id`,
      )
      .all();

    // ---- 5. Vínculos que sólo se sueltan y registros sin llave foránea -----------------------------------------------
    for (const e of graph.nullify)
      db.exec(
        `UPDATE ${q(e.child)} SET ${q(e.col)}=NULL WHERE ${q(e.col)} IN ${markedKeys(e.parent, e.to)}` +
          (e.child === e.parent || counts.has(e.child) ? ` AND rowid NOT IN ${marked(e.child)}` : ''),
      );
    const gone = markedKeys('contacts', 'id');
    for (const table of ['contact_attribute_events', 'contact_attribute_requests', 'contact_consent_events'])
      add(table, db.prepare(`DELETE FROM ${q(table)} WHERE brand_id=? AND contact_id IN ${gone}`).run(brandId).changes);
    db.exec(`UPDATE contact_import_rows SET contact_id=NULL WHERE contact_id IN ${gone}`);
    add(
      'contact_merges',
      db
        .prepare(`DELETE FROM contact_merges WHERE brand_id=? AND (kept_id IN ${gone} OR merged_id IN ${gone})`)
        .run(brandId).changes,
    );
    // Avisos del equipo sin conversación (por ejemplo «nueva inscripción») cuya clave nombra algo que se borra.
    add(
      'notifications',
      db
        .prepare(
          `DELETE FROM notifications WHERE brand_id=? AND conversation_id IS NULL AND EXISTS
            (SELECT 1 FROM limpieza_ids i WHERE instr(notifications.event_key, ':' || i.id) > 0)`,
        )
        .run(brandId).changes,
    );
    // Los sucesos de lo que se borra (llevan nombres en su contenido) y sus entregas pendientes.
    const events_ = `(SELECT seq FROM domain_events WHERE brand_id=? AND entity_kind<>'edition' AND entity_id IN (SELECT id FROM limpieza_ids))`;
    add(
      'domain_deliveries',
      db.prepare(`DELETE FROM domain_deliveries WHERE event_seq IN ${events_}`).run(brandId).changes,
    );
    add(
      'webhook_deliveries',
      db.prepare(`DELETE FROM webhook_deliveries WHERE event_seq IN ${events_}`).run(brandId).changes,
    );
    add(
      'domain_events',
      db
        .prepare(
          "DELETE FROM domain_events WHERE brand_id=? AND entity_kind<>'edition' AND entity_id IN (SELECT id FROM limpieza_ids)",
        )
        .run(brandId).changes,
    );

    // ---- 6. Borrar ---------------------------------------------------------------------------------------------------
    // Primero las tablas sin rowid (no caben en limpieza_rows): se borran por la llave de su padre, que aún existe.
    for (const e of leafEdges)
      add(
        e.child,
        db.prepare(`DELETE FROM ${q(e.child)} WHERE ${q(e.col)} IN ${markedKeys(e.parent, e.to)}`).run().changes,
      );
    for (const { tbl } of touched) db.exec(`DELETE FROM ${q(tbl)} WHERE rowid IN ${marked(tbl)}`);
    if (lists.length)
      db.prepare(
        `UPDATE audiences SET member_count=(SELECT count(*) FROM audience_members m WHERE m.audience_id=audiences.id),counted_at=?
          WHERE brand_id=? AND id IN (SELECT value FROM json_each(?))`,
      ).run(now(), brandId, JSON.stringify(lists));

    // ---- 7. Personas y perfiles que se quedaron sin nada -------------------------------------------------------------
    const all = foreignKeys(db);
    const personOwned = new Set(PERSON_OWNED),
      userOwned = new Set(USER_OWNED);
    for (const e of all.filter(x => x.parent === 'persons' && !personOwned.has(x.child + '.' + x.col)))
      db.exec(
        `DELETE FROM limpieza_persons WHERE id IN (SELECT ${q(e.col)} FROM ${q(e.child)} WHERE ${q(e.col)} IS NOT NULL)`,
      );
    const persons = '(SELECT id FROM limpieza_persons)';
    for (const owned of PERSON_OWNED) {
      const [table, column] = owned.split('.');
      add(table, db.prepare(`DELETE FROM ${q(table)} WHERE ${q(column)} IN ${persons}`).run().changes);
    }
    add(
      'person_merges',
      db.prepare(`DELETE FROM person_merges WHERE kept_id IN ${persons} OR merged_id IN ${persons}`).run().changes,
    );
    const personEvents = `(SELECT seq FROM domain_events WHERE entity_kind='person' AND entity_id IN ${persons})`;
    add(
      'domain_deliveries',
      db.prepare(`DELETE FROM domain_deliveries WHERE event_seq IN ${personEvents}`).run().changes,
    );
    add(
      'webhook_deliveries',
      db.prepare(`DELETE FROM webhook_deliveries WHERE event_seq IN ${personEvents}`).run().changes,
    );
    add(
      'domain_events',
      db.prepare(`DELETE FROM domain_events WHERE entity_kind='person' AND entity_id IN ${persons}`).run().changes,
    );
    add('persons', db.prepare(`DELETE FROM persons WHERE id IN ${persons}`).run().changes);

    for (const e of all.filter(x => x.parent === 'users' && !userOwned.has(x.child + '.' + x.col)))
      db.exec(
        `DELETE FROM limpieza_users WHERE id IN (SELECT ${q(e.col)} FROM ${q(e.child)} WHERE ${q(e.col)} IS NOT NULL)`,
      );
    const users = '(SELECT id FROM limpieza_users)';
    add(
      'jornada_arrivals',
      db
        .prepare(
          `DELETE FROM jornada_arrivals WHERE user_id IN ${users} OR actor_id IN (SELECT id FROM simulator_actors WHERE user_id IN ${users})`,
        )
        .run().changes,
    );
    for (const owned of USER_OWNED) {
      const [table, column] = owned.split('.');
      if (table === 'jornada_arrivals') continue;
      add(table, db.prepare(`DELETE FROM ${q(table)} WHERE ${q(column)} IN ${users}`).run().changes);
    }
    add(
      'identity_events',
      db.prepare(`DELETE FROM identity_events WHERE user_id IN ${users} OR other_user_id IN ${users}`).run().changes,
    );
    const profiles = db.prepare(`DELETE FROM users WHERE id IN ${users} AND role='customer'`).run().changes;
    add('users', profiles);

    // ---- 8. Devolver los lugares de las inscripciones borradas -------------------------------------------------------
    const restored = [];
    for (const s of seats) {
      const edition = db.prepare('SELECT * FROM editions WHERE id=? AND brand_id=?').get(s.edition_id, brandId);
      if (!edition || edition.available_seats === null) continue;
      const after =
        edition.capacity === null
          ? edition.available_seats + s.n
          : Math.max(edition.available_seats, Math.min(edition.capacity, edition.available_seats + s.n));
      if (after === edition.available_seats) continue;
      db.prepare('UPDATE editions SET available_seats=?,updated_at=? WHERE id=?').run(after, now(), edition.id);
      restored.push({ editionId: edition.id, name: edition.name, from: edition.available_seats, to: after });
      if (events?.seatChange)
        events.seatChange({ ...edition, available_seats: after }, edition.available_seats, after, {
          reason: 'limpieza',
          actorId,
          source: 'limpieza',
          dedupeKey: 'limpieza:' + (runId ?? now()) + ':' + edition.id,
        });
    }

    // ---- 9. Nada roto ------------------------------------------------------------------------------------------------
    const broken = [];
    for (const [table, n] of violations()) if (n > (before.get(table) ?? 0)) broken.push(table);
    if (broken.length)
      throw stop('La limpieza dejaría registros sueltos, así que se canceló. No se borró nada.', 'purge_incomplete', {
        tables: broken.sort(),
      });

    const tables = Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
    const pick = name => tables[name] ?? 0;
    const main = [
      'contacts',
      'conversations',
      'messages',
      'attachments',
      'orders',
      'enrollments',
      'opportunities',
      'users',
    ];
    const summary = {
      contacts: pick('contacts'),
      conversations: pick('conversations'),
      messages: pick('messages'),
      files: pick('attachments'),
      orders: pick('orders'),
      enrollments: pick('enrollments'),
      opportunities: pick('opportunities'),
      profiles,
      other: Object.entries(tables)
        .filter(([name]) => !main.includes(name))
        .reduce((sum, [, n]) => sum + n, 0),
      total: Object.values(tables).reduce((sum, n) => sum + n, 0),
    };
    const token = createHash('sha256')
      .update(JSON.stringify([brandId, keep.sort(), touched.map(r => [r.tbl, r.n, r.sum]), tables]))
      .digest('hex');
    return { brandId, kept: keep.length, removed, summary, tables, seats: restored, files, token };
  }

  function run(brandId, keepIds, { commit, ...options }) {
    let report;
    try {
      prepareTemp();
      db.exec('BEGIN IMMEDIATE');
      report = work(brandId, keepIds, options);
      if (commit) {
        commit(report); // el llamador compara el sello de la vista previa; si lanza, no se borra nada
        db.exec('COMMIT');
      } else db.exec('ROLLBACK');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // La transacción ya no estaba abierta.
      }
      throw error;
    } finally {
      dropTemp();
    }
    return report;
  }

  return {
    graph: () => purgeGraph(db),
    // Lo que pasaría: se ejecuta de verdad y se deshace. No cambia nada.
    preview: (brandId, keepIds) => {
      const { files, ...report } = run(brandId, keepIds, {});
      return { ...report, files: files.length };
    },
    // Borra. `check(report)` puede lanzar para cancelar (sello distinto al de la vista previa).
    apply: (brandId, keepIds, { check = () => {}, events = null, actorId = null, runId = null } = {}) =>
      run(brandId, keepIds, { commit: check, events, actorId, runId }),
  };
}

import { replyIsStale } from '../../lib/reply-rhythm.mjs';
// Dentro de la transacción del despachador. Los originales nunca se reescriben.
export function createRhythmRepo(db) {
  const current = (brandId, id) => db.prepare('SELECT * FROM conversations WHERE id=? AND brand_id=?').get(id, brandId);
  const newer = (id, seq) => replyIsStale(db, id, seq);
  function prepare(c, m, { settleMs }) {
    if (!m || m.sender_kind !== 'customer' || !m.seq) return null;
    if (newer(c.id, m.seq)) return { done: true };
    // También se usa para invalidar la respuesta si llega otro mensaje durante la IA.
    m.replyVersion = m.seq;
    if (!settleMs || !c.wa_number || m.attachment_id || m.interactive || m.reply_to_id) return null;
    const rows = db
      .prepare('SELECT * FROM messages WHERE conversation_id=? AND seq<=? ORDER BY seq DESC LIMIT 8')
      .all(c.id, m.seq);
    const parts = [];
    let chars = 0;
    let previousAt = m.created_at;
    for (const row of rows) {
      if (
        row.sender_kind !== 'customer' ||
        row.attachment_id ||
        row.interactive ||
        row.reply_to_id ||
        previousAt - row.created_at > settleMs ||
        m.created_at - row.created_at > 10000
      )
        break;
      const size = row.text.length + (parts.length ? 1 : 0);
      if (chars + size > 4000) break;
      parts.unshift(row.text);
      chars += size;
      previousAt = row.created_at;
    }
    if (parts.length > 1) {
      m.contextBeforeSeq = rows[parts.length - 1].seq;
      m.text = parts.join('\n');
    }
    return null;
  }
  return { current, newer, prepare };
}

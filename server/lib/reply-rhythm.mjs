export function settleMilliseconds(env) {
  const n = Number(env.REPLY_SETTLE_MS || 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(3000, n)) : 0;
}

export function replyIsStale(db, conversationId, seq) {
  return Boolean(
    seq &&
    db
      .prepare(
        "SELECT 1 FROM messages WHERE conversation_id=? AND seq>? AND sender_kind IN ('customer','agent') LIMIT 1",
      )
      .get(conversationId, seq),
  );
}

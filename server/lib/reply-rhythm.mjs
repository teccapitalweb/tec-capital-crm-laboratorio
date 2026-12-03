export function settleMilliseconds(env) {
  const n = Number(env.REPLY_SETTLE_MS || 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(3000, n)) : 0;
}

// Lista obligatoria de identificadores de Meta, nunca números visibles ni comodines.
// Una configuración ausente o mal formada no habilita ningún número.
export function rhythmNumberAllowed(env, phoneNumberId) {
  const ids = String(env.REPLY_PILOT_NUMBER_IDS || '')
    .split(',')
    .map(x => x.trim());
  if (!ids.length || ids.some(id => !/^\d{5,25}$/.test(id))) return false;
  return ids.includes(String(phoneNumberId || ''));
}

export const settleForNumber = (env, phoneNumberId) =>
  rhythmNumberAllowed(env, phoneNumberId) ? settleMilliseconds(env) : 0;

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

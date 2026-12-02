// La cotización debe venir del equipo. Una pregunta del alumno o un enlace automático no comprometen una tarifa.
const discount = /\b(?:descuento|(?:precio|tarifa) (?:de |para )?estudiantes?|precio especial|tarifa escolar)\b/;
const confirmation =
  /\b(?:confirmo|confirmad[oa]|aprobad[oa]|autorizad[oa]|aplicado|te (?:aplica|aplico|aplicamos|respeto|respetamos|dejo|corresponde)|tienes (?:el |un )?descuento|si (?:hay|aplica|tienes|procede))\b/;
const finalPrice =
  /\b(?:te queda|te lo dejo|te sale|pagas|total(?: final| a pagar)?|precio final|(?:precio|tarifa) (?:de |para )?estudiantes?)\b/g;
const uncertain =
  /\b(?:no (?:hay|aplica|tenemos|incluye|puedo|se|tienes|esta|te)|sin descuento|pendiente|por confirmar|voy a (?:revisar|confirmar)|(?:luego|manana|despues) te confirmo|si (?:envias|mandas|presentas)|en caso de|podriamos)\b/;
const number = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const monetary = new RegExp('\\$\\s*(' + number + ')|(' + number + ')\\s*(?:pesos|mxn)\\b', 'g');
const afterPrice = new RegExp(
  '^\\s*(?:(?:en|es de|es|de|seria|sera)\\s+)*[:=]?\\s*\\$?\\s*(' + number + ')(?![\\d.,]\\d)(?=\\s|[.!;,]|$)',
);

function cents(value) {
  const decimal = /,\d{1,2}$/.test(value) ? value.replace(',', '.') : value.replaceAll(',', '');
  return Math.round(Number(decimal) * 100);
}

function readQuote(message, hasContext) {
  const text = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\*/g, '')
    .replace(/¿[^?]*(?:\?|$)/g, ' ')
    .trim();
  if (!text || text.endsWith('?') || uncertain.test(text)) return null;
  const hasDiscount = discount.test(text);
  const finals = [...text.matchAll(finalPrice)];
  if (!hasDiscount && !finals.length && /\b(?:anticipo|abono|reembolso|deposito|comision)\b/.test(text)) return null;
  const amounts = Array.from(text.matchAll(monetary));
  const confirmedAmount =
    amounts.length &&
    /\b(?:(?:te|le|les) confirm(?:o|amos)|confirmado)\s*[:,]?\s*(?:que\s+)?(?:(?:el|tu) (?:precio|costo|total)(?: final)?\s*)?(?:(?:es de|es|son|serian|en)\s+)?(?=\$|\d)/.test(
      text,
    );
  const bare = /^(?:son |serian |en )?(\d+(?:[.,]\d{1,2})?)[.!]?$/.exec(text);
  const justAmount = /^(?:(?:son|serian|te confirmo)\s+)?\$?\s*[\d.,]+\s*(?:mxn|pesos)?[.!]?$/.test(text);
  const contextQuote =
    hasContext &&
    (justAmount || (amounts.length && /\b(?:confirmo|con tu credencial|precio es|te cuesta)\b/.test(text)));
  if (!hasDiscount && !finals.length && !contextQuote && !confirmedAmount) return null;
  // Con precio de lista y total en la misma frase, sólo el importe que el asesor identifica como final.
  const totals = new Set();
  for (const label of finals) {
    const after = text.slice(label.index + label[0].length);
    const tail = afterPrice.exec(after);
    if (
      tail &&
      (amounts.length || hasDiscount || hasContext || /te (?:lo dejo|sale|queda) en/.test(text)) &&
      !/^\s*(?:%|(?:pesos |mxn )?de descuento|dias?|horas?|clases?|sesiones|lugares|cupos|semanas)/.test(
        after.slice(tail[0].length),
      )
    )
      totals.add(cents(tail[1]));
  }
  if (totals.size > 1 || (amounts.length > 1 && /\b(?:o|segun|dependiendo)\b/.test(text))) return { needsTotal: true };
  if (totals.size === 1) return { total: [...totals][0] };
  if (
    amounts.length === 1 &&
    !/%|\b(?:ahorr\w*|descuento (?:es |sera )?de|de descuento|rebaja de|menos|precio normal|precio (?:de )?lista)\b/.test(
      text,
    )
  )
    return { total: cents(amounts[0][1] || amounts[0][2]) };
  if (bare && hasContext) return { total: cents(bare[1]) };
  if (hasDiscount && (confirmation.test(text) || finals.length || amounts.length || text.includes('%')))
    return { needsTotal: amounts.length > 0 || /\d/.test(text) };
  return null;
}

export function advisorQuote(message, hasContext = false) {
  const quote = readQuote(message, hasContext);
  if (quote && /\b(?:por|cada) (?:sesi[oó]n|clase)\b/i.test(message)) quote.plan = 'per_session';
  return quote;
}

export function* conversationQuotes(db, c) {
  const turns = db
    .prepare(
      `WITH scope AS (SELECT COALESCE((SELECT after_seq FROM conversation_quote_scope WHERE conversation_id=?),0) AS start)
       SELECT m.seq,m.sender_kind,m.text,NULL AS sources FROM messages m
       WHERE m.conversation_id=? AND m.seq>(SELECT start FROM scope) AND m.sender_kind='agent'
         AND m.client_ref NOT LIKE 'order:%' AND m.commercial_snapshot IS NULL
       UNION ALL
       SELECT m.seq,m.sender_kind,NULL,r.sources FROM reply_log r JOIN messages m ON m.id=r.reply_message_id
       WHERE r.conversation_id=? AND m.conversation_id=r.conversation_id AND m.seq>(SELECT start FROM scope)
         AND m.sender_kind='automation' AND r.action='escalated' AND r.sources LIKE '%student_document%'
       ORDER BY seq`,
    )
    .iterate(c.id, c.id, c.id);
  let agreement = null;
  let student = false;
  for (const turn of turns) {
    if (turn.sender_kind === 'automation') {
      student = JSON.parse(turn.sources).some(s => s.studentDocumentCourse === c.course_id);
      if (!agreement) yield { seq: turn.seq, quote: student ? { needsTotal: true } : null };
    } else {
      const next = advisorQuote(turn.text, student || Boolean(agreement));
      if (next && (next.total !== undefined || next.needsTotal || !agreement)) {
        agreement = next;
        yield { seq: turn.seq, quote: next };
      }
    }
  }
}

export function conversationQuote(db, c) {
  let agreement = null;
  for (const turn of conversationQuotes(db, c)) agreement = turn.quote;
  return agreement;
}

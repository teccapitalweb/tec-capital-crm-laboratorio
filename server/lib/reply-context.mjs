import { normalize, stem, tokens } from '../ai-provider.mjs';
import { relatedTerms } from '../retrieval.mjs';
import { redactPersonal } from './redact.mjs';

const clean = text => normalize(text).replace(/\s+/g, ' ').trim();
const filler =
  /^(?:(?:ok|vale|perfecto|listo|entendido|muchas|mil|gracias|sale|bien|ah|genial|excelente|de acuerdo|por la info|por el dato)(?: |$))+$/;
const weak = new Set(
  'curso cursos clases clase quiero interesa puedo saber informacion dime favor gracias hola otra vez eso esa ese tambien entonces sobre mismo antes ahora'.split(
    ' ',
  ),
);
const terms = text =>
  new Set(
    tokens(text)
      .filter(w => w.length >= 4 && !weak.has(w))
      .map(stem),
  );
const excerpt = (text, max, focus = null) => {
  const s = redactPersonal(text, Number.MAX_SAFE_INTEGER).replace(/[<>]/g, ' ');
  if (s.length <= max) return s;
  // Conservar el pasaje que motivó recuperar la pregunta antigua.
  const hit = focus && Array.from(s.matchAll(/[\p{L}\d]+/gu)).find(m => focus.has(stem(clean(m[0]))));
  const start = hit ? Math.max(0, Math.min(hit.index - Math.floor(max / 3), s.length - max + 2)) : 0;
  const end = start + max - 2;
  return (start ? '…' : '') + s.slice(start, end) + (end < s.length ? '…' : '');
};

// La pregunta se pasa aparte. No leer turnos posteriores aunque el trabajo se haya quedado en cola.
export function priorTurns(db, c, trigger, { changed = false } = {}) {
  if (changed || !trigger.seq || c.id === 'simulacion') return [];
  return db
    .prepare(
      "SELECT sender_kind AS role,text FROM messages WHERE conversation_id=? AND seq<? AND sender_kind IN ('customer','agent','automation') AND seq>COALESCE((SELECT after_seq FROM conversation_quote_scope WHERE conversation_id=?),0) AND created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0) ORDER BY seq DESC LIMIT 60",
    )
    .all(c.id, trigger.contextBeforeSeq ?? trigger.seq, c.id, c.cycle_id ?? null);
}

// Entrada en orden inverso. Los fragmentos antiguos orientan la conversación, nunca acreditan precios ni políticas.
export function replyContext(rows, question) {
  const seen = new Set([clean(question)]);
  const useful = [];
  for (const row of rows) {
    const text = String(row.text || '').trim(),
      key = clean(text);
    if (!key || seen.has(key) || filler.test(key) || !['customer', 'agent', 'automation'].includes(row.role)) continue;
    seen.add(key);
    useful.push({ ...row, text });
  }
  const history = useful
    .slice(0, 4)
    .reverse()
    .map(m => ({ role: m.role === 'customer' ? 'customer' : 'agent', text: excerpt(m.text, 360) }));
  const q = relatedTerms(terms(question));
  const older = useful
    .slice(4)
    .filter(m => m.role === 'customer')
    .map((m, index) => {
      const overlap = [...terms(m.text)].filter(w => q.has(w)).length;
      return { text: m.text, overlap, index };
    })
    .filter(x => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, 2)
    .sort((a, b) => b.index - a.index);
  const summary = older.map(m => excerpt(m.text, 220, q)).join('\n') || null;
  const follows = /^(?:y |eso |esa |ese |entonces |tambien |en ese caso |lo de |cuanto tiempo |como hago )/.test(
    clean(question) + ' ',
  );
  // Una pregunta independiente no arrastra términos de otra consulta.
  const recent = follows ? useful.slice(0, 4).find(m => m.role === 'customer')?.text : '';
  return { history, summary, extraQuery: [recent && excerpt(recent, 200), summary].filter(Boolean).join(' ') };
}

import { normalize } from '../ai-provider.mjs';

const school =
  /\b(?:credencial|constancia de estudios|comprobante de estudios|documento (?:oficial )?de (?:tu |mi |la )?escuela)\b/;
const request = /\b(?:necesitamos|necesito|mandame|mandanos|mandamelo|envia\w*|presenta\w*|comparte\w*|adjunta\w*)\b/;
const paid =
  /\b(?:ya (?:pague|deposite|transferi)|(?:comprobante|recibo|voucher) (?:de |del )?(?:pago|transferencia|deposito)|spei)\b/;
const reported =
  /^(?:hola )?(?:ya (?:te |se |les? )?(?:(?:la|lo) )?(?:mande|envie|adjunte|subi)|(?:te |se |les? )?(?:la|lo) (?:mande|envie))(?: (?:mi|la|el|credencial|comprobante de estudios|por aqui|ayer|arriba|de estudiante|escolar))*$/;
const plain = text => normalize(text).replace(/\s+/g, ' ').trim();
export const reportsStudentDocument = text => reported.test(plain(text));
export function requestsStudentDocument(answer) {
  const t = normalize(answer);
  return (
    school.test(t) && request.test(t) && !/\b(?:no hay|no ofrecemos|no (?:necesit|manej)\w*|sin credencial)\b/.test(t)
  );
}

// Sólo archivos que ya están guardados en este chat. Una promesa escrita o un audio no acredita la recepción.
export function studentDocument(db, c, messageId, reportedOnly = false) {
  if (c.course_pending) return false;
  const file = db
    .prepare(
      `SELECT m.seq,m.text,m.attachment_id,a.mime,a.filename FROM messages m LEFT JOIN attachments a ON a.id=m.attachment_id
    WHERE m.id=? AND m.conversation_id=? AND m.sender_kind='customer'`,
    )
    .get(messageId, c.id);
  if (!file) return false;
  const caption = plain(file.text);
  if (reportedOnly) {
    if (file.attachment_id || !reportsStudentDocument(caption)) return false;
  } else if (!(file.mime === 'application/pdf' || file.mime?.startsWith('image/'))) return false;
  const label = plain(file.filename);
  if (paid.test(caption) || /\b(?:transferencia|deposito|spei|pago|recibo)\b/.test(label)) return false;
  // Cuando no hay pie de foto, el turno del asistente distingue un documento escolar de un recibo.
  // También admite «aquí está», pero no desvía una pregunta o un adjunto explícitamente distinto.
  if (
    !reportedOnly &&
    caption &&
    !school.test(caption) &&
    !/^(?:hola )?(?:aqui|aki|aca|ahi|list[oa]|te (?:la|lo) (?:envio|mando)|adjunt[oa]|es est[ae])(?: (?:esta|va|tienes|la|lo|te|le|se|tengo|envio|mando|gracias|profe))*$/.test(
      caption,
    )
  )
    return false;
  const explicitlySchool = school.test(caption + ' ' + label);
  const history = db
    .prepare(
      `SELECT m.seq,m.sender_kind,m.text,r.intent,r.action,r.sources,r.skill_decision FROM messages m
    LEFT JOIN reply_log r ON r.reply_message_id=m.id AND r.conversation_id=m.conversation_id
    WHERE m.conversation_id=? AND m.seq<? AND m.sender_kind IN ('agent','automation')
      AND (r.intent IS NULL OR r.intent NOT IN ('thanks','affirm'))
      AND COALESCE(m.client_ref,'') NOT LIKE 'away:%'
      AND COALESCE(m.client_ref,'') NOT LIKE 'wait-ack:%'
    ORDER BY m.seq DESC LIMIT ?`,
    )
    .all(c.id, file.seq, explicitlySchool ? 12 : 1);
  const previous = history[0];
  if (!previous) return false;
  if (!explicitlySchool) {
    const intervening = db
      .prepare(
        "SELECT text FROM messages WHERE conversation_id=? AND sender_kind='customer' AND seq>? AND seq<? ORDER BY seq DESC LIMIT 8",
      )
      .all(c.id, previous.seq, file.seq);
    if (intervening.some(m => paid.test(plain(m.text)))) return false;
  }
  for (const turn of history) {
    if (turn.sender_kind !== 'automation') return false;
    const sources = JSON.parse(turn.sources || '[]');
    if (sources.some(s => s.studentDocumentCourse)) return sources.some(s => s.studentDocumentCourse === c.course_id);
    if (
      sources.some(s => s.courseId && s.courseId !== c.course_id) ||
      !['schedule', 'duration', 'recording', 'requirements', 'modality', 'syllabus'].includes(turn.intent)
    )
      break;
  }
  // Compatibilidad con peticiones de credencial que el motor envió antes de guardar la referencia al curso.
  const decision = JSON.parse(previous.skill_decision || 'null');
  return (
    previous.action === 'replied' &&
    decision?.skill === 'tarifa_por_perfil' &&
    decision.reason === 'politica_aprobada' &&
    JSON.parse(previous.sources || '[]').some(
      s => s.type === 'knowledge' && /estudiant/.test(normalize(s.question || '')),
    ) &&
    requestsStudentDocument(previous.text)
  );
}

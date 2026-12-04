import { normalize } from '../ai-provider.mjs';

const clean = value => normalize(value).replace(/\s+/g, ' ').trim();
const recording = /\b(?:grabaci[oó]n(?:es)?|grabad[ao]s?|se graba)\b/;
const term =
  /\b(?:por cuanto tiempo|durante cuanto tiempo|hasta cuando|cuantos dias|cuantas semanas|cuantos meses|cuanto tiempo (?:la |lo |las |los )?(?:puedo|podre|tengo|estara|estaran|queda|quedan))\b/;
const watching = /\b(?:ver(?:l[ao]s?)?|consultar(?:l[ao]s?)?|disponibles?|acceso)\b/;
const missingLink =
  /^(?:hola |oye |disculpa |perdon )?(?:(?:aun |todavia )?no|nunca) me (?:llego|llega|ha llegado|mandaron|enviaron) (?:el |la |mi |ningun |ninguna )?(?:link|enlace|liga)(?: (?:de |del |para |de la |para la )?(pago|pagar|clase|meet|zoom|grabacion))?(?: (?:todavia|aun|por favor))?$/;
const clarifyLink = '¿Te refieres al enlace para pagar o al de la clase?';
const clarifyRecording = '¿Te refieres a cuánto tiempo podrás ver la grabación del curso?';
export const followupQuestions = { ask_link: clarifyLink, ask_recording: clarifyRecording };

function linkTopic(text) {
  const topics = [
    ['payment', /\b(?:pag[oa]|pagar|pagarlo|cobro)\b/],
    ['access', /\b(?:clases?|sesion|meet|zoom|aula)\b/],
    ['recording_link', recording],
  ].filter(([, pattern]) => pattern.test(text));
  return topics.length === 1 ? topics[0][0] : topics.length ? 'ask_link' : null;
}

// El último intercambio del curso conserva tanto la pregunta como la respuesta. Una mención comercial
// de relleno en la respuesta («pide tu enlace de pago») no reemplaza el tema que planteó el alumno.
export function conversationFollowup(db, c, trigger, said) {
  said = said.replace(/\byego\b/g, 'llego').replace(/\benlase\b/g, 'enlace');
  // Cuando vuelve a un tema por nombre, ese referente explícito gana al último intercambio.
  const back = /^(?:volviendo a|retomando|sobre) (?:lo de |el tema de )?(?:la |el )?(grabacion|clase|pago) (.+)$/.exec(
    said,
  );
  if (back) {
    const absent = missingLink.exec(back[2]);
    if (absent) {
      const topic = linkTopic(back[1]);
      return absent[1] && linkTopic(absent[1]) !== topic ? 'ask_link' : topic;
    }
  }
  const asksTerm = term.test(said) && watching.test(said);
  const missing = missingLink.exec(said);
  if (missing?.[1]) return linkTopic(missing[1]);
  const choice =
    /^(?:(?:es |era |quiero )?(?:el |la )?(?:de |del |para |de la )?)?(?:pago|pagar|la clase|clase|meet|zoom|grabacion)(?: por favor)?$/.test(
      said,
    );
  const yes = /^(?:si|si esa|si la grabacion|la grabacion|exacto|asi es)$/.test(said);
  const unsure = /^(?:no se(?: cual)?|no entendi|cual|como)$/.test(said);
  const repeatPrice =
    /^(?:(?:perdon|disculpa|oye) )?(?:y )?(?:cuanto (?:me dijiste|dijiste que costaba|era)(?: otra vez)?|el precio|me repites el precio|cuanto costaba)$/.test(
      said,
    );
  if (!repeatPrice && !asksTerm && !missing && !choice && !yes && !unsure) return null;
  const recent =
    trigger.seq &&
    db
      .prepare(
        `SELECT m.text,m.sender_kind,r.intent,r.sources,q.text AS question FROM messages m
        LEFT JOIN reply_log r ON r.reply_message_id=m.id AND r.conversation_id=m.conversation_id
        LEFT JOIN messages q ON q.id=r.trigger_message_id AND q.conversation_id=m.conversation_id
        WHERE m.conversation_id=? AND m.seq<?
          AND m.seq>COALESCE((SELECT after_seq FROM conversation_quote_scope WHERE conversation_id=?),0)
          AND m.created_at>=COALESCE((SELECT opened_at FROM conversation_cycles WHERE id=?),0)
        ORDER BY m.seq DESC LIMIT 30`,
      )
      .all(c.id, trigger.contextBeforeSeq ?? trigger.seq, c.id, c.cycle_id ?? null);
  // Un agradecimiento breve no cambia el referente. Cualquier pregunta sustantiva sí corta la búsqueda.
  const previous =
    recent &&
    recent.find(
      m =>
        m.intent !== 'thanks' &&
        !(
          m.sender_kind === 'customer' &&
          /^(?:(?:ok|vale|perfecto|muchas|mil|gracias|por el dato|por la info)(?: |$))+$/.test(clean(m.text))
        ),
    );
  const pending = JSON.parse(previous?.sources || '[]').find(s => s.type === 'followup_question')?.kind;
  if (repeatPrice) {
    const sources = JSON.parse(previous?.sources || '[]');
    return previous?.intent === 'price' &&
      sources.some(s => s.type === 'catalogue' && s.courseId === c.course_id) &&
      !sources.some(s => s.studentRateCourse || s.studentDocumentCourse)
      ? 'repeat_price'
      : null;
  }
  if (pending && unsure) return pending;
  if (pending === 'ask_link' && choice) return linkTopic(said);
  if (pending === 'ask_recording' && yes) return 'recording_term';
  const question = clean(previous?.question || '');
  const reply = clean(previous?.text || '');
  if (asksTerm) {
    if (recording.test(said)) return 'recording_term';
    if (!/\b(?:l[ao]s? (?:puedo|podre)|ver(?:la|lo|las|los))\b/.test(said)) return null;
    return previous?.intent === 'recording' || recording.test(question) || recording.test(reply)
      ? 'recording_term'
      : 'ask_recording';
  }
  if (!missing) return null;
  if (pending === 'ask_link') return 'ask_link';
  const link = /\b(?:link|enlace|liga)\b/;
  const topic = link.test(question) ? linkTopic(question) : null;
  if (topic) return topic;
  if (
    previous?.intent === 'payment' &&
    /\b(?:como (?:pago|puedo pagar)|formas? de pago|medios? de pago|metodos? de pago|quiero pagar|quisiera pagar|necesito pagar)\b/.test(
      question,
    )
  )
    return 'payment';
  if (previous?.intent === 'modality' && /\b(?:clases?|sesion|meet|zoom|conecto)\b/.test(question)) return 'access';
  if (previous?.intent === 'access' || previous?.intent === 'enroll')
    return previous.intent === 'access' ? 'access' : 'payment';
  if (previous?.intent === 'recording') return 'recording_link';
  return link.test(reply) && !['price', 'greeting', 'menu'].includes(previous?.intent)
    ? linkTopic(reply) || 'ask_link'
    : 'ask_link';
}

// Un plazo de publicación («se comparte al terminar») no acredita cuánto tiempo puede verla el alumno.
export function recordingTermEntry(entries, courseId) {
  const matches = entries.filter(e =>
    [e.question, ...(e.variants || [])].some(q => {
      const text = clean(q);
      return recording.test(text) && term.test(text) && watching.test(text);
    }),
  );
  const specific = matches.filter(e => e.course_id === courseId);
  const policies = specific.length ? specific : matches;
  const answer = clean(policies[0]?.answer || '');
  if (new Set(policies.map(e => clean(e.answer))).size !== 1 || /por completar/.test(answer)) return null;
  const duration =
    /\b(?:permanente(?:mente)?|indefinid[oa](?:mente)?|sin (?:limite de tiempo|vencimiento)|(?:durante|por) (?:\d+|un[a]?|dos|tres|cuatro|cinco|seis) (?:horas?|dias?|semanas?|mes(?:es)?|anos?)|hasta (?:el |que |finalizar|terminar|fin de))\b/;
  return duration.test(answer) ? policies[0] : null;
}

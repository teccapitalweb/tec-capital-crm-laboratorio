import { normalize } from '../ai-provider.mjs';
import { skillTrace } from './reply-skills.mjs';

const student = /\b(?:estudiant(?:e|es|il|iles)|estudientes?|credencial (?:de (?:la )?escuela|escolar))\b/;
const alumni = /\b(?:ex\s*alumn[oa]s?|egresad[oa]s?|ya (?:tome|curse) (?:un |otro |el )?curso con ustedes)\b/;
const price =
  /\b(?:descuentos?|descueto|desceunto|deskuento|precios?|costos?|tarifas?|cuanto (?:me )?(?:cuesta|sale|pago|vale)|en cuanto (?:me )?queda|(?:sale|queda) mas barato|promo(?:cion(?:es)?)?)\b/;
const followup =
  /^(?:y )?(?:(?:para|si soy|si somos|como) )?(?:los |las |un |una )?(?:estudiantes?|ex\s*alumn[oa]s?|egresad[oa]s?)$/;

function audience(text) {
  const isStudent = student.test(text);
  const isAlumni = alumni.test(text);
  if (isStudent && isAlumni) return 'ambos';
  return isStudent ? 'estudiante' : isAlumni ? 'exalumno' : null;
}

export function discountAudience(text, previousPrice) {
  const clean = normalize(text)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bestudih?ambre\b/g, 'estudiante')
    .replace(/\bcredensial\b/g, 'credencial')
    .replace(/\bkeda\b/g, 'queda');
  const group = audience(clean);
  if (!group || /\b(?:no soy|no somos|sin ser|ya no soy) (?:un[ao]? )?(?:estudiante|ex\s*alumn|egresad)/.test(clean))
    return null;
  if (price.test(clean)) return group;
  return followup.test(clean) && previousPrice() ? group : null;
}

// Las variantes también tienen que preguntar por esa tarifa. «¿Admiten estudiantes?» no acredita un descuento.
export function matchesDiscountPolicy(e, group) {
  return [e.question, ...e.variants].some(q => {
    const t = normalize(q);
    return audience(t) === group && price.test(t);
  });
}

export function decideDiscount(entries, group, courseId) {
  const decision = (reason, entry = null) => ({
    entry,
    trace: skillTrace('tarifa_por_perfil', entry ? 'responder' : 'derivar', reason),
  });
  if (group === 'ambos') return decision('varios_perfiles');
  const matches = entries.filter(e => (!e.course_id || e.course_id === courseId) && matchesDiscountPolicy(e, group));
  const scoped = matches.filter(e => e.course_id === courseId);
  const policies = scoped.length ? scoped : matches;
  if (!policies.length) return decision('falta_politica');
  if (new Set(policies.map(e => e.answer.trim())).size !== 1) return decision('politicas_distintas');
  const entry = policies[0];
  // Una cifra copiada en una respuesta puede quedar obsoleta. El importe y las promociones son del catálogo.
  if (
    /por completar|[$€£]|\b(?:pesos|mxn|usd|por ciento)\b|\d\s*%|\b(?:cuesta|pagas?|tarifa de|precio de|queda en|sale en|descuento de)\s+\d/i.test(
      entry.answer,
    )
  )
    return decision('contenido_sin_validar');
  return decision('politica_aprobada', entry);
}

export function approvedDiscount(entries, group, courseId) {
  return decideDiscount(entries, group, courseId).entry;
}

import { normalize } from '../ai-provider.mjs';
import { durationFacts } from './sales-replies.mjs';

// La versión identifica el comportamiento desplegado. Los cambios de conocimiento tienen su propia revisión.
export const REPLY_SKILLS = {
  revision_de_pago: {
    version: 1,
    entrada: 'La persona avisa que ya pagó.',
    fuente: 'Pedido del chat e inscripción asociada.',
    salida: 'Pedir el comprobante pendiente o comunicar el estado registrado.',
    parada: 'Una persona concilia el movimiento. La entrega automática requiere inscripción activa y accesos listos.',
  },
  tarifa_por_perfil: {
    version: 3,
    entrada: 'Consulta comercial sobre estudiantes o exalumnos.',
    fuente: 'Política aprobada del curso, seguida de la política general de la marca.',
    salida: 'Explicar elegibilidad. El importe se consulta en el catálogo.',
    parada:
      'Al recibir la credencial o cambiar de curso con una solicitud de descuento, pasar al asesor para confirmar el precio del curso elegido. Derivar también si faltan condiciones, hay conflicto, el texto está incompleto o se mezclan perfiles.',
  },
  duracion_por_clase: {
    version: 2,
    entrada: 'Duración de cada clase de una edición.',
    fuente:
      'Minutos de las sesiones de la edición. Si faltan, se consulta el conocimiento aprobado específico de duración por clase.',
    salida: 'Explicar la duración programada o el intervalo si las sesiones duran distinto.',
    parada: 'Derivar si faltan ambas fuentes o las respuestas de igual prioridad discrepan.',
  },
  respuesta_con_fuentes: {
    version: 1,
    entrada: 'Borrador redactado por el proveedor de IA.',
    fuente: 'Entradas aprobadas de la marca y curso, citadas por el proveedor y con revisión vigente.',
    salida: 'Aceptar el texto validado y registrar sus fuentes.',
    parada: 'Descartar el borrador si falla un filtro y conservar la respuesta de respaldo del motor.',
  },
};

export function skillTrace(skill, outcome, reason) {
  return { skill, version: REPLY_SKILLS[skill].version, outcome, reason };
}

// 60 → «1 hora», 120 → «2 horas», 90 → «1 hora y 30 minutos», 45 → «45 minutos»
export function hoursText(m) {
  const h = Math.floor(m / 60),
    r = m % 60;
  return (h ? h + (h === 1 ? ' hora' : ' horas') : '') + (h && r ? ' y ' : '') + (r ? r + ' minutos' : '');
}

const perClass =
  /\b(?:duran? (?:cada|una|la|las) (?:clases?|sesion(?:es)?)|duracion (?:de |por )(?:cada |una |las? )?(?:clases?|sesion(?:es)?)|cuant[oa]s (?:horas|minutos) (?:son |hay )?por (?:clase|sesion))\b/;

export function durationPerClass(text, sessions, knowledge = [], courseId = null) {
  if (!perClass.test(text)) return null;
  const minutes = (sessions || []).map(s => s.duration_min);
  if (!minutes.length || minutes.some(n => !Number.isInteger(n) || n <= 0)) {
    const matches = knowledge.filter(
      e =>
        e.topic === 'duration' &&
        (!e.course_id || e.course_id === courseId) &&
        [e.question, ...e.variants].some(q => perClass.test(normalize(q))),
    );
    const scoped = matches.filter(e => e.course_id === courseId);
    const policies = scoped.length ? scoped : matches;
    const facts = new Set(policies.map(durationFacts));
    const reply = durationFacts(policies[0]);
    if (reply && facts.size === 1)
      return {
        reply,
        entry: policies[0],
        handoff: false,
        trace: skillTrace('duracion_por_clase', 'responder', 'duracion_aprobada'),
      };
    // La IA siempre vende (docs/PLAN_IA_SIEMPRE_VENDE.md): no pasa a una persona; al equipo le llega la tarea por dentro.
    return {
      reply: 'Déjame confirmar cuánto dura cada clase de esta edición y te escribo por aquí.',
      handoff: false,
      task: { kind: 'confirm', what: 'cuánto dura cada clase' },
      trace: skillTrace('duracion_por_clase', 'derivar', facts.size > 1 ? 'politicas_distintas' : 'falta_horario'),
    };
  }
  const min = Math.min(...minutes),
    max = Math.max(...minutes);
  return {
    reply:
      min === max
        ? 'Cada clase programada de esta edición dura ' + hoursText(min) + '.'
        : 'Las clases programadas de esta edición duran entre ' +
          hoursText(min) +
          ' y ' +
          hoursText(max) +
          ', según la sesión.',
    handoff: false,
    trace: skillTrace('duracion_por_clase', 'responder', 'sesiones_de_la_edicion'),
  };
}

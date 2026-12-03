import { defaultEditionId } from '../catalogue-schema.mjs';
import { academicService } from './mcp-academic.mjs';
import { fail } from '../app/http.mjs';
import { KINDS, LIMITS } from '../appointments.mjs';
import { isOpen, nextOpening } from '../service-hours.mjs';

const days = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const stamp = { type: 'integer', minimum: 0, maximum: 253402300799999, description: 'Instante Unix en milisegundos' };
const number = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const str = maxLength => ({ type: 'string', maxLength });
const id = str(80);
const changed = { id, expectedRevision: number(1, Number.MAX_SAFE_INTEGER) };
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const choice = values => ({ type: 'string', enum: values });
const holiday = obj({ date: str(10), name: str(60) }, ['date']);
const week = obj(
  Object.fromEntries(days.map(d => [d, { ...str(11), description: 'HH:MM-HH:MM en hora local o cerrado' }])),
  days,
);
const appt = {
  title: str(120),
  startsAt: stamp,
  durationMin: number(5, 480),
  kind: choice(KINDS),
  place: str(200),
  notes: str(1000),
};
const macro = {
  title: str(120),
  actions: obj({
    templateId: id,
    stage: choice(['nuevo', 'interesado', 'inscripcion']),
    taskTitle: str(180),
    delayMinutes: number(1, 525600),
    note: str(2000),
  }),
};
const action = (office, label, properties, required, permission, scopes, refs = [], applyScope = null) => ({
  office,
  label,
  schema: obj(properties, required),
  permission,
  scopes,
  refs,
  applyScope,
});
const agenda = ['contacts', 'conversations'];
const drafts = ['config_drafts'];
const academic = ['contacts', 'orders', 'editions', 'academic_read'];
const mark = obj({ enrollmentId: id, status: choice(['present', 'absent', 'late', 'excused']), note: str(200) }, [
  'enrollmentId',
  'status',
]);
export const OFFICE_ACTIONS = {
  registrar_asistencia: action(
    'attendance',
    'Registrar sólo las asistencias indicadas en una sesión realizada. Conserva notas omitidas y registra el evento interno habitual. Puede cambiar la elegibilidad para certificados.',
    { sessionId: id, marks: { type: 'array', items: mark, maxItems: 100 } },
    ['sessionId', 'marks'],
    'sales.opportunities',
    academic,
    [['edition_sessions', 'sessionId']],
    'academic_write',
  ),
  confirmar_nombre_certificado: action(
    'holder',
    'Confirmar el nombre para una inscripción, sin emitir ni enviar el certificado.',
    { enrollmentId: id, name: str(120) },
    ['enrollmentId', 'name'],
    'sales.opportunities',
    academic,
    [['enrollments', 'enrollmentId']],
    'academic_write',
  ),
  crear_cita: action(
    'crear_cita',
    'Agendar para el administrador conectado, sin aviso al cliente. El equipo puede recibir su aviso interno.',
    { conversationId: id, ...appt },
    ['conversationId', 'title', 'startsAt'],
    'inbox.view',
    agenda,
    [['conversations', 'conversationId']],
  ),
  editar_cita: action(
    'editar_cita',
    'Editar o mover una cita sin programar mensajes',
    { ...changed, ...appt },
    Object.keys(changed),
    'inbox.view',
    agenda,
    [['appointments', 'id']],
  ),
  cerrar_cita: action(
    'cerrar_cita',
    'Cancelar, marcar asistencia o inasistencia sin escribir al cliente',
    { ...changed, state: choice(['cancelled', 'done', 'no_show']) },
    [...Object.keys(changed), 'state'],
    'inbox.view',
    agenda,
    [['appointments', 'id']],
  ),
  crear_macro: action(
    'macro',
    'Guardar una macro apagada sin ejecutar sus acciones',
    macro,
    ['title', 'actions'],
    'automation.manage',
    drafts,
  ),
  editar_macro: action(
    'macro',
    'Reemplazar las acciones de una macro apagada. Conserva historial y permanece apagada.',
    { ...changed, ...macro },
    [...Object.keys(changed), 'title', 'actions'],
    'automation.manage',
    drafts,
    [['macros', 'id']],
  ),
  actualizar_horario: action(
    'hours',
    'Al ejecutar cambia el horario vigente de atención. La semana y los festivos enviados reemplazan sus listas completas. Conserva reparto y objetivos.',
    {
      expectedRevision: number(0, Number.MAX_SAFE_INTEGER),
      timezone: str(80),
      semana: week,
      festivos: { type: 'array', items: holiday, maxItems: 150 },
      probarEn: stamp,
    },
    ['expectedRevision'],
    'settings.hours',
    drafts,
    [],
    'operations_write',
  ),
  registrar_pauta: action(
    'ads',
    'Registrar o corregir acumulados del día en el CRM, sin cambiar presupuesto ni campañas de Meta',
    { editionId: id, day: str(10), spendCents: number(0, 10000000000), messages: number(0, 10000000) },
    ['editionId', 'day', 'spendCents', 'messages'],
    'analytics.view',
    ['insights', 'editions'],
    [['editions', 'editionId']],
    'operations_write',
  ),
};
// Fixed projections only. Never return receipt files, personal HR applications or provider details.
const sources = {
  revisar_certificado: ['sales.opportunities', academic],
  certificados_edicion: ['sales.opportunities', academic],
  conciliacion_edicion: ['analytics.view', ['orders', 'finance_read']],
  conciliar_pedido: ['analytics.view', ['orders', 'finance_read']],
  permisos_equipo: ['team.roles', []],
  sesiones: [
    'sales.opportunities',
    ['editions'],
    'SELECT id,brand_id,edition_id,number,title,starts_at,duration_min,status,revision FROM edition_sessions',
  ],
  asistencias: [
    'sales.opportunities',
    academic,
    "SELECT s.id||':'||e.id id,s.brand_id,s.edition_id,s.id session_id,e.id enrollment_id,a.status,a.note,a.marked_at FROM attendance a JOIN edition_sessions s ON s.id=a.session_id JOIN enrollments e ON e.id=a.enrollment_id AND e.brand_id=s.brand_id AND e.edition_id=s.edition_id",
  ],
  disponibilidad: ['inbox.view', agenda],
  horarios: ['settings.hours', drafts],
  diagnostico_macro: ['automation.manage', ['config_drafts', 'conversations', 'editions']],
  simular_macro: ['automation.manage', ['config_drafts', 'conversations', 'contacts', 'editions']],
  equipo: ['team.view', []],
  agenda: [
    'inbox.view',
    agenda,
    'SELECT a.id,a.brand_id,a.conversation_id,a.owner_id,a.title,a.starts_at,a.duration_min,a.kind,a.place,a.notes,a.state,a.revision,m.state reminder_state FROM appointments a LEFT JOIN scheduled_messages m ON m.id=a.reminder_id AND m.brand_id=a.brand_id',
  ],
  macros: ['automation.manage', drafts, 'SELECT id,brand_id,title,actions,enabled,revision FROM macros'],
  historial_macro: [
    'automation.manage',
    drafts,
    "SELECT v.macro_id||'-'||printf('%012d',v.revision) id,m.brand_id,v.macro_id,v.revision,v.snapshot FROM macro_versions v JOIN macros m ON m.id=v.macro_id",
  ],
  pauta: [
    'analytics.view',
    ['insights', 'editions'],
    "SELECT c.edition_id||':'||c.day id,e.brand_id,c.edition_id,c.day,c.spend_cents,c.messages FROM ad_captures c JOIN editions e ON e.id=c.edition_id",
  ],
  decisiones_pauta: [
    'analytics.view',
    ['insights'],
    'SELECT id,brand_id,edition_id,type,status,budget_cents,new_date FROM ad_decisions',
  ],
  inscripciones: [
    'sales.opportunities',
    ['orders', 'contacts'],
    'SELECT id,brand_id,order_id,contact_id,course_id,edition_id,status,created_at FROM enrollments',
  ],
  comprobantes: [
    'sales.opportunities',
    ['orders'],
    'SELECT r.id,o.brand_id,r.order_id,r.status,r.created_at,r.reviewed_at FROM receipts r JOIN orders o ON o.id=r.order_id',
  ],
  programados: [
    'inbox.view',
    ['conversations'],
    'SELECT id,brand_id,conversation_id,state,send_at,sent_at,revision FROM scheduled_messages',
  ],
  certificados: [
    'sales.opportunities',
    ['contacts', 'orders'],
    'SELECT id,brand_id,enrollment_id,course_id,edition_id,status,issued_at,revoked_at FROM certificates',
  ],
  comisiones: [
    'analytics.view',
    ['finance_read'],
    'SELECT id,brand_id,role,amount_cents,currency,status FROM commission_entries',
  ],
  movimientos: [
    'analytics.view',
    ['orders', 'finance_read'],
    'SELECT id,brand_id,order_id,kind,amount_cents,currency,period_day FROM ledger_entries',
  ],
  solicitudes_canal: [
    'channels.whatsapp.connect',
    ['conversations'],
    'SELECT id,brand_id,status,created_at,contacted_at FROM channel_requests',
  ],
};
export const OFFICE_READS = Object.keys(sources);
export const officeScopes = entity => sources[entity][1];
export const OFFICE_FILTERS = {
  duracionMin: number(LIMITS.minDuration, LIMITS.maxDuration),
  desde: stamp,
  hasta: stamp,
  en: stamp,
  edicionId: id,
  registroId: str(180),
  conversacionId: id,
};
const pad = n => String(n).padStart(2, '0');
const clock = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
const parseDay = value => {
  if (value === 'cerrado') return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d-((?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(value))
    throw fail(400, 'Usa HH:MM-HH:MM o cerrado.');
  return value.split('-').map(x => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
};
function calendar(p, t) {
  const out = {
    revision: p.revision,
    timezone: p.timezone,
    semana: Object.fromEntries(days.map((d, i) => [d, p.hours[i]?.map(clock).join('-') ?? 'cerrado'])),
    festivos: p.holidays,
  };
  if (t !== undefined) {
    const open = isOpen(t, p);
    out.consulta = {
      instante: new Date(t).toISOString(),
      abierto: open,
      proximaAperturaSiCerrado: open ? null : nextOpening(t, p),
    };
  }
  return out;
}
// A slot must fit entirely in service hours. Work in absolute minutes so local holidays
// and daylight-saving transitions use the same calendar as the inbox.
const minute = 60000;
function withinHours(start, end, policy) {
  for (let t = start; t < end; t = (Math.floor(t / minute) + 1) * minute) if (!isOpen(t, policy)) return false;
  return true;
}
function availableSlots(db, user, policy, a) {
  const { desde, hasta, duracionMin } = a;
  if (desde === undefined || hasta === undefined || !duracionMin || hasta <= desde || hasta - desde > 7 * 86400000)
    throw fail(400, 'Indica desde, hasta (máximo siete días) y duracionMin.');
  const now = Date.now(),
    first = Math.ceil(Math.max(desde, now + LIMITS.minLeadMs) / (15 * minute)) * 15 * minute;
  const last = Math.min(hasta - duracionMin * minute, now + LIMITS.maxLeadMs);
  // A personal conflict also blocks time across brands. Never expose those appointments.
  const busy = db
    .prepare(
      "SELECT starts_at AS start,starts_at+duration_min*60000 AS end FROM appointments WHERE owner_id=? AND state='scheduled' AND starts_at<? AND starts_at+duration_min*60000>? ORDER BY starts_at",
    )
    .all(user.id, hasta, desde);
  const fmt = new Intl.DateTimeFormat('es-MX', { timeZone: policy.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const opciones = [];
  let index = 0,
    coveredUntil = first,
    closedAt = -Infinity;
  for (let start = first; start <= last; start += 15 * minute) {
    const end = start + duracionMin * minute;
    while (index < busy.length && busy[index].end <= start) index++;
    if (index < busy.length && busy[index].start < end) continue;
    for (let t = Math.max(start, coveredUntil); t < end; t += minute) if (!isOpen(t, policy)) closedAt = t;
    coveredUntil = end;
    if (closedAt >= start) continue;
    opciones.push({ startsAt: start, endsAt: end, horaLocal: fmt.format(start) });
    if (opciones.length === 25) break;
  }
  return { marca: policy.brand_id, zona: policy.timezone, asesorId: user.id, duracionMin, reservado: false, opciones };
}
export function officeService({
  db,
  operations,
  appointments,
  coordination,
  certificates,
  ads,
  invalid,
  access,
  need,
}) {
  const academicApi = academicService({ db, coordination, certificates, access });
  function run(key, user, kind, input, preview, clientRef) {
    const brand = key.brand_id;
    if (kind === 'holder') return academicApi.confirm(user, brand, input, preview);
    if (kind === 'attendance') {
      for (const item of input.marks) {
        const error = invalid(mark, item);
        if (error) throw fail(400, error);
      }
      return academicApi.attendance(user, brand, input, preview);
    }
    if (kind === 'hours') {
      const p = operations.settings(brand);
      if (!input.semana && !input.timezone && !input.festivos) throw fail(400, 'Indica horario, zona o festivos.');
      for (const h of input.festivos ?? []) {
        const error = invalid(holiday, h);
        if (error) throw fail(400, error);
      }
      const proposed = operations.saveSettings(
        user,
        brand,
        {
          expectedRevision: input.expectedRevision,
          timezone: input.timezone ?? p.timezone,
          hours: input.semana ? days.map(d => parseDay(input.semana[d])) : p.hours,
          holidays: input.festivos,
          routingEnabled: !!p.routing_enabled,
          slaEnabled: !!p.sla_enabled,
          memberIds: p.member_ids,
          firstMinutes: p.first_minutes,
          nextMinutes: p.next_minutes,
        },
        preview,
      );
      return {
        anterior: calendar(p, input.probarEn),
        propuesto: calendar(proposed, input.probarEn),
        aplicado: !preview,
      };
    }
    if (kind === 'macro') {
      const old = input.id ? db.prepare('SELECT * FROM macros WHERE brand_id=? AND id=?').get(brand, input.id) : null;
      if (input.id && (!old || old.enabled)) throw fail(409, 'Sólo se pueden editar macros apagadas de esta marca.');
      const a = input.actions;
      if (a.delayMinutes !== undefined && !a.taskTitle?.trim()) throw fail(400, 'El plazo requiere una tarea.');
      const template = a.templateId
        ? db.prepare('SELECT * FROM content_templates WHERE brand_id=? AND id=?').get(brand, a.templateId)
        : null;
      if (a.templateId && !template) throw fail(404, 'Plantilla no disponible en esta marca.');
      const saved = operations.saveMacro(user, input.id, { ...input, brandId: brand, enabled: false }, preview);
      return {
        ...saved,
        enabled: false,
        anterior: old ? { title: old.title, actions: JSON.parse(old.actions) } : null,
        plantilla: template ? { id: template.id, revision: template.revision, status: template.status } : null,
      };
    }
    if (kind === 'ads') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw fail(400, 'Usa AAAA-MM-DD.');
      const previous = db
        .prepare('SELECT spend_cents,messages,updated_at FROM ad_captures WHERE edition_id=? AND day=?')
        .get(input.editionId, input.day);
      const saved = ads.saveCaptures(
        user,
        {
          day: input.day,
          rows: [{ editionId: input.editionId, spend: input.spendCents / 100, messages: input.messages }],
        },
        preview,
      );
      return { anterior: previous ?? null, filas: saved, aplicado: !preview };
    }
    if (kind === 'editar_cita' && Object.keys(input).length === 2) throw fail(400, 'Indica qué cambiar en la cita.');
    const old = input.id
      ? db
          .prepare(
            'SELECT title,starts_at,duration_min,kind,place,notes,state,owner_id FROM appointments WHERE id=? AND brand_id=?',
          )
          .get(input.id, brand)
      : null;
    const result = appointments.manage(user, brand, kind, { ...input, clientRef }, preview);
    const p = operations.settings(brand);
    const start = result.startsAt ?? result.item?.startsAt ?? old?.starts_at;
    return {
      anterior: old ?? null,
      ...result,
      zona: p.timezone,
      inicio: new Date(start).toISOString(),
      horaLocal: new Intl.DateTimeFormat('es-MX', {
        timeZone: p.timezone,
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(start),
      enHorario: withinHours(
        start,
        start + (result.duration ?? result.item?.durationMin ?? old?.duration_min) * minute,
        p,
      ),
      programaMensaje: false,
    };
  }
  function query(key, user, a) {
    const brand = key.brand_id,
      limit = a.limite ?? 50;
    const requireRead = (permission, ...scopes) => {
      access.require(user, permission, brand);
      for (const scope of scopes) need(key, scope);
    };
    const page = rows => ({
      marca: brand,
      registros: rows.slice(0, limit),
      siguiente: rows.length > limit ? rows[limit - 1].id : null,
    });
    const [permission, scopes, sql] = sources[a.entidad];
    requireRead(permission, ...scopes);
    const single = [
      'revisar_certificado',
      'conciliar_pedido',
      'permisos_equipo',
      'horarios',
      'diagnostico_macro',
      'simular_macro',
      'disponibilidad',
    ].includes(a.entidad);
    if (single && (a.limite !== undefined || a.despuesDe !== undefined))
      throw fail(400, 'Esta consulta no admite paginación.');
    const allowed = {
      certificados_edicion: ['edicionId'],
      conciliacion_edicion: ['edicionId'],
      inscripciones: ['registroId', 'edicionId'],
      sesiones: ['registroId', 'edicionId'],
      asistencias: ['registroId', 'edicionId'],
      disponibilidad: ['desde', 'hasta', 'duracionMin'],
      horarios: ['en'],
      diagnostico_macro: ['registroId', 'conversacionId'],
      simular_macro: ['registroId', 'conversacionId'],
      agenda: ['registroId', 'conversacionId', 'desde', 'hasta'],
      equipo: [],
    }[a.entidad] ?? ['registroId'];
    for (const field of Object.keys(OFFICE_FILTERS)) {
      if (a[field] !== undefined && (!allowed.includes(field) || (typeof a[field] === 'string' && !a[field].trim())))
        throw fail(400, 'Filtro no válido para esta consulta: ' + field);
    }
    if (['certificados_edicion', 'conciliacion_edicion'].includes(a.entidad)) {
      if (!a.edicionId) throw fail(400, 'Indica edicionId.');
      if (!db.prepare('SELECT 1 FROM editions WHERE brand_id=? AND id=?').get(brand, a.edicionId))
        throw fail(404, 'Edición no disponible en esta marca.');
      const certificatesReport = a.entidad === 'certificados_edicion';
      const sql = certificatesReport
        ? 'SELECT id FROM enrollments WHERE brand_id=? AND edition_id=? AND id>? ORDER BY id LIMIT ?'
        : 'SELECT id FROM orders WHERE brand_id=? AND edition_id=? AND id>? ORDER BY id LIMIT ?';
      const result = page(db.prepare(sql).all(brand, a.edicionId, a.despuesDe ?? '', limit + 1));
      const review = certificatesReport ? academicApi.revisar_certificado : academicApi.conciliar_pedido;
      return { ...result, edicionId: a.edicionId, registros: result.registros.map(row => review(brand, row.id)) };
    }
    if (['revisar_certificado', 'conciliar_pedido', 'permisos_equipo'].includes(a.entidad)) {
      if (!a.registroId) throw fail(400, 'Indica registroId.');
      return academicApi[a.entidad](brand, a.registroId);
    }
    if (a.entidad === 'disponibilidad') return availableSlots(db, user, operations.settings(brand), a);
    if (a.entidad === 'diagnostico_macro') {
      access.require(user, 'inbox.view', brand);
      if (!a.registroId) throw fail(400, 'Indica registroId de la macro.');
      const macro = db
        .prepare('SELECT actions,enabled,revision FROM macros WHERE brand_id=? AND id=?')
        .get(brand, a.registroId);
      if (!macro) throw fail(404, 'Macro no disponible en esta marca.');
      const chat = a.conversacionId
        ? db
            .prepare('SELECT course_id,edition_id,channel FROM conversations WHERE brand_id=? AND id=?')
            .get(brand, a.conversacionId)
        : null;
      if (a.conversacionId && !chat) throw fail(404, 'Conversación no disponible en esta marca.');
      const templateId = JSON.parse(macro.actions).templateId;
      const tpl = templateId
        ? db
            .prepare(
              'SELECT id,title,status,course_id,edition_id,channel FROM content_templates WHERE brand_id=? AND id=?',
            )
            .get(brand, templateId)
        : null;
      const edition = chat?.edition_id ?? (chat?.course_id ? defaultEditionId(chat.course_id) : null);
      const differences = [];
      if (chat && tpl) {
        if (tpl.course_id && tpl.course_id !== chat.course_id) differences.push('curso');
        if (tpl.edition_id && tpl.edition_id !== edition) differences.push('edición');
        if (!['all', chat.channel].includes(tpl.channel)) differences.push('canal');
      }
      const candidates =
        chat && templateId
          ? db
              .prepare(
                "SELECT id,title FROM content_templates WHERE brand_id=? AND status='approved' AND (course_id IS NULL OR course_id=?) AND (edition_id IS NULL OR edition_id=?) AND channel IN ('all',?) ORDER BY title,id LIMIT 10",
              )
              .all(brand, chat.course_id, edition, chat.channel)
          : [];
      return {
        marca: brand,
        macroId: a.registroId,
        revision: macro.revision,
        activa: !!macro.enabled,
        estadoPlantilla: templateId ? (tpl?.status ?? 'no_disponible_en_marca') : 'sin_plantilla',
        plantilla: tpl ?? null,
        diferencias: chat && tpl ? differences : null,
        candidatas: candidates,
        aviso:
          'Sólo compara la plantilla, el curso, la edición y el canal. Revisa el contenido y usa simular_macro para validar el chat y la oferta. No cambia la macro.',
      };
    }
    if (a.entidad === 'simular_macro') {
      access.require(user, 'inbox.view', brand);
      if (!a.registroId || !a.conversacionId) throw fail(400, 'Indica registroId de la macro y conversacionId.');
      return operations.simulateMacro(user, brand, a.registroId, a.conversacionId);
    }
    if (a.entidad === 'horarios') {
      const p = operations.settings(brand);
      return {
        marca: brand,
        ...calendar(p, a.en ?? Date.now()),
        reparto: !!p.routing_enabled,
        objetivos: !!p.sla_enabled,
      };
    }
    if (a.entidad === 'equipo') {
      const rows = db
        .prepare(
          "SELECT u.id,u.name,u.role,coalesce(p.availability,'available') availability FROM users u LEFT JOIN preferences p ON p.user_id=u.id WHERE u.disabled=0 AND u.role IN ('admin','agent') AND u.id>? ORDER BY u.id",
        )
        .all(a.despuesDe ?? '');
      return page(rows.filter(u => access.can(u, 'inbox.view', brand)));
    }
    if (scopes.includes('finance_read') && user.role !== 'admin')
      throw fail(403, 'Sólo administración puede consultar finanzas por MCP.');
    let where = 'brand_id=? AND id>?';
    const args = [brand, a.despuesDe ?? ''];
    if (a.entidad === 'historial_macro' && !a.registroId) throw fail(400, 'Indica registroId de la macro.');
    if (a.edicionId) {
      where += ' AND edition_id=?';
      args.push(a.edicionId);
    }
    if (a.registroId) {
      where += a.entidad === 'historial_macro' ? ' AND macro_id=?' : ' AND id=?';
      args.push(a.registroId);
    }
    if (a.entidad === 'agenda') {
      if (a.desde !== undefined && a.hasta !== undefined && a.hasta <= a.desde)
        throw fail(400, 'El final debe ser posterior al inicio.');
      if (a.desde !== undefined) {
        where += ' AND starts_at>=?';
        args.push(a.desde);
      }
      if (a.hasta !== undefined) {
        where += ' AND starts_at<?';
        args.push(a.hasta);
      }
      if (a.conversacionId) {
        where += ' AND conversation_id=?';
        args.push(a.conversacionId);
      }
    }
    const rows = db
      .prepare('SELECT * FROM (' + sql + ') WHERE ' + where + ' ORDER BY id LIMIT ?')
      .all(...args, limit + 1);
    for (const row of rows) {
      if (row.actions) row.actions = JSON.parse(row.actions);
      if (row.snapshot) row.snapshot = JSON.parse(row.snapshot);
    }
    return page(rows);
  }
  return { run, query };
}

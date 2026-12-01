// Resumen del coordinador (IA): arma el informe corto de una apertura para el coordinador, con los datos REALES que le
// pasa server/coordination.mjs (la ficha `detail`). Funciones puras, fáciles de probar; la llamada a la IA y el tope
// mensual los hace coordination.mjs con `aiProvider.act`. La IA nunca inventa: sólo usa lo que va en estos datos.

const firstName = n =>
  String(n || '')
    .trim()
    .split(/\s+/)[0] || '';

// Los datos ciertos de una apertura para el resumen, derivados de la ficha `detail(e, user)` de coordinación.
export function summaryFacts(d) {
  const e = d.edition;
  const active = (d.enrollments || []).filter(r => r.status === 'enrolled');
  const withoutAccess = active.filter(r => !r.delivered);
  const bot = active.filter(r => !r.seller || r.seller === 'Asistente').length;
  const sellers = [...new Set(active.map(r => r.seller).filter(s => s && s !== 'Asistente'))];
  const scheduled = (d.sessions || []).filter(s => s.status === 'scheduled').length;
  return {
    courseTitle: e.courseTitle,
    editionName: e.name,
    runLabel: e.runLabel,
    startsAt: e.starts_at || null,
    minStudents: e.min_students || 0,
    enrolled: active.length,
    missing: e.missing || 0,
    withAccess: active.length - withoutAccess.length,
    withoutAccessNames: withoutAccess.map(r => firstName(r.contact_name)).filter(Boolean),
    sellers,
    byAssistant: bot,
    hasGroup: Boolean(String(e.group_url || '').trim()),
    sessionsScheduled: scheduled,
  };
}

// El sistema: el rol y las reglas. Función pura.
export function buildSystem(brandName) {
  return [
    `Eres el apoyo del coordinador académico de ${brandName}. Te doy los datos reales de una apertura (un grupo de un`,
    'curso que se da en vivo) y escribes un informe MUY corto para el coordinador: cómo va el grupo y qué conviene hacer.',
    '',
    'Reglas:',
    '- Usa SÓLO los datos que te doy. Nunca inventes nombres, números, fechas, precios ni nada que no esté.',
    '- Es para uso interno del equipo, no es un mensaje para el cliente. Español claro y directo.',
    '- 3 a 5 renglones. Puedes cerrar con «Qué sigue:» y 2 a 4 pasos concretos tomados de los datos (por ejemplo: mandar',
    '  los accesos a quienes faltan, cargar el enlace del grupo, programar la primera sesión, o empujar los lugares que faltan).',
    '- Si algo ya está bien (todos con accesos, el mínimo ya alcanzado), dilo y no inventes pendientes.',
    '- Negritas de WhatsApp con *asteriscos* sólo en lo más importante. Como mucho uno o dos emojis.',
    '',
    'Devuelve SÓLO el texto del informe, sin comillas ni encabezados.',
  ].join('\n');
}

// El turno del usuario: los datos de la apertura en renglones. `fechaTexto` ya viene formateada (con la zona de la marca).
export function buildUser(f, fechaTexto) {
  const lines = [`Curso: ${f.courseTitle} · ${f.editionName}`, `Estado de la apertura: ${f.runLabel}`];
  if (fechaTexto) lines.push(`Inicio: ${fechaTexto}`);
  if (f.minStudents > 0)
    lines.push(
      `Inscritos: ${f.enrolled} de ${f.minStudents} del mínimo` +
        (f.missing > 0 ? ` (faltan ${f.missing} para abrir el grupo)` : ' (mínimo alcanzado)'),
    );
  else lines.push(`Inscritos: ${f.enrolled} (sin mínimo definido)`);
  lines.push(`Con sus accesos: ${f.withAccess} de ${f.enrolled}`);
  if (f.withoutAccessNames.length) lines.push(`Les faltan sus accesos: ${f.withoutAccessNames.join(', ')}`);
  const vinieron = [];
  if (f.sellers.length) vinieron.push(`vendieron: ${f.sellers.join(', ')}`);
  if (f.byAssistant > 0) vinieron.push(`${f.byAssistant} llegó por el asistente (el bot)`);
  if (vinieron.length) lines.push(`De dónde vinieron: ${vinieron.join('; ')}`);
  lines.push(`Enlace del grupo de WhatsApp: ${f.hasGroup ? 'cargado' : 'todavía sin cargar'}`);
  lines.push(`Sesiones programadas: ${f.sessionsScheduled}`);
  lines.push('', 'Escribe el informe corto para el coordinador con el siguiente paso.');
  return lines.join('\n');
}

export const sanitize = t =>
  String(t || '')
    .trim()
    .replace(/^["'«»]+|["'«»]+$/g, '')
    .slice(0, 1200)
    .trim();

// Un informe nunca es un objeto JSON; si el proveedor devuelve algo así (el esquema de otra herramienta), se rechaza.
export const looksLikeJson = t => /^\{[\s\S]*\}$/.test(String(t).trim()) && /"[\w-]+"\s*:/.test(String(t));

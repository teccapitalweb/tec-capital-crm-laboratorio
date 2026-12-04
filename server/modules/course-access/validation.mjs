export const MAX_BODY = 2000;
export const MIN_BODY = 20;
export const VARIABLES = Object.freeze([
  { key: 'nombre', label: 'Nombre de la persona' },
  { key: 'curso', label: 'Nombre del curso' },
  { key: 'edicion', label: 'Apertura' },
  { key: 'fecha', label: 'Fecha de inicio' },
  { key: 'docente', label: 'Docente' },
  { key: 'modalidad', label: 'Modalidad' },
  { key: 'grupo', label: 'Enlace del grupo (Coordinación)' },
  { key: 'pedido', label: 'Número de pedido' },
  { key: 'marca', label: 'Nombre de la marca' },
]);
export const KEYS = VARIABLES.map(v => v.key);
// Marca de «falta llenar» del texto sugerido: mientras siga en el texto, la entrega no se puede encender.
const BLANK_MARK = /\(pega aqu[ií][^)]*\)/i;
// Lo que le falta a un texto para poder enviarse. Devuelve frases para la persona que lo escribe.
export function problemsOf(body, edition) {
  const out = [];
  const text = String(body || '');
  if (!text.trim()) return ['Escribe el mensaje con los accesos.'];
  if (text.trim().length < MIN_BODY) out.push('El mensaje es muy corto: escribe al menos ' + MIN_BODY + ' caracteres.');
  if (text.length > MAX_BODY) out.push('El mensaje admite hasta ' + MAX_BODY + ' caracteres.');
  const used = [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map(m => m[1]);
  const unknown = [...new Set(used.filter(k => !KEYS.includes(k)))];
  if (unknown.length) out.push('Hay datos que no existen: ' + unknown.map(k => '{{' + k + '}}').join(', ') + '.');
  if (/\{\{|\}\}/.test(text.replace(/\{\{\s*[^{}]*?\s*\}\}/g, ''))) out.push('Hay unas llaves {{ }} sin cerrar.');
  if (BLANK_MARK.test(text)) out.push('Todavía hay un «(pega aquí…)» sin llenar.');
  if (used.includes('grupo') && !String(edition?.group_url || '').trim())
    out.push('Usas {{grupo}}, pero esta apertura no tiene enlace de grupo (se pone en Coordinación).');
  return out;
}

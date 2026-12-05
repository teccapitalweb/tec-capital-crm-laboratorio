// Dirección de la bandeja «Por aprobar» del CRM (docs/PLAN_POR_APROBAR.md), para que el asistente conectado se la dé a
// la persona junto con lo que dejó pendiente. Sale del origen público del CRM (APP_ORIGIN); sin él no hay enlace y quien
// llama simplemente no lo incluye. Nunca lleva datos: sólo el tipo y el id de lo pendiente, en el fragmento (#), que el
// navegador no manda al servidor.
const KIND = /^[a-z_]{3,30}$/;
const ID = /^[A-Za-z0-9-]{1,64}$/;

export function approvalLink(kind = null, id = null, env = process.env) {
  const origin = String(env.APP_ORIGIN || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(origin)) return null;
  const item = kind && id && KIND.test(kind) && ID.test(String(id)) ? `/${kind}:${id}` : '';
  return `${origin}/crm#por-aprobar${item}`;
}

// Para repartir en la respuesta de una herramienta: {enlace_para_aprobar} o nada si no hay origen público.
export function approvalLinkField(kind, id, env = process.env) {
  const link = approvalLink(kind, id, env);
  return link ? { enlace_para_aprobar: link } : {};
}

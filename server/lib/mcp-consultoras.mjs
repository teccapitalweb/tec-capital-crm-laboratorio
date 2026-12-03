import { createHash, randomUUID } from 'node:crypto';
import { transaction } from '../database.mjs';
import { createAccess } from './access.mjs';
import { createRepo } from '../modules/chatflows/repo.mjs';
import { normalizeGraph, normalizeSettings, validateGraph, referencesOf } from '../../public/kit/shared/flow-model.js';
import { unsupportedProblems } from '../../public/kit/shared/flow-support.js';

export const CONSULTORA_SCOPE = 'consultora_drafts';
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = { type: 'string' };
const properties = {
  marca: str,
  recorridos: {
    type: 'array',
    minItems: 1,
    maxItems: 5,
    items: obj(
      {
        nombre: str,
        descripcion: str,
        clientRef: str,
        grafo: obj(
          {
            v: { type: 'integer' },
            start: str,
            variables: { type: 'array', items: { type: 'object' } },
            nodes: { type: 'array', items: { type: 'object' } },
            edges: { type: 'array', items: { type: 'object' } },
          },
          ['nodes', 'edges'],
        ),
      },
      ['nombre', 'clientRef', 'grafo'],
    ),
  },
};
export const CONSULTORA_TOOLS = [
  {
    name: 'previsualizar_consultora',
    scope: CONSULTORA_SCOPE,
    description:
      'Permiso administrativo EMPRESA: prepara la importación de una consultora y hasta cinco recorridos. No cambia nada. GlobalVet está excluida. Devuelve huella que se debe confirmar antes de importar.',
    inputSchema: obj(properties, ['marca', 'recorridos']),
    annotations: {
      title: 'Previsualizar borradores de una consultora',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'importar_consultora_borradores',
    scope: CONSULTORA_SCOPE,
    description:
      'Tras confirmar la vista previa, crea sólo la marca que falta y recorridos BORRADOR de inicio manual. Nunca asigna números, activa, publica, envía ni cobra. Reintentos idénticos reutilizan; conflictos no se sobrescriben. Requiere permiso administrativo de empresa explícito.',
    inputSchema: obj({ ...properties, huella: str }, ['marca', 'recorridos', 'huella']),
    annotations: {
      title: 'Importar borradores de una consultora',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];
const fail = (status, message) => Object.assign(new Error(message), { status });
const keyOf = s =>
  String(s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const names = [
  'Bioterra',
  'Dermalysse',
  'DulceLab',
  'Ecovera',
  'Fisioteck',
  'Hilonova',
  'ICADEM',
  'IMDAC',
  'IMFRA Desarrollo',
  'OdonTeck',
  'Synova',
  'Zoorigen',
];
const aliases = {
  dermalisee: 'dermalysse',
  dermalisse: 'dermalysse',
  idcadem: 'icadem',
  fisiotec: 'fisioteck',
  zooorigen: 'zoorigen',
  odontec: 'odonteck',
};
const canonical = s => aliases[keyOf(s)] || keyOf(s);
const allowed = new Set([
  'start',
  'choose_course',
  'message',
  'buttons',
  'syllabus',
  'schedule',
  'handoff',
  'assistant',
  'end',
]);
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const settings = normalizeSettings({
  channels: ['whatsapp'],
  proactive: false,
  onUnexpected: 'assistant',
  timeoutMinutes: 1440,
  maxMisses: 2,
  reentry: 'once_conversation',
});

export function createConsultoraTools({ db, crm, actorOf, audit }) {
  const access = createAccess({ db, crm });
  const repo = createRepo(db);
  function authorize(key) {
    let scopes = key.scopes;
    if (typeof scopes === 'string') {
      try {
        scopes = JSON.parse(scopes);
      } catch {
        scopes = [];
      }
    }
    if (!Array.isArray(scopes) || !scopes.includes(CONSULTORA_SCOPE))
      throw fail(403, 'Falta el permiso administrativo consultora_drafts.');
    const actor = actorOf(key);
    access.require(actor, 'automation.manage', { company: true });
    access.require(actor, 'developer.keys.manage', { company: true });
    return actor;
  }
  function plan(a) {
    const name = names.find(n => canonical(n) === canonical(a.marca));
    if (!name) throw fail(400, 'Consultora no admitida. GlobalVet y sus números están fuera de esta importación.');
    const matches = db
      .prepare('SELECT id,name FROM brands')
      .all()
      .filter(b => canonical(b.name) === canonical(name));
    if (matches.length > 1)
      throw fail(409, 'Hay más de una marca equivalente: resuelve la duplicidad antes de importar.');
    const brand = matches[0] || null;
    if (brand?.id === 'globalvet') throw fail(400, 'GlobalVet está protegida, aunque cambie su nombre visible.');
    if (!Array.isArray(a.recorridos) || !a.recorridos.length || a.recorridos.length > 5)
      throw fail(400, 'Manda de uno a cinco recorridos.');
    const refs = new Set();
    const titles = new Set();
    const flows = a.recorridos.map(f => {
      if (!/^[a-zA-Z0-9-]{8,100}$/.test(f.clientRef || '') || refs.has(f.clientRef))
        throw fail(400, 'clientRef inválido o repetido.');
      if (typeof f.nombre !== 'string' || !f.nombre.trim() || f.nombre.length > 80 || titles.has(keyOf(f.nombre)))
        throw fail(400, 'Nombre de recorrido inválido o repetido.');
      if (f.descripcion !== undefined && (typeof f.descripcion !== 'string' || f.descripcion.length > 500))
        throw fail(400, 'Descripción demasiado larga.');
      refs.add(f.clientRef);
      titles.add(keyOf(f.nombre));
      if (Buffer.byteLength(JSON.stringify(f.grafo || {})) > 100000) throw fail(400, 'Grafo demasiado grande.');
      const graph = normalizeGraph(f.grafo);
      if (graph.nodes.some(n => !allowed.has(n.type)) || referencesOf(graph).length)
        throw fail(400, 'Este importador sólo acepta pasos sin referencias externas, cobros ni envíos programados.');
      const issues = validateGraph(graph, { settings });
      if (issues.errors.length || unsupportedProblems(graph, { settings }).length)
        throw fail(400, 'El recorrido no supera la validación.');
      const old = brand ? repo.flowByRef(brand.id, f.clientRef) : null;
      const content = {
        name: f.nombre.trim(),
        description: f.descripcion || '',
        draft: graph,
        settings,
        start: { type: 'manual' },
      };
      if (
        old &&
        (old.status !== 'draft' ||
          old.published_version ||
          digest(content) !==
            digest({
              name: old.name,
              description: old.description,
              draft: old.draft,
              settings: old.settings,
              start: old.start,
            }))
      )
        throw fail(409, 'El clientRef ya existe con otro contenido o estado. No se sobrescribe.');
      if (
        brand &&
        repo.flows([brand.id], { archived: true }).some(x => keyOf(x.name) === keyOf(content.name) && x.id !== old?.id)
      )
        throw fail(409, 'Ya existe un recorrido con ese nombre. Revisa el existente.');
      return {
        ...content,
        clientRef: f.clientRef,
        existingId: old?.id || null,
        revision: old?.revision || null,
        warnings: issues.warnings,
      };
    });
    if (brand && repo.count(brand.id) + flows.filter(f => !f.existingId).length > 100)
      throw fail(409, 'Se alcanzó el límite de recorridos.');
    const data = { marca: name, brandId: brand?.id || null, flows };
    return { ...data, huella: digest(data) };
  }
  function view(p) {
    return {
      marca: p.marca,
      marcaId: p.brandId,
      accion: p.brandId ? 'reutilizar' : 'crear_apagada',
      huella: p.huella,
      recorridos: p.flows.map(f => ({
        nombre: f.name,
        clientRef: f.clientRef,
        accion: f.existingId ? 'reutilizar' : 'crear_borrador',
        avisos: f.warnings,
      })),
      numerosModificados: 0,
      activaciones: 0,
    };
  }
  return {
    run: {
      previsualizar_consultora(key, a) {
        authorize(key);
        return view(plan(a));
      },
      importar_consultora_borradores(key, a) {
        const actor = authorize(key);
        return transaction(db, () => {
          const p = plan(a);
          // Repeating an identical completed import is harmless, even with its original preview hash.
          if (p.flows.every(f => f.existingId)) return { ...view(p), guardado: true, duplicado: true };
          if (a.huella !== p.huella) throw fail(409, 'La vista previa cambió: vuelve a previsualizar y confirmar.');
          const now = Date.now();
          const brandId = p.brandId || randomUUID();
          if (!p.brandId) {
            db.prepare('INSERT INTO brands(id,name,description,created_at) VALUES(?,?,?,?)').run(
              brandId,
              p.marca,
              'Preparación por MCP: pendiente de catálogo y políticas',
              now,
            );
            db.prepare('INSERT INTO automation_settings(brand_id,enabled,updated_by,updated_at) VALUES(?,0,?,?)').run(
              brandId,
              actor.id,
              now,
            );
            db.prepare(
              "INSERT INTO reply_settings(brand_id,mode,provider_enabled,updated_by,updated_at) VALUES(?,'off',0,?,?)",
            ).run(brandId, actor.id, now);
            audit(actor, 'mcp.consultora.create', brandId);
          }
          for (const f of p.flows)
            if (!f.existingId) {
              const id = randomUUID();
              repo.insertFlow(brandId, { ...f, id, userId: actor.id, at: now });
              audit(actor, 'mcp.consultora.flow_draft', id);
            }
          return { ...view(p), marcaId: brandId, guardado: true, duplicado: false };
        });
      },
    },
  };
}

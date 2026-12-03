import { createHash, randomUUID } from 'node:crypto';
import { transaction } from '../database.mjs';
import { createAccess } from './access.mjs';
import { createRepo } from '../modules/chatflows/repo.mjs';
import { normalizeGraph, normalizeSettings, validateGraph, referencesOf } from '../../public/kit/shared/flow-model.js';
import { unsupportedProblems } from '../../public/kit/shared/flow-support.js';
import { createDraftTools } from './mcp-drafts.mjs';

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
  {
    name: 'ver_consultora_borradores',
    scope: CONSULTORA_SCOPE,
    description:
      'Administración de empresa: consulta sólo los recorridos borrador importados de una consultora admitida y sus cursos activos. No consulta clientes ni modifica nada. GlobalVet excluida.',
    inputSchema: obj({ marca: str }, ['marca']),
    annotations: {
      title: 'Revisar borradores de una consultora',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'probar_consultora_recorrido',
    scope: CONSULTORA_SCOPE,
    description:
      'Prueba un borrador importado de la consultora con varios mensajes. Mismo simulador, sin IA externa, mensajes reales, cobros ni cambios de conversación. GlobalVet excluida. El resultado avisa cuando termina en asesor y qué mensajes no se procesaron.',
    inputSchema: obj(
      {
        marca: str,
        clientRef: str,
        cursoId: str,
        respuestas: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 2000 } },
      },
      ['marca', 'clientRef'],
    ),
    annotations: {
      title: 'Probar un recorrido de consultora',
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'corregir_consultora_borrador',
    scope: CONSULTORA_SCOPE,
    description:
      'Tras revisar el cambio, corrige el grafo de un recorrido importado que siga en BORRADOR sin versión publicada, con la revisión vigente. Sólo pasos seguros sin referencias externas. No cambia marca, nombre, inicio, ajustes ni números. Nunca publica, activa, envía o cobra. Repetir el mismo grafo no crea otra revisión.',
    inputSchema: obj(
      {
        marca: str,
        clientRef: str,
        revision: { type: 'integer', minimum: 1 },
        grafo: properties.recorridos.items.properties.grafo,
      },
      ['marca', 'clientRef', 'revision', 'grafo'],
    ),
    annotations: {
      title: 'Corregir un borrador de consultora',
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

export function createConsultoraTools({ db, crm, actorOf, audit, module }) {
  const access = createAccess({ db, crm });
  const repo = createRepo(db);
  const drafts = createDraftTools({ db, crm, actorOf, audit, module }).run;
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
  function locateBrand(marca) {
    const name = names.find(n => canonical(n) === canonical(marca));
    if (!name) throw fail(400, 'Consultora no admitida. GlobalVet y sus números están fuera de esta importación.');
    const matches = db
      .prepare('SELECT id,name FROM brands')
      .all()
      .filter(b => canonical(b.name) === canonical(name));
    if (matches.length > 1)
      throw fail(409, 'Hay más de una marca equivalente: resuelve la duplicidad antes de importar.');
    const brand = matches[0] || null;
    if (brand?.id === 'globalvet') throw fail(400, 'GlobalVet está protegida, aunque cambie su nombre visible.');
    return { name, brand };
  }
  function editable(marca, clientRef) {
    const { brand } = locateBrand(marca);
    const flow =
      brand && typeof clientRef === 'string' && /^contexto-[a-zA-Z0-9-]{8,92}$/.test(clientRef)
        ? repo.flowByRef(brand.id, clientRef)
        : null;
    if (!flow) throw fail(404, 'No se encontró un borrador importado de esa consultora.');
    if (flow.status !== 'draft' || flow.published_version)
      throw fail(409, 'Sólo se pueden revisar borradores importados sin versión publicada.');
    return { brand, flow };
  }
  function safeGraph(raw, graphSettings = settings) {
    if (Buffer.byteLength(JSON.stringify(raw || {})) > 100000) throw fail(400, 'Grafo demasiado grande.');
    const graph = normalizeGraph(raw);
    if (graph.nodes.some(n => !allowed.has(n.type)) || referencesOf(graph).length)
      throw fail(400, 'Este importador sólo acepta pasos sin referencias externas, cobros ni envíos programados.');
    const issues = validateGraph(graph, { settings: graphSettings });
    if (issues.errors.length || unsupportedProblems(graph, { settings: graphSettings }).length)
      throw fail(400, 'El recorrido no supera la validación.');
    return { graph, issues };
  }
  function plan(a) {
    const { name, brand } = locateBrand(a.marca);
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
      const { graph, issues } = safeGraph(f.grafo);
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
      ver_consultora_borradores(key, a) {
        authorize(key);
        const { name, brand } = locateBrand(a.marca);
        if (!brand) throw fail(404, 'La consultora todavía no existe.');
        return {
          marca: name,
          marcaId: brand.id,
          recorridos: repo
            .flows([brand.id])
            .filter(
              f => f.status === 'draft' && !f.published_version && f.client_ref?.startsWith(brand.id + ':contexto-'),
            )
            .map(f => ({
              clientRef: f.client_ref.slice(brand.id.length + 1),
              recorridoId: f.id,
              nombre: f.name,
              revision: f.revision,
              estado: f.status,
              versionPublicada: f.published_version,
              grafo: f.draft,
              inicio: f.start,
              ajustes: f.settings,
            })),
          cursos: db.prepare('SELECT id,title FROM courses WHERE brand_id=? AND active=1 ORDER BY title').all(brand.id),
          aviso: 'Sólo borradores importados. Las políticas y el catálogo deben validarse por marca antes de activar.',
        };
      },
      async probar_consultora_recorrido(key, a) {
        authorize(key);
        const { brand, flow } = editable(a.marca, a.clientRef);
        // Explicit administrative exception: only this wrapper may choose the target brand.
        return drafts.probar_recorrido(
          { ...key, brand_id: brand.id },
          {
            recorridoId: flow.id,
            cursoId: a.cursoId,
            respuestas: a.respuestas,
            canal: 'whatsapp',
          },
        );
      },
      corregir_consultora_borrador(key, a) {
        const actor = authorize(key);
        return transaction(db, () => {
          const { brand, flow } = editable(a.marca, a.clientRef);
          const { graph, issues } = safeGraph(a.grafo, flow.settings);
          if (digest(graph) === digest(flow.draft))
            return {
              guardado: true,
              duplicado: true,
              revision: flow.revision,
              estado: 'draft',
              avisos: issues.warnings,
            };
          if (!Number.isInteger(a.revision) || flow.revision !== a.revision)
            throw fail(409, 'La revisión cambió: vuelve a leer el borrador antes de corregirlo.');
          if (!repo.updateFlow(brand.id, flow.id, a.revision, { draft: graph }, actor.id, Date.now()))
            throw fail(409, 'La revisión cambió: vuelve a leer el borrador antes de corregirlo.');
          audit(actor, 'mcp.consultora.flow_corrected', flow.id);
          return {
            guardado: true,
            duplicado: false,
            revision: flow.revision + 1,
            estado: 'draft',
            avisos: issues.warnings,
            activaciones: 0,
            numerosModificados: 0,
          };
        });
      },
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

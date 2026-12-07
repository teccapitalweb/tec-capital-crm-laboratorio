// «Por aprobar» (docs/PLAN_POR_APROBAR.md): la bandeja única de lo que espera el visto bueno de una persona, de todas
// las marcas que puede ver. Hasta hoy eso vivía en muchos lugares (Propuestas, Plantillas, Difusiones, Conocimiento, el
// chat, Certificados); aquí se junta para verlo y decidirlo en una sola pantalla.
//
// Este módulo SÓLO LEE lo pendiente y lo arma en tarjetas iguales. Aprobar o rechazar lo hace la pantalla llamando a la
// ruta de siempre de cada módulo (la que viene en `actions[].call`): así los permisos, la auditoría y las revisiones
// siguen en su dueño y aquí no se duplica ninguna regla. Lo único propio:
//   · las notas «Pedir cambio a Claude» (approval_notes), que el asistente conectado lee con su herramienta;
//   · el contador del menú y el aviso de la campana cuando el asistente deja algo nuevo.
//
// Qué junta (tipo → de dónde sale → qué se puede hacer desde aquí):
//   proposal          propuestas del asistente (mcp-proposals)        aprobar · rechazar
//   wa_template       plantillas de WhatsApp en borrador              aprobar y mandar a Meta
//   broadcast         difusiones en borrador                          se revisan y programan en Difusiones (a propósito)
//   knowledge         respuestas del conocimiento en borrador         aprobar · descartar (sólo administración)
//   receipt           comprobantes de pago por revisar                abrir el chat (ahí se valida, como siempre)
//   certificate_name  nombre que la persona pidió para su constancia  confirmar ese nombre
//
// Rutas (sólo con sesión del equipo; el conector no entra por aquí):
//   GET  /api/por-aprobar?brand=all|<marca>   {brands, kinds, items, counts, total}
//   GET  /api/por-aprobar/count               {total, counts}   (barato: sin armar tarjetas; para el contador del menú)
//   POST /api/por-aprobar/notes               {kind, id, note, clientRef} → {note}
//   POST /api/por-aprobar/notes/:id/close     {} → {note}
import { randomUUID } from 'node:crypto';
import { fromConnector } from '../../lib/connector-call.mjs';
import { cleanName } from '../mcp-proposals/module.mjs';
import { createRepo } from './repo.mjs';
import { FIX_MAX_TOKENS, buildSystem, buildUser, cleanAnswer, problemOf } from './ai-fix.mjs';

const DAY = 24 * 3600_000;
const LIMIT = 100; // tarjetas por tipo: la pantalla es para decidir, no un archivo
const NOTE_MAX = 600;
// «Antes / Ahora»: lo más que se guarda de la vista previa con una nota.
const BEFORE_BLOCKS = 12;
const BEFORE_MAX = 16_000;
const NOTES_PER_MINUTE = 20;
const TRIES_PER_MINUTE = 20;
const FIXES_PER_MINUTE = 10; // cada una es una llamada a la IA
const FIX_TTL = 30 * 60_000; // una propuesta sin usar se olvida a la media hora
const FIX_KEEP = 200;
const TRY_MAX = 500; // la pregunta de prueba: lo que un cliente escribiría en un mensaje
const READS_PER_MINUTE = 60;
const COUNTS_PER_MINUTE = 120;
const REF = /^[A-Za-z0-9._:-]{8,100}$/;
// La nota la lee después el asistente conectado: texto plano, sin caracteres de control (salvo el salto de línea) ni
// invisibles o de dirección del texto.
const HIDDEN = new RegExp(
  '[' +
    [
      [0x00, 0x09],
      [0x0b, 0x1f],
      [0x7f, 0x9f],
      [0x200b, 0x200f],
      [0x2028, 0x202e],
      [0x2060, 0x2069],
      [0xfeff, 0xfeff],
    ]
      .map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b))
      .join('') +
    ']',
  'g',
);
const cleanNote = v => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim() : '');
const mxDay = t => new Date(t - 6 * 3600_000).toISOString().slice(0, 10); // el día en Ciudad de México (UTC−6)
const UUID = '([a-f0-9-]{36})';

// Tipos, en el orden en que salen (lo que mueve dinero primero; el conocimiento, que suele ser mucho, al final).
export const KINDS = Object.freeze([
  { id: 'receipt', label: 'Comprobante', plural: 'Comprobantes' },
  { id: 'proposal', label: 'Propuesta', plural: 'Propuestas' },
  { id: 'wa_template', label: 'Plantilla de Meta', plural: 'Plantillas de Meta' },
  { id: 'broadcast', label: 'Difusión', plural: 'Difusiones' },
  { id: 'certificate_name', label: 'Nombre de constancia', plural: 'Nombres de constancia' },
  { id: 'knowledge', label: 'Conocimiento', plural: 'Conocimiento' },
]);
const ORDER = KINDS.map(k => k.id);
// Sobre qué se le puede dejar una nota a Claude: lo que el asistente puede volver a escribir.
export const NOTEABLE = Object.freeze(['proposal', 'wa_template', 'broadcast', 'knowledge']);
// Los tipos cuyo sello es su número de revisión (lo que el asistente manda al corregirlos).
const REVISED = Object.freeze(['wa_template', 'broadcast', 'knowledge']);

const TOPICS = {
  payment: 'Pagos',
  certificate: 'Certificado',
  requirements: 'Requisitos',
  modality: 'Modalidad',
  recording: 'Grabación',
  duration: 'Duración',
  general: 'General',
};
const incomplete = answer => /^\s*por completar\b/i.test(String(answer ?? ''));
const cut = (text, max) => {
  const s = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
};

export default {
  name: 'por-aprobar',
  // Avisar de lo nuevo que dejó el asistente y cerrar las notas de lo que ya se decidió.
  // El vigía avisa a la bandeja abierta y al contador cuando cambia lo que otros módulos no anuncian en vivo.
  timers: [
    { name: 'avisos', everyMs: 60_000, testEveryMs: 1500, run: api => api.tick() },
    { name: 'vigia', everyMs: 3000, testEveryMs: 300, run: api => api.watch() },
  ],
  create(host) {
    const { db, fail, json, body, access, audit } = host;
    const repo = createRepo(db);
    const now = () => Date.now();
    const can = (user, permission, brandId) => access.can(user, permission, brandId);
    const brandsOf = user => access.brandIds(user, 'inbox.view').filter(id => can(user, 'inbox.view', id));
    // La IA del CRM (la misma de «Siguiente paso»): sólo cuenta si es Claude de verdad y tiene su clave.
    const ai = () => host.services.aiProvider;
    const aiReady = () => Boolean(ai()?.name === 'claude' && ai()?.configured);
    const emit = brandId => {
      try {
        host.realtime?.emit('por_aprobar.changed', { brandId, data: { brandId } });
      } catch (e) {
        console.error('por-aprobar: no se pudo avisar en vivo', e?.message);
      }
    };
    // Quién lo dejó: el asistente conectado (por la actividad del conector) o una persona del equipo.
    const touchedMap = (rows, type) => {
      const map = new Map();
      for (const row of repo.assistantTouched(
        type,
        rows.map(r => r.id),
      ))
        map.set(row.entity_id, row);
      return map;
    };
    const byOf = (touched, id, userId) => {
      const t = touched.get(id);
      if (t) return { assistant: true, name: t.source_name || 'Asistente conectado' };
      const name = repo.userName(userId);
      return { assistant: false, name: name || 'El asistente del CRM' };
    };
    const base = (kind, id, brandId) => ({
      key: kind + ':' + id,
      kind,
      id,
      brandId,
      brandName: repo.brandName(brandId),
      summary: '',
      facts: [],
      preview: null,
      image: null,
      assistantNote: '',
      ok: [],
      warnings: [],
      problems: [],
      canDecide: true,
      cannotWhy: null,
      actions: [],
      noteable: NOTEABLE.includes(kind),
      tryable: false,
      fixable: false,
      note: null,
    });

    // ---- propuestas del asistente
    function fromProposal(card) {
      const item = base('proposal', card.id, card.brandId);
      const blocked = card.problems.length > 0;
      return Object.assign(item, {
        title: card.name ? `${card.title} «${card.name}»` : card.title,
        by: { assistant: true, name: card.source?.name || 'Asistente conectado' },
        createdAt: card.createdAt,
        updatedAt: card.createdAt,
        summary: card.effect || '',
        facts: card.details || [],
        preview: card.sends
          ? {
              title: card.sends.title || 'Lo que se enviará a los clientes',
              note: card.sends.note || '',
              blocks: (card.sends.items || []).map(i => ({ label: i.label || '', text: String(i.value ?? '') })),
              buttons: [],
              more: card.sends.more || 0,
            }
          : null,
        image: card.image || null,
        assistantNote: card.note || '',
        warnings: card.warnings || [],
        problems: card.problems || [],
        canDecide: Boolean(card.canDecide),
        cannotWhy: card.cannotWhy || null,
        stamp: card.id,
        screen: { view: 'propuestas', label: 'Propuestas del asistente' },
        actions: card.canDecide
          ? [
              {
                id: 'approve',
                label: 'Aprobar',
                tone: 'primary',
                disabled: blocked ? 'Primero hay que resolver lo marcado en rojo.' : null,
                call: {
                  method: 'POST',
                  path: `/api/mcp-proposals/${card.id}/approve`,
                  body: { warningsSeen: card.warnings || [] },
                },
                // Se puede aprobar junto con otras («Aprobar varias»): en el orden del lote de Propuestas, y un retiro
                // (archivar un curso) no entra en «Elegir todas».
                batch: { order: card.batchOrder ?? 1, selectAll: card.selectAll !== false },
                confirm: {
                  title: card.title,
                  text: card.effect || 'Se hará el cambio propuesto.',
                  yes: 'Sí, aprobar',
                },
                done: 'Aprobada: el cambio ya se hizo.',
              },
              {
                id: 'reject',
                label: 'Rechazar',
                tone: 'danger',
                call: { method: 'POST', path: `/api/mcp-proposals/${card.id}/reject`, body: {} },
                confirm: {
                  title: 'Rechazar la propuesta',
                  text: 'No se hará el cambio. El borrador se queda como está.',
                  yes: 'Sí, rechazar',
                },
                done: 'Rechazada: no se cambió nada.',
              },
            ]
          : [],
      });
    }

    // ---- plantillas de WhatsApp en borrador
    function templatePreview(view) {
      const m = view?.message;
      if (!m) return null;
      const blocks = [];
      if (m.header?.type === 'text') blocks.push({ label: 'Encabezado', text: m.header.text });
      else if (m.header) blocks.push({ label: 'Encabezado', text: 'Archivo: ' + (m.header.filename || m.header.type) });
      blocks.push({ label: '', text: m.body || '' });
      if (m.footer) blocks.push({ label: 'Pie', text: m.footer });
      return {
        title: 'Así le llega',
        note: 'Con datos de ejemplo en las variables.',
        blocks,
        buttons: (m.buttons || []).map(b => String(b.text || '')),
        more: 0,
      };
    }
    function fromTemplate(row, view, touched) {
      const item = base('wa_template', row.id, row.brand_id);
      const marketing = row.category === 'marketing';
      const problems = [];
      if (view.needsMapping)
        problems.push('Le falta decir de dónde sale cada variable. Complétala en Plantillas antes de mandarla.');
      return Object.assign(item, {
        title: `Plantilla «${row.name}»`,
        by: byOf(touched, row.id, row.created_by),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        summary: 'Para escribirle a alguien fuera de las 24 horas, Meta tiene que aprobarla primero.',
        facts: [
          { label: 'Categoría', value: marketing ? 'Marketing' : 'Utilidad' },
          { label: 'Idioma', value: row.language },
        ],
        preview: templatePreview(view),
        ok: marketing ? [] : ['Es de utilidad: no necesita consentimiento de marketing.'],
        warnings: marketing
          ? ['Es de marketing: sólo le llega a quien dio su consentimiento, y Meta cobra cada mensaje.']
          : [],
        problems,
        stamp: String(row.revision),
        screen: { view: 'plantillas', label: 'Plantillas de WhatsApp' },
        actions: [
          {
            id: 'submit',
            label: 'Aprobar y mandar a Meta',
            tone: 'primary',
            // Sin `batch` a propósito: a Meta se manda una por una, leyendo cada plantilla.
            disabled: problems.length ? 'Primero hay que resolver lo marcado en rojo.' : null,
            call: {
              method: 'POST',
              path: `/api/whatsapp/templates/${row.id}/submit`,
              body: { expectedRevision: row.revision },
            },
            confirm: {
              title: 'Mandar la plantilla a Meta',
              text: 'Se manda a revisión de Meta (de unos minutos a un día); todavía no le llega a ningún cliente. Mientras Meta la revisa no se puede editar.',
              yes: 'Sí, mandar a Meta',
            },
            done: 'Enviada a Meta para su revisión.',
          },
        ],
      });
    }

    // ---- difusiones en borrador: aquí se ven; programar sigue en Difusiones, donde se confirman personas y costo
    function fromBroadcast(row, touched, waTemplates, user) {
      const item = base('broadcast', row.id, row.brand_id);
      const tpl = row.wa_template_id ? repo.waTemplate(row.wa_template_id) : null;
      const view = tpl && tpl.brand_id === row.brand_id && waTemplates ? waTemplates.view(tpl) : null;
      const problems = [];
      if (!tpl) problems.push('Todavía no tiene una plantilla elegida.');
      else if (tpl.status !== 'approved')
        problems.push(`Su plantilla «${tpl.name}» todavía no está aprobada por Meta.`);
      const canSend = can(user, 'campaigns.send', row.brand_id);
      return Object.assign(item, {
        title: `Difusión «${row.title}»`,
        by: byOf(touched, row.id, row.created_by),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        summary: 'Un mensaje con plantilla para muchas personas a la vez.',
        facts: tpl ? [{ label: 'Plantilla', value: tpl.name }] : [],
        preview: templatePreview(view),
        warnings: [
          'Se programa en Difusiones: ahí ves a cuántas personas les llega y cuánto cuesta antes de confirmar.',
        ],
        problems,
        canDecide: canSend,
        cannotWhy: canSend ? null : 'Programar una difusión pide ese permiso en esta marca.',
        stamp: String(row.revision),
        screen: { view: 'difusiones', label: 'Difusiones' },
        actions: [{ id: 'open', label: 'Revisar y programar en Difusiones', tone: 'primary', open: 'difusiones' }],
      });
    }

    // ---- respuestas del conocimiento en borrador (sólo administración las aprueba)
    function fromKnowledge(row, touched) {
      const item = base('knowledge', row.id, row.brand_id);
      const blocked = incomplete(row.answer);
      return Object.assign(item, {
        title: cut(row.question, 140),
        by: byOf(touched, row.id, row.created_by),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        summary: 'Una respuesta que el asistente dará a los clientes cuando pregunten esto.',
        facts: [
          { label: 'Tema', value: TOPICS[row.topic] || row.topic },
          { label: 'Aplica a', value: row.course_title || 'Toda la marca' },
        ],
        preview: {
          title: 'El asistente contestará',
          note: '',
          blocks: [{ label: '', text: row.answer }],
          buttons: [],
          more: 0,
        },
        problems: blocked ? ['Empieza con «Por completar»: falta escribir la respuesta antes de aprobarla.'] : [],
        stamp: String(row.revision),
        tryable: true, // «Probar antes de aprobar»: qué contestaría el asistente con esta respuesta aprobada
        fixable: aiReady(), // «Corregir ahora con IA»: sólo si la IA del CRM está activa
        screen: { view: 'courses', label: 'Catálogo → Conocimiento' },
        actions: [
          {
            id: 'approve',
            label: 'Aprobar',
            tone: 'primary',
            disabled: blocked ? 'Primero hay que escribir la respuesta.' : null,
            call: {
              method: 'POST',
              path: `/api/replies/knowledge/${row.id}/approve`,
              body: { expectedRevision: row.revision },
            },
            batch: { order: 1, selectAll: true },
            confirm: {
              title: 'Aprobar la respuesta',
              text: 'Desde ahora el asistente contestará esto a los clientes de la marca.',
              yes: 'Sí, aprobar',
            },
            done: 'Aprobada: el asistente ya la usa.',
          },
          {
            id: 'discard',
            label: 'Descartar',
            tone: 'danger',
            call: {
              method: 'POST',
              path: `/api/replies/knowledge/${row.id}/archive`,
              body: { expectedRevision: row.revision },
            },
            confirm: {
              title: 'Descartar el borrador',
              text: 'El asistente no lo usará. Si lo dejó el asistente y nunca se aprobó, se borra.',
              yes: 'Sí, descartar',
            },
            done: 'Descartado.',
          },
        ],
      });
    }

    // ---- comprobantes por revisar: se validan en el chat, con su franja de siempre
    function fromReceipt(entry) {
      const item = base('receipt', entry.id, entry.brandId);
      return Object.assign(item, {
        title: `Comprobante de ${entry.customerName}`,
        by: { assistant: false, name: entry.customerName },
        createdAt: entry.since || null,
        updatedAt: entry.since || null,
        summary: 'La persona mandó su comprobante de pago. Se revisa contra el pedido en su chat.',
        facts: [{ label: 'Curso', value: entry.courseTitle }],
        ok: ['El asistente nunca confirma un pago: lo confirma una persona.'],
        stamp: '',
        screen: null,
        actions: [{ id: 'chat', label: 'Abrir el chat para revisarlo', tone: 'primary', chat: entry.id }],
      });
    }

    // ---- nombre que la persona pidió para su constancia
    function fromCertName(row, user) {
      const item = base('certificate_name', row.id, row.brand_id);
      const decide = user.role === 'admin' || row.coordinator_id === user.id;
      const actions = [];
      if (decide)
        actions.push({
          id: 'confirm',
          label: 'Confirmar este nombre',
          tone: 'primary',
          call: {
            method: 'POST',
            path: `/api/certificates/enrollments/${row.enrollment_id}/holder-name`,
            body: { name: row.requested_name, expectedRequestedName: row.requested_name },
          },
          batch: { order: 1, selectAll: true },
          confirm: {
            title: 'Confirmar el nombre de la constancia',
            text: `La constancia saldrá a nombre de «${row.requested_name}».`,
            yes: 'Sí, confirmar',
          },
          done: 'Nombre confirmado para la constancia.',
        });
      if (row.conversation_id)
        actions.push({ id: 'chat', label: 'Abrir el chat', tone: 'ghost', chat: row.conversation_id });
      return Object.assign(item, {
        title: `Nombre para la constancia de ${row.contact_name}`,
        by: { assistant: false, name: row.contact_name },
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        summary: 'La persona escribió en el chat cómo quiere que salga su nombre.',
        facts: [
          { label: 'Pide que diga', value: row.requested_name },
          { label: 'Curso', value: row.course_title },
          { label: 'Apertura', value: row.edition_name },
        ],
        canDecide: decide,
        cannotWhy: decide ? null : 'Lo confirma administración o la persona responsable de la apertura.',
        stamp: '',
        screen: { view: 'operations', label: 'Operación → Certificados' },
        actions,
      });
    }

    // ---- «Antes / Ahora»: cómo se veía algo cuando se escribió la nota
    // Lo que se guarda con la nota: los textos de su vista previa, acotados. Demasiado grande → no se guarda.
    const beforeOf = item => {
      const p = item.preview;
      if (!p) return null;
      const shot = JSON.stringify({
        blocks: (p.blocks || [])
          .slice(0, BEFORE_BLOCKS)
          .map(b => ({ label: String(b.label || ''), text: String(b.text ?? '') })),
        buttons: (p.buttons || []).slice(0, BEFORE_BLOCKS).map(String),
      });
      return shot.length <= BEFORE_MAX ? shot : null;
    };
    // Lo que se enseña: lo guardado con la nota o, en una nota anterior de una respuesta, su versión de entonces.
    const beforeView = (n, item) => {
      try {
        if (n.before_preview) {
          const shot = JSON.parse(n.before_preview);
          return {
            blocks: (Array.isArray(shot.blocks) ? shot.blocks : []).map(b => ({
              label: String(b?.label || ''),
              text: String(b?.text ?? ''),
            })),
            buttons: (Array.isArray(shot.buttons) ? shot.buttons : []).map(String),
          };
        }
        if (item.kind === 'knowledge' && /^\d+$/.test(n.stamp || '')) {
          const old = repo.knowledgeVersion(item.id, Number(n.stamp));
          const answer = old ? JSON.parse(old.snapshot).answer : null;
          if (typeof answer === 'string') return { blocks: [{ label: '', text: answer }], buttons: [] };
        }
      } catch {
        // una copia ilegible no impide ver la bandeja: sólo no hay «antes»
      }
      return null;
    };

    // ---- la bandeja completa de una persona
    async function collect(user, brand = null) {
      host.requireStaff(user);
      const mine = brandsOf(user);
      if (brand && !mine.includes(brand)) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      const brandIds = brand ? [brand] : mine;
      const items = [];
      const truncated = [];
      const push = (kind, rows, make) => {
        if (rows.length >= LIMIT) truncated.push(kind);
        for (const row of rows) items.push(make(row));
      };

      const proposals = host.module('mcp-proposals');
      if (proposals && brandIds.length) {
        const overview = await proposals.overview(user, brand || null);
        push('proposal', overview.pending, fromProposal);
      }

      const waTemplates = host.module('wa-templates');
      const tplBrands = brandIds.filter(id => can(user, 'templates.manage', id));
      if (waTemplates && tplBrands.length) {
        const rows = repo.waDrafts(tplBrands, LIMIT);
        const touched = touchedMap(rows, 'wa_template');
        push('wa_template', rows, row => fromTemplate(row, waTemplates.view(row), touched));
      }

      const castBrands = brandIds.filter(id => can(user, 'campaigns.view', id));
      if (castBrands.length) {
        const rows = repo.broadcastDrafts(castBrands, LIMIT);
        const touched = touchedMap(rows, 'broadcast');
        push('broadcast', rows, row => fromBroadcast(row, touched, waTemplates, user));
      }

      if (user.role === 'admin' && brandIds.length) {
        const rows = repo.knowledgeDrafts(brandIds, LIMIT);
        const touched = touchedMap(rows, 'knowledge');
        push('knowledge', rows, row => fromKnowledge(row, touched));
      }

      const queToca = host.module('que-toca');
      if (queToca && brandIds.length) {
        const list = queToca.list(user, brand || 'all', LIMIT).items.filter(i => i.kind === 'pay');
        push('receipt', list, fromReceipt);
      }

      push('certificate_name', repo.certNames(brandIds, LIMIT), row => fromCertName(row, user));

      // La nota abierta de cada cosa (la más reciente). Si la cosa cambió después de la nota, se dice.
      const notes = new Map();
      for (const n of repo.openNotes(brandIds)) notes.set(n.kind + ':' + n.entity_id, n);
      for (const item of items) {
        // La nota es un encargo al asistente: sólo la deja quien puede decidir sobre esa cosa.
        item.noteable = item.noteable && item.canDecide;
        item.tryable = item.tryable && item.canDecide;
        item.fixable = item.fixable && item.canDecide;
        const n = notes.get(item.key);
        if (n) {
          const changedAfter = n.stamp !== item.stamp;
          item.note = {
            id: n.id,
            text: n.note,
            author: n.author || 'Alguien del equipo',
            at: n.created_at,
            mine: n.created_by === user.id,
            canClose: n.created_by === user.id || user.role === 'admin' || item.canDecide,
            changedAfter,
            // Sólo cuando cambió: cómo estaba cuando se escribió la nota, para enseñar qué cambió.
            before: changedAfter ? beforeView(n, item) : null,
          };
        }
      }

      items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (b.updatedAt || 0) - (a.updatedAt || 0));
      const counts = { all: items.length };
      for (const k of ORDER) counts[k] = items.filter(i => i.kind === k).length;
      return {
        brands: mine.map(id => ({ id, name: repo.brandName(id), total: items.filter(i => i.brandId === id).length })),
        kinds: KINDS,
        items,
        counts,
        total: items.length,
        truncated,
        now: now(),
      };
    }

    // ---- cuántos hay (para el contador del menú): mismas reglas de quién ve qué, sin armar tarjetas
    function count(user) {
      host.requireStaff(user);
      const brandIds = brandsOf(user);
      const sum = rows =>
        Math.min(
          LIMIT,
          rows.reduce((n, r) => n + r.n, 0),
        );
      const counts = {
        proposal: sum(repo.countProposals(brandIds)),
        wa_template: sum(repo.countWa(brandIds.filter(id => can(user, 'templates.manage', id)))),
        broadcast: sum(repo.countBroadcasts(brandIds.filter(id => can(user, 'campaigns.view', id)))),
        knowledge: user.role === 'admin' ? sum(repo.countKnowledge(brandIds)) : 0,
        receipt: 0,
        certificate_name: repo.certNames(brandIds, LIMIT).length,
      };
      const queToca = host.module('que-toca');
      if (queToca && brandIds.length) counts.receipt = Math.min(LIMIT, queToca.list(user, 'all', 1).counts.pay || 0);
      return { total: Object.values(counts).reduce((n, v) => n + v, 0), counts };
    }

    // ---- «Pedir cambio a Claude»: una nota del equipo sobre algo pendiente
    const noteView = n => ({
      id: n.id,
      kind: n.kind,
      entityId: n.entity_id,
      brandId: n.brand_id,
      text: n.note,
      at: n.created_at,
      closedAt: n.closed_at,
    });
    // Un reintento con la misma referencia devuelve la nota de antes; la de otra persona u otra cosa es un conflicto.
    const repeated = (before, user, kind, id) => {
      if (before.created_by !== user.id || before.kind !== kind || before.entity_id !== id)
        throw fail(409, 'Esa referencia ya se usó.', { code: 'conflict' });
      return { note: noteView(before), duplicate: true };
    };
    async function addNote(user, input) {
      host.requireStaff(user);
      host.rate('por-aprobar.note:' + user.id, NOTES_PER_MINUTE); // antes de leer nada: armar la bandeja es lo caro
      const kind = String(input?.kind || '');
      const id = String(input?.id || '');
      if (!NOTEABLE.includes(kind)) throw fail(400, 'A esto no se le puede dejar una nota para Claude.');
      const text = cleanNote(input?.note);
      if (!text) throw fail(400, 'Escribe primero qué quieres cambiar.', { field: 'note' });
      if (text.length > NOTE_MAX) throw fail(400, `La nota admite hasta ${NOTE_MAX} caracteres.`, { field: 'note' });
      const given = input?.clientRef;
      if (given != null && given !== '' && !(typeof given === 'string' && REF.test(given)))
        throw fail(400, 'La referencia del envío no es válida.', { field: 'clientRef' });
      const ref = given || null;
      const before = ref ? repo.noteByRef(ref) : null;
      if (before) return repeated(before, user, kind, id);
      // Lo que se anota tiene que estar hoy en la bandeja de quien escribe: así el alcance por marca y los permisos
      // son los mismos de la lista y no se puede anotar algo ajeno. Y sólo anota quien puede decidir sobre eso.
      const item = (await collect(user)).items.find(i => i.kind === kind && i.id === id);
      if (!item) throw fail(404, 'Eso ya no está pendiente.', { code: 'not_found' });
      if (!item.noteable)
        throw fail(403, 'La nota para Claude la deja quien puede aprobar esto.', { code: 'forbidden' });
      const t = now();
      const noteId = randomUUID();
      // Dos envíos seguidos con la misma referencia (doble toque): se vuelve a mirar ya dentro de la transacción.
      const twin = host.transaction(db, () => {
        const again = ref ? repo.noteByRef(ref) : null;
        if (again) return again;
        repo.closeOpenNotesOf(t, user.id, item.brandId, kind, id); // una nota abierta por cosa: la nueva sustituye
        repo.insertNote(
          noteId,
          item.brandId,
          kind,
          id,
          cut(item.title, 200),
          text,
          item.stamp || '',
          user.id,
          t,
          ref,
          beforeOf(item),
        );
        return null;
      });
      if (twin) return repeated(twin, user, kind, id);
      audit(user, 'por_aprobar.note', id);
      emit(item.brandId);
      return { note: noteView(repo.note(noteId)), duplicate: false };
    }
    async function closeNote(user, noteId) {
      host.requireStaff(user);
      const n = repo.note(noteId);
      if (!n || !brandsOf(user).includes(n.brand_id)) throw fail(404, 'Nota no encontrada.', { code: 'not_found' });
      // La quita quien la escribió, administración o quien puede decidir sobre esa cosa (la ve y puede aprobarla).
      if (n.created_by !== user.id && user.role !== 'admin') {
        const item = (await collect(user, n.brand_id)).items.find(i => i.kind === n.kind && i.id === n.entity_id);
        if (!item?.canDecide) throw fail(404, 'Nota no encontrada.', { code: 'not_found' });
      }
      if (!n.closed_at) {
        repo.closeNote(now(), user.id, n.id);
        audit(user, 'por_aprobar.note_close', n.entity_id);
        emit(n.brand_id);
      }
      return { note: noteView(repo.note(n.id)) };
    }

    // ---- lo que lee el asistente conectado (server/lib/mcp-approvals.mjs): lo pendiente de UNA marca que él puede
    // volver a escribir, con la nota del equipo. Nunca comprobantes ni nombres de personas.
    // De las propuestas, sólo las de su propio origen (la misma llave o conexión), igual que `listar_propuestas`.
    async function forConnector(actor, key, kinds) {
      const brandId = key?.brand_id;
      if (typeof brandId !== 'string' || !brandId) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      const allowed = NOTEABLE.filter(k => kinds.includes(k));
      const own = new Set(
        allowed.includes('proposal') ? (host.module('mcp-proposals')?.listFor(key) || []).map(r => r.id) : [],
      );
      const data = await collect(actor, brandId);
      return data.items
        .filter(i => allowed.includes(i.kind) && (i.kind !== 'proposal' || own.has(i.id)))
        .map(i => ({
          tipo: i.kind,
          id: i.id,
          titulo: i.title,
          desde: i.createdAt ? new Date(i.createdAt).toISOString() : null,
          // La revisión vigente, para corregir ese mismo borrador (plantilla, difusión o respuesta) sin pisar un cambio ajeno.
          ...(REVISED.includes(i.kind) && /^\d+$/.test(i.stamp || '') ? { revision: Number(i.stamp) } : {}),
          pendientes: i.problems,
          nota_del_equipo: i.note
            ? {
                texto: i.note.text,
                escrita: new Date(i.note.at).toISOString(),
                ya_cambio_despues: i.note.changedAfter,
              }
            : null,
        }));
    }

    // ---- reloj: avisar en la campana de lo nuevo que dejó el asistente (último día) y cerrar notas de lo ya decidido
    // De qué ya se avisó en este proceso: el reloj corre cada minuto y no vuelve a recorrer al equipo por lo mismo.
    // Tras un reinicio se recorre una vez más; el aviso repetido no se duplica (INSERT OR IGNORE por persona y clave).
    const told = new Set();
    function tell(brandId, title, key, allow) {
      key = key.slice(0, 200);
      if (told.has(key)) return;
      const t = now();
      for (const user of repo.staff())
        if (can(user, 'inbox.view', brandId) && allow(user))
          repo.notify(randomUUID(), user.id, brandId, 'por_aprobar', cut(title, 200), key, t);
      if (told.size > 5000) told.clear();
      told.add(key);
    }
    function tick() {
      const since = now() - DAY;
      const actions = host.module('mcp-proposals')?.actions || {};
      for (const p of repo.recentProposals(since)) {
        const label = actions[p.action]?.label || 'Propuesta del asistente';
        const clean = cleanName(p.entity_name);
        const name = clean ? ` «${clean}»` : '';
        tell(
          p.brand_id,
          `Por aprobar · ${repo.brandName(p.brand_id)}: ${label}${name}`,
          'por-aprobar:proposal:' + p.id,
          u => u.role === 'admin',
        );
      }
      for (const a of repo.recentAssistant('wa_template', since)) {
        const row = repo.waTemplate(a.entity_id);
        if (!row || row.status !== 'draft' || row.archived_at || row.brand_id !== a.brand_id) continue;
        tell(
          row.brand_id,
          `Por aprobar · ${repo.brandName(row.brand_id)}: plantilla «${cleanName(row.name)}»`,
          'por-aprobar:wa_template:' + row.id,
          u => can(u, 'templates.manage', row.brand_id),
        );
      }
      for (const a of repo.recentAssistant('broadcast', since)) {
        const row = repo.campaign(a.entity_id);
        if (!row || row.status !== 'draft' || row.brand_id !== a.brand_id) continue;
        tell(
          row.brand_id,
          `Por aprobar · ${repo.brandName(row.brand_id)}: difusión «${cleanName(row.title)}»`,
          'por-aprobar:broadcast:' + row.id,
          u => can(u, 'campaigns.send', row.brand_id),
        );
      }
      // El conocimiento llega por tandas: un solo aviso por marca y día (el día, en México, de la última escritura del
      // asistente: así la misma tanda no vuelve a avisar al cambiar de día).
      const lastByBrand = new Map();
      for (const a of repo.recentAssistant('knowledge', since))
        lastByBrand.set(a.brand_id, Math.max(lastByBrand.get(a.brand_id) || 0, a.last_at || 0));
      for (const [brandId, lastAt] of lastByBrand) {
        const n = repo.knowledgeDraftCount(brandId).n;
        if (!n) continue;
        tell(
          brandId,
          `Por aprobar · ${repo.brandName(brandId)}: ${n === 1 ? 'hay una respuesta' : 'hay ' + n + ' respuestas'} por aprobar`,
          `por-aprobar:knowledge:${brandId}:${mxDay(lastAt)}`,
          u => u.role === 'admin',
        );
      }
      const t = now();
      for (const n of repo.allOpenNotes()) if (!repo.stillPending(n.kind, n.entity_id)) repo.closeNote(t, null, n.id);
    }

    // ---- vigía: las respuestas del conocimiento y los nombres para la constancia nacen y cambian en otros módulos
    // (el asistente conectado, Catálogo → Conocimiento, el chat), que no avisan en vivo. Cada pocos segundos se compara
    // una firma barata por marca (cuántos hay, el último cambio y la suma de revisiones); si cambió, se avisa a quien
    // tiene la bandeja abierta y al contador del menú. La primera pasada sólo toma nota: no hay con qué comparar.
    let seen = null;
    function watch() {
      const next = new Map();
      for (const r of repo.knowledgeSignature()) next.set(r.brand_id, `k${r.n}:${r.m}:${r.r}`);
      for (const r of repo.certNameSignature()) next.set(r.brand_id, `${next.get(r.brand_id) || ''}|c${r.n}:${r.m}`);
      const changed = [];
      if (seen) {
        for (const [brandId, signature] of next) if (seen.get(brandId) !== signature) changed.push(brandId);
        for (const brandId of seen.keys()) if (!next.has(brandId)) changed.push(brandId);
      }
      seen = next;
      for (const brandId of changed) emit(brandId);
      return changed;
    }

    // ---- «Probar antes de aprobar»: qué contesta hoy el asistente a una pregunta y qué contestaría con el borrador
    // aprobado. Sólo simula: no guarda nada, no manda nada y no consulta a la IA (no gasta).
    const side = r => ({
      reply: String(r.reply || ''),
      buttons: (r.buttons || []).map(String).slice(0, 3),
      handoff: Boolean(r.handoff),
      ai: Boolean(r.providerSkipped),
    });
    const knowledgeUsed = r => (r.sources || []).filter(x => x.type === 'knowledge' && x.id);
    async function tryKnowledge(user, id, input) {
      host.rate('por-aprobar.try:' + user.id, TRIES_PER_MINUTE);
      const text = cleanNote(input?.text).replace(/\s+/g, ' ');
      if (!text) throw fail(400, 'Escribe la pregunta que haría un cliente.', { field: 'text' });
      if (text.length > TRY_MAX)
        throw fail(400, `La pregunta de prueba admite hasta ${TRY_MAX} caracteres.`, { field: 'text' });
      // La misma vista de la lista: sólo administración y sólo borradores de sus marcas.
      const row = user.role === 'admin' ? repo.knowledgeDraft(id) : null;
      if (!row || !brandsOf(user).includes(row.brand_id))
        throw fail(404, 'Eso ya no está pendiente.', { code: 'not_found' });
      const replies = host.services.replies;
      if (!replies?.test) throw fail(503, 'El simulador de respuestas no está disponible.', { code: 'unavailable' });
      const ask = { brandId: row.brand_id, courseId: row.course_id || undefined, text };
      const today = await replies.test(user, ask, { provider: false });
      const after = await replies.test(user, ask, { provider: false, asApproved: row.id });
      const used = knowledgeUsed(after);
      const uses = used.some(x => x.id === row.id);
      const offered = (after.context?.knowledge || []).some(k => k.id === row.id);
      const other = used.find(x => x.id !== row.id && x.question);
      // La respuesta aprobada con la que contesta hoy (si es una): al aprobar el borrador, ésta dejaría de salir.
      const replaced = knowledgeUsed(today).find(x => x.id !== row.id && x.question);
      const kind = incomplete(row.answer)
        ? 'incomplete'
        : uses
          ? 'uses'
          : after.providerSkipped
            ? offered
              ? 'ai_with'
              : 'ai_without'
            : other
              ? 'other'
              : 'engine';
      return {
        question: text,
        course: row.course_title || null,
        today: side(today),
        after: side(after),
        same: today.reply === after.reply && Boolean(today.handoff) === Boolean(after.handoff),
        verdict: {
          kind,
          winner: kind === 'other' ? cut(other.question, 140) : null,
          replaces: kind === 'uses' && replaced ? cut(replaced.question, 140) : null,
        },
      };
    }

    // ---- «Corregir ahora con IA»: la IA del CRM propone otra versión de una respuesta en borrador siguiendo lo que
    // pide la persona. Proponer NO guarda nada (la propuesta vive en memoria, a nombre de quien la pidió); la persona la
    // ve con su «Antes / Ahora» y, si la usa, el borrador se corrige en su lugar y sigue esperando su aprobación.
    const fixes = new Map(); // token → { userId, id, brandId, revision, note, answer, model, at }
    const forget = () => {
      const limit = now() - FIX_TTL;
      for (const [token, f] of fixes) if (f.at < limit) fixes.delete(token);
      while (fixes.size > FIX_KEEP) fixes.delete(fixes.keys().next().value);
    };
    // El borrador, sólo para quien lo ve en su bandeja y lo puede aprobar; y en la revisión que la persona leyó.
    const draftFor = (user, id, expectedRevision) => {
      const row = user.role === 'admin' ? repo.knowledgeDraft(id) : null;
      if (!row || !brandsOf(user).includes(row.brand_id))
        throw fail(404, 'Eso ya no está pendiente.', { code: 'not_found' });
      if (Number(expectedRevision) !== row.revision)
        throw fail(409, 'Esta respuesta cambió mientras la veías: vuelve a abrirla.', { code: 'stale' });
      return row;
    };
    async function suggestFix(user, id, input) {
      host.rate('por-aprobar.fix:' + user.id, FIXES_PER_MINUTE);
      const note = cleanNote(input?.note);
      if (!note) throw fail(400, 'Escribe primero qué quieres cambiar.', { field: 'note' });
      if (note.length > NOTE_MAX) throw fail(400, `La nota admite hasta ${NOTE_MAX} caracteres.`, { field: 'note' });
      const row = draftFor(user, id, input?.expectedRevision);
      if (!aiReady()) return { suggestion: null, detail: 'La IA del CRM no está activa aquí.' };
      forget();
      // «Otra versión»: la propuesta anterior de esta misma persona y respuesta, para pedir una distinta.
      const again = typeof input?.again === 'string' ? fixes.get(input.again) : null;
      const previous = again && again.userId === user.id && again.id === id ? again.answer : '';
      // Llamada de red FUERA de cualquier transacción (regla del proyecto). act() respeta el tope mensual y lo registra.
      let r;
      try {
        r = await ai().act({
          system: buildSystem({ brandName: repo.brandName(row.brand_id) }),
          messages: [
            { role: 'user', content: buildUser({ question: row.question, answer: row.answer, note, previous }) },
          ],
          maxTokens: FIX_MAX_TOKENS,
          kind: 'por-aprobar-fix',
        });
      } catch (e) {
        console.error('por-aprobar: la IA no pudo corregir', e?.name || 'Error');
        return { suggestion: null, detail: 'La IA no respondió. Inténtalo otra vez en un momento.' };
      }
      if (!r?.text)
        return { suggestion: null, detail: r?.reason || 'La IA no dejó una respuesta.', budget: Boolean(r?.budget) };
      const answer = cleanAnswer(r.text);
      const problem = problemOf(answer, row.answer);
      if (problem) return { suggestion: null, detail: problem + ' Inténtalo otra vez o cambia el pedido.' };
      if (previous && input.again) fixes.delete(input.again);
      const token = randomUUID();
      fixes.set(token, {
        userId: user.id,
        id,
        brandId: row.brand_id,
        revision: row.revision,
        note,
        answer,
        model: r.model,
        at: now(),
      });
      audit(user, 'por_aprobar.ai_fix', id);
      return { suggestion: { token, answer, note, revision: row.revision, model: r.model || null } };
    }
    async function applyFix(user, id, input) {
      host.rate('por-aprobar.fix-apply:' + user.id, NOTES_PER_MINUTE);
      forget();
      const fix = typeof input?.token === 'string' ? fixes.get(input.token) : null;
      if (!fix || fix.userId !== user.id || fix.id !== id)
        throw fail(404, 'Esa propuesta ya no está: pídela otra vez.', { code: 'not_found' });
      const row = draftFor(user, id, fix.revision);
      // Cómo se ve hoy, para el «Antes / Ahora» de la nota (la misma vista de la bandeja).
      const item = (await collect(user)).items.find(i => i.kind === 'knowledge' && i.id === id);
      if (!item?.canDecide) throw fail(404, 'Eso ya no está pendiente.', { code: 'not_found' });
      fixes.delete(input.token); // una propuesta se usa una sola vez
      // Primero la corrección (con las reglas de siempre del conocimiento y la revisión que la persona vio)…
      const saved = host.services.replies.reviseDraft(user, row.brand_id, {
        entradaId: id,
        revision: fix.revision,
        answer: fix.answer,
      });
      // …y después la nota con lo que se pidió, sellada con la revisión anterior: así la tarjeta enseña qué cambió.
      const t = now();
      try {
        host.transaction(db, () => {
          repo.closeOpenNotesOf(t, user.id, row.brand_id, 'knowledge', id);
          repo.insertNote(
            randomUUID(),
            row.brand_id,
            'knowledge',
            id,
            cut(item.title, 200),
            fix.note,
            String(fix.revision),
            user.id,
            t,
            null,
            beforeOf(item),
          );
        });
      } catch (e) {
        console.error('por-aprobar: la corrección quedó, pero no su nota', e?.message);
      }
      audit(user, 'por_aprobar.ai_fix_apply', id);
      emit(row.brand_id);
      return { ok: true, revision: saved.revision };
    }

    async function handle(req, res, path, user, url) {
      if (!path.startsWith('/api/por-aprobar')) return false;
      // Sólo personas: una petición con llave o ficha, o una del conector en el mismo proceso, no entra.
      if (req.headers?.authorization || fromConnector(req))
        throw fail(403, 'La bandeja «Por aprobar» sólo la usa una persona desde el CRM.', { code: 'session_required' });
      host.requireStaff(user);
      if (path === '/api/por-aprobar' && req.method === 'GET') {
        host.rate('por-aprobar.read:' + user.id, READS_PER_MINUTE);
        const brand = url?.searchParams.get('brand') || '';
        json(res, 200, await collect(user, brand && brand !== 'all' ? brand : null));
        return true;
      }
      if (path === '/api/por-aprobar/count' && req.method === 'GET') {
        host.rate('por-aprobar.count:' + user.id, COUNTS_PER_MINUTE);
        json(res, 200, count(user));
        return true;
      }
      if (path === '/api/por-aprobar/notes' && req.method === 'POST') {
        const out = await addNote(user, await body(req));
        json(res, out.duplicate ? 200 : 201, out);
        return true;
      }
      const m = path.match(new RegExp(`^/api/por-aprobar/notes/${UUID}/close$`));
      if (m && req.method === 'POST') {
        json(res, 200, await closeNote(user, m[1]));
        return true;
      }
      const t = path.match(new RegExp(`^/api/por-aprobar/knowledge/${UUID}/try$`));
      if (t && req.method === 'POST') {
        json(res, 200, await tryKnowledge(user, t[1], await body(req)));
        return true;
      }
      const f = path.match(new RegExp(`^/api/por-aprobar/knowledge/${UUID}/fix(/apply)?$`));
      if (f && req.method === 'POST') {
        const input = await body(req);
        json(res, 200, f[2] ? await applyFix(user, f[1], input) : await suggestFix(user, f[1], input));
        return true;
      }
      throw fail(404, 'Ruta de «Por aprobar» no encontrada.', { code: 'not_found' });
    }

    return {
      handle,
      collect,
      count,
      addNote,
      closeNote,
      tryKnowledge,
      suggestFix,
      applyFix,
      forConnector,
      tick,
      watch,
    };
  },
};

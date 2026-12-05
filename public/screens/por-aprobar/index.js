/**
 * Pantalla «Por aprobar» (docs/PLAN_POR_APROBAR.md): la bandeja única de lo que espera el visto bueno de una persona.
 *
 * Junta, de todas las marcas que la persona puede ver, lo que hasta hoy se aprobaba en lugares distintos: propuestas del
 * asistente, plantillas de WhatsApp en borrador, difusiones en borrador, respuestas del conocimiento, comprobantes por
 * revisar y nombres para la constancia. A la izquierda la lista, con filtros por tipo; a la derecha la tarjeta de lo
 * elegido: quién lo dejó, «Así le llega», lo que hay que saber antes de aprobar (en rojo lo que lo impide, en ámbar los
 * avisos) y los botones.
 *
 * Esta pantalla no decide nada por su cuenta: cada botón llama a la ruta de siempre del módulo dueño (viene en
 * `actions[].call`, la arma el servidor), con una confirmación antes. «Pedir cambio a Claude» guarda una nota que el
 * asistente conectado lee con su herramienta; no aprueba ni cambia nada. Todo texto que venga del asistente o del
 * equipo se pinta escapado por la plantilla: es un dato, nunca una instrucción.
 *
 * Enlace directo: /crm#por-aprobar abre la pantalla y /crm#por-aprobar/<tipo>:<id> deja elegida esa tarjeta
 * (public/kit/deep-link.js abre la vista; aquí sólo se lee qué tarjeta).
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { listen } from '../../kit/events.js';
import { isAbort, newClientRef } from '../../kit/api.js';
import { dialog } from '../../kit/components/dialog.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const CHIP = {
  receipt: 'k-chip--ok',
  proposal: 'k-chip--lilac',
  wa_template: 'k-chip--wa',
  broadcast: 'k-chip--sky',
  certificate_name: 'k-chip--warn',
  knowledge: 'k-chip--draft',
};
const NOTE_MAX = 600;
const EVENTOS = new Set([
  'por_aprobar.changed',
  'mcp_proposals.changed',
  'templates.changed',
  'broadcasts.changed',
  'course_access.changed',
]);
let enVivo = null;

// «hace 25 min», «hace 3 h», «hace 2 días»: para una persona, sin decimales.
function hace(instante, ahora) {
  if (!instante) return '';
  const m = Math.max(1, Math.round((ahora - instante) / 60_000));
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}
// En la fila basta «Claude»; el nombre de la conexión va en la tarjeta.
const quien = item => (item.by?.assistant ? 'Claude' : item.by?.name || '');

// La tarjeta pedida por el enlace: «#por-aprobar/wa_template:<id>» → «wa_template:<id>».
function pedidaPorEnlace() {
  const m = /^#por-aprobar\/([a-z_]{3,30}:[A-Za-z0-9-]{1,64})$/.exec(globalThis.location?.hash || '');
  return m ? m[1] : null;
}

function fila(item, { elegida, variasMarcas, kinds, ahora }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  return html`<li data-key="${item.key}">
    <button type="button" class="pa-fila" data-do="elegir" data-id="${item.key}" ${attrs({ 'aria-current': elegida ? 'true' : null })}>
      <span class="pa-fila__fichas">
        <span class="k-chip ${CHIP[item.kind] || ''}">${tipo}</span>
        ${when(variasMarcas, () => html`<span class="k-chip k-chip--draft">${item.brandName}</span>`)}
        ${when(item.problems.length, () => html`<span class="k-chip k-chip--bad">Le falta algo</span>`)}
        ${when(item.note, () => html`<span class="k-chip k-chip--accent">Con nota</span>`)}
      </span>
      <span class="pa-fila__titulo">${item.title}</span>
      <span class="pa-fila__pie">${[quien(item), hace(item.updatedAt, ahora)].filter(Boolean).join(' · ')}</span>
    </button>
  </li>`;
}

function vistaPrevia(item) {
  const p = item.preview;
  if (!p && !item.image) return '';
  return html`<section class="pa-bloque" aria-label="${p?.title || 'Vista previa'}">
    <p class="pa-rotulo">${p?.title || 'Vista previa'}</p>
    <div class="pa-globo">
      ${when(item.image, () => html`<img class="pa-globo__imagen" src="${item.image.url}" alt="${item.image.alt || ''}" />`)}
      ${(p?.blocks || []).map(
        b =>
          html`<div class="pa-globo__parte">
            ${when(b.label, () => html`<span class="pa-globo__rotulo">${b.label}</span>`)}
            <p class="pa-globo__texto">${b.text}</p>
          </div>`,
      )}
      ${when(
        p?.buttons?.length,
        () =>
          html`<div class="pa-globo__botones">${p.buttons.map(t => html`<span class="pa-globo__boton">${t}</span>`)}</div>`,
      )}
    </div>
    ${when(p?.more, () => html`<p class="k-hint">Y ${p.more} más: se ven completos en su pantalla de siempre.</p>`)}
    ${when(p?.note, () => html`<p class="k-hint">${p.note}</p>`)}
  </section>`;
}

function avisos(item) {
  return html`${when(
    item.problems.length,
    () =>
      html`<div class="k-notice k-notice--bad pa-aviso" role="group" aria-label="Lo que impide aprobarlo">
        <ul class="pa-lista">
          ${item.problems.map(t => html`<li>${t}</li>`)}
        </ul>
      </div>`,
  )}
  ${when(
    item.warnings.length,
    () =>
      html`<div class="k-notice k-notice--warn pa-aviso" role="group" aria-label="Avisos antes de aprobar">
        <ul class="pa-lista">
          ${item.warnings.map(t => html`<li>${t}</li>`)}
        </ul>
      </div>`,
  )}
  ${when(
    item.ok.length,
    () =>
      html`<div class="k-notice k-notice--ok pa-aviso" role="group" aria-label="En orden">
        <ul class="pa-lista">
          ${item.ok.map(t => html`<li>${t}</li>`)}
        </ul>
      </div>`,
  )}`;
}

function notaDelEquipo(item, ocupado) {
  const n = item.note;
  if (!n) return '';
  return html`<section class="pa-nota" aria-label="Nota para Claude">
    <p class="pa-rotulo">Nota para Claude · ${n.mine ? 'tuya' : n.author}</p>
    <p class="pa-nota__texto">${n.text}</p>
    <p class="k-hint">
      ${
        n.changedAfter
          ? 'Esto cambió después de la nota: revísalo de nuevo.'
          : 'Claude la lee la próxima vez que trabaje en esta marca. Mientras, esto no cambia.'
      }
    </p>
    ${when(
      n.canClose,
      () =>
        html`<div class="k-actions">
          <button type="button" class="k-btn k-btn--ghost" data-do="quitar-nota" data-id="${n.id}" ${attrs({ disabled: ocupado })}>
            Quitar la nota
          </button>
        </div>`,
    )}
  </section>`;
}

function detalle(item, { kinds, ahora, ocupado, notaAbierta, borrador, uid }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  const campo = uid('nota');
  return html`<article class="k-card pa-detalle__tarjeta" data-key="${item.key}">
    <button type="button" class="k-btn k-btn--ghost pa-volver" data-do="volver">← Volver a la lista</button>
    <header class="pa-cabeza">
      <div class="pa-fila__fichas">
        <span class="k-chip ${CHIP[item.kind] || ''}">${tipo}</span>
        <span class="k-chip k-chip--draft">${item.brandName}</span>
      </div>
      <h2 class="pa-titulo">${item.title}</h2>
      <p class="k-hint">
        ${item.by?.assistant ? `Lo dejó Claude (conexión «${item.by.name}»)` : item.by?.name ? `De ${item.by.name}` : ''}
        ${item.updatedAt ? ` · ${hace(item.updatedAt, ahora)}` : ''}
      </p>
    </header>
    ${when(item.summary, () => html`<p class="pa-resumen">${item.summary}</p>`)}
    ${when(
      item.facts.length,
      () =>
        html`<dl class="pa-datos">
          ${item.facts.map(
            f =>
              html`<div class="k-piece">
                <dt class="k-piece__label">${f.label}</dt>
                <dd class="k-piece__value pa-dato">${f.value}</dd>
              </div>`,
          )}
        </dl>`,
    )}
    ${vistaPrevia(item)}
    ${when(
      item.assistantNote,
      () =>
        html`<section class="pa-bloque" aria-label="Nota escrita por el asistente">
          <p class="pa-rotulo">Nota escrita por el asistente</p>
          <p class="pa-texto">${item.assistantNote}</p>
        </section>`,
    )}
    ${avisos(item)} ${notaDelEquipo(item, ocupado)}
    ${when(!item.canDecide && item.cannotWhy, () => html`<p class="k-hint">${item.cannotWhy}</p>`)}
    <div class="k-actions pa-acciones">
      ${item.actions.map(
        a =>
          html`<button
            type="button"
            class="k-btn ${a.tone === 'primary' ? 'k-btn--primary' : a.tone === 'danger' ? 'k-btn--danger' : ''}"
            data-do="accion"
            data-id="${a.id}"
            ${attrs({ disabled: ocupado, title: a.disabled || null })}
          >
            ${a.label}
          </button>`,
      )}
      ${when(
        item.noteable && !notaAbierta,
        () =>
          html`<button type="button" class="k-btn" data-do="abrir-nota" ${attrs({ disabled: ocupado })}>
            ${item.note ? 'Cambiar la nota para Claude' : 'Pedir cambio a Claude'}
          </button>`,
      )}
    </div>
    ${when(
      item.noteable && notaAbierta,
      () =>
        html`<form class="pa-form k-stack" data-form="nota" novalidate>
          <div class="k-field">
            <label class="k-label" for="${campo}">¿Qué quieres que Claude cambie?</label>
            <textarea class="k-input pa-form__texto" id="${campo}" name="nota" rows="3" maxlength="${NOTE_MAX}" placeholder="Por ejemplo: hazla más corta y quita el pie.">
${borrador}</textarea
            >
            <p class="k-hint">No aprueba ni cambia nada: Claude la lee cuando le pidas seguir con esta marca.</p>
          </div>
          <div class="k-actions">
            <button type="submit" class="k-btn k-btn--primary" ${attrs({ disabled: ocupado })}>Guardar la nota</button>
            <button type="button" class="k-btn k-btn--ghost" data-do="cerrar-nota">Cancelar</button>
          </div>
        </form>`,
    )}
    ${when(
      item.screen,
      () =>
        html`<p class="pa-enlace">
          <button type="button" class="k-link" data-do="ir" data-target="${item.screen.view}">
            Abrir en su pantalla de siempre: ${item.screen.label}
          </button>
        </p>`,
    )}
  </article>`;
}

export default {
  mount(root, ctx) {
    const api = ctx.api;
    const keep = ctx.keep;
    let montado = true;
    let datos = null;
    let ocupado = false;
    let filtro = keep.get('filtro') || 'all';
    let elegida = pedidaPorEnlace() || keep.get('elegida') || null;
    // En celular la tarjeta ocupa la pantalla: sólo se muestra cuando la persona tocó una fila (o llegó por un enlace).
    let abierta = Boolean(pedidaPorEnlace());
    // El enlace ya se leyó: se quita de la dirección para que recargar la página no vuelva a traer aquí.
    if ((globalThis.location?.hash || '').startsWith('#por-aprobar'))
      globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
    let notaAbierta = false;
    let refNota = null;
    const borradores = keep.get('borradores') || keep.set('borradores', new Map()).get('borradores');
    const marca = ctx.brand && ctx.brand !== 'all' ? ctx.brand : '';

    render(
      root,
      html`<section class="k-page pa">
        <header class="k-head">
          <div>
            <span class="k-eyebrow">Atención</span>
            <p class="k-lead">
              Todo lo que espera tu visto bueno, en un solo lugar: lo que dejó Claude y lo que mandaron los clientes.
            </p>
          </div>
        </header>
        <div data-cuerpo>${loading('Buscando lo pendiente…')}</div>
      </section>`,
    );
    const cuerpo = root.querySelector('[data-cuerpo]');

    const visibles = () => (filtro === 'all' ? datos.items : datos.items.filter(i => i.kind === filtro));
    const actual = () => datos?.items.find(i => i.key === elegida) || null;

    function pintar() {
      const { items, counts, kinds, brands } = datos;
      if (!items.length) {
        render(
          cuerpo,
          html`<div class="k-card">
            ${empty({
              title: 'No hay nada esperando tu visto bueno',
              text: 'Aquí aparece lo que Claude deja listo (propuestas, plantillas, difusiones y respuestas) y lo que mandan los clientes (comprobantes y nombres para su constancia).',
            })}
          </div>`,
        );
        return;
      }
      if (filtro !== 'all' && !counts[filtro]) filtro = 'all';
      const lista = visibles();
      if (!lista.some(i => i.key === elegida)) elegida = lista[0]?.key || null;
      keep.set('filtro', filtro);
      keep.set('elegida', elegida);
      const item = actual();
      const variasMarcas = !marca && brands.length > 1;
      const ahora = datos.now || Date.now();
      const pestana = (id, label, n) =>
        html`<button type="button" class="k-tab" role="tab" data-do="filtrar" data-id="${id}" aria-selected="${filtro === id ? 'true' : 'false'}">
          ${label} <span class="k-tab__count">${n}</span>
        </button>`;
      render(
        cuerpo,
        html`<div class="k-stack">
          <div class="k-tabs" role="tablist" aria-label="Filtrar por tipo">
            ${pestana('all', 'Todo', counts.all)} ${kinds.filter(k => counts[k.id]).map(k => pestana(k.id, k.plural, counts[k.id]))}
          </div>
          ${when(
            datos.truncated?.length,
            () =>
              html`<p class="k-hint">Hay más de las que caben aquí: se muestran las más recientes de cada tipo.</p>`,
          )}
          <div class="pa-cols" data-abierta="${abierta && item ? 'si' : 'no'}">
            <ul class="pa-lista-filas" aria-label="Pendientes">
              ${lista.map(i => fila(i, { elegida: i.key === elegida, variasMarcas, kinds, ahora }))}
            </ul>
            <div class="pa-detalle">
              ${when(item, () =>
                detalle(item, {
                  kinds,
                  ahora,
                  ocupado,
                  notaAbierta,
                  borrador: borradores.get(item.key) || '',
                  uid: ctx.uid,
                }),
              )}
            </div>
          </div>
        </div>`,
      );
    }

    async function cargar() {
      try {
        datos = await api.get('/api/por-aprobar', marca ? { brand: marca } : undefined);
      } catch (error) {
        if (montado && !isAbort(error))
          render(cuerpo, failure({ title: 'No se pudo cargar lo pendiente', error, retry: 'reintentar' }));
        return;
      }
      if (montado) pintar();
    }

    // Lo que sigue en la lista después de decidir una: la persona no vuelve arriba.
    function siguiente(key) {
      const lista = visibles();
      const i = lista.findIndex(x => x.key === key);
      return lista[i + 1]?.key || lista[i - 1]?.key || null;
    }

    async function ejecutar(accionId) {
      const item = actual();
      const a = item?.actions.find(x => x.id === accionId);
      if (!a || ocupado) return;
      if (a.open) return ctx.go(a.open);
      if (a.chat) return ctx.openConversation(a.chat);
      if (a.disabled) return ctx.toast(a.disabled);
      const eleccion = await dialog({
        title: a.confirm?.title || a.label,
        content: html`<p class="pa-confirma__que">${item.title}</p>
          <p>${a.confirm?.text || ''}</p>
          ${when(
            a.tone !== 'danger' && item.warnings.length,
            () =>
              html`<ul class="pa-lista pa-confirma__avisos">
                ${item.warnings.map(t => html`<li>${t}</li>`)}
              </ul>`,
          )}
          <p class="k-hint">Queda a tu nombre.</p>`,
        actions: [
          { id: 'no', label: 'Cancelar', autofocus: a.tone === 'danger' },
          {
            id: 'si',
            label: a.confirm?.yes || a.label,
            primary: a.tone !== 'danger',
            danger: a.tone === 'danger',
            autofocus: a.tone !== 'danger',
          },
        ],
      });
      if (eleccion !== 'si' || !montado) return;
      const despues = siguiente(item.key);
      ocupado = true;
      pintar();
      try {
        await api(a.call.path, { method: a.call.method || 'POST', body: a.call.body ?? {} });
        ctx.toast(a.done || 'Listo.');
        elegida = despues;
        notaAbierta = false;
        abierta = false;
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    async function guardarNota(form) {
      const item = actual();
      if (!item || ocupado) return;
      const texto = String(new FormData(form).get('nota') || '').trim();
      if (!texto) return ctx.toast('Escribe primero qué quieres cambiar.');
      ocupado = true;
      borradores.set(item.key, texto);
      pintar();
      try {
        await api.post('/api/por-aprobar/notes', { kind: item.kind, id: item.id, note: texto, clientRef: refNota });
        borradores.delete(item.key);
        notaAbierta = false;
        refNota = null;
        ctx.toast('Nota guardada. Claude la verá cuando le pidas seguir con esta marca.');
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    async function quitarNota(id) {
      if (ocupado) return;
      ocupado = true;
      pintar();
      try {
        await api.post(`/api/por-aprobar/notes/${id}/close`, {});
        ctx.toast('Nota quitada.');
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    ctx.onUnmount(
      listen(
        root,
        {
          click: {
            reintentar: cargar,
            filtrar: (_evento, boton) => {
              filtro = boton.dataset.id;
              notaAbierta = false;
              abierta = false;
              pintar();
            },
            elegir: (_evento, boton) => {
              elegida = boton.dataset.id;
              notaAbierta = false;
              abierta = true;
              pintar();
              // En celular la tarjeta sustituye a la lista: que empiece arriba.
              root.querySelector('.pa-detalle')?.scrollIntoView({ block: 'nearest' });
            },
            volver: () => {
              abierta = false;
              pintar();
            },
            accion: (_evento, boton) => ejecutar(boton.dataset.id),
            'abrir-nota': () => {
              notaAbierta = true;
              refNota = newClientRef();
              pintar();
              root.querySelector('.pa-form__texto')?.focus();
            },
            'cerrar-nota': () => {
              notaAbierta = false;
              pintar();
            },
            'quitar-nota': (_evento, boton) => quitarNota(boton.dataset.id),
            ir: (_evento, boton) => ctx.go(boton.dataset.target),
          },
        },
        { onError: error => ctx.toast(error.message) },
      ),
    );
    // El formulario de la nota: se envía con su botón o con Enter desde un control; el borrador sobrevive a un repintado.
    const alEnviar = evento => {
      const form = evento.target.closest?.('[data-form="nota"]');
      if (!form) return;
      evento.preventDefault();
      guardarNota(form).catch(error => ctx.toast(error.message));
    };
    const alEscribir = evento => {
      if (evento.target.matches?.('.pa-form__texto') && elegida) borradores.set(elegida, evento.target.value);
    };
    root.addEventListener('submit', alEnviar);
    root.addEventListener('input', alEscribir);
    ctx.onUnmount(() => {
      root.removeEventListener('submit', alEnviar);
      root.removeEventListener('input', alEscribir);
    });

    // Otro enlace directo con la pantalla ya abierta (la persona tocó un segundo enlace de Claude): se elige esa tarjeta.
    const limpiarEnlace = () => {
      if ((globalThis.location?.hash || '').startsWith('#por-aprobar'))
        globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
    };
    const alCambiarEnlace = () => {
      const pedida = pedidaPorEnlace();
      limpiarEnlace();
      if (!pedida || !datos) return;
      filtro = 'all';
      elegida = pedida;
      abierta = true;
      notaAbierta = false;
      pintar();
    };

    let espera = null;
    enVivo = {
      enlace: alCambiarEnlace,
      recargar() {
        // Varios avisos seguidos (un lote de Claude) piden la lista una sola vez; y nunca mientras se decide algo.
        clearTimeout(espera);
        espera = setTimeout(() => {
          if (montado && !ocupado && !notaAbierta) cargar();
        }, 400);
      },
    };
    ctx.onUnmount(() => {
      montado = false;
      clearTimeout(espera);
      enVivo = null;
    });
    cargar();
  },
  /** Algo se propuso, se decidió o cambió en otra pestaña: se vuelve a pedir la lista. */
  onEvent(evento) {
    // El kit avisa cuando la dirección cambia a otro enlace de esta pantalla (public/kit/nav-extras.js).
    if (evento?.type === 'kit.link' && evento.data?.screen === 'por-aprobar') return enVivo?.enlace();
    if (EVENTOS.has(evento?.type) && enVivo) enVivo.recargar();
  },
};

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
import { attrs, html, icon, render, when } from '../../kit/html.js';
import { listen } from '../../kit/events.js';
import { isAbort, newClientRef } from '../../kit/api.js';
import { dialog } from '../../kit/components/dialog.js';
import { glyph } from '../../kit/glyphs.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

// Cada tipo lleva su color (el mismo en el filtro, en la fila y en la tarjeta) y su icono: se reconoce sin leer.
const TIPO = {
  receipt: { tono: 'butter', icono: 'receipt' },
  proposal: { tono: 'peach', icono: 'sparkles' },
  wa_template: { tono: 'mint', icono: 'file-text' },
  broadcast: { tono: 'sky', icono: 'megaphone' },
  certificate_name: { tono: 'rose', icono: 'award' },
  knowledge: { tono: 'lilac', icono: 'book-open' },
};
const tonoDe = kind => TIPO[kind]?.tono || 'soft';
// Las partes de un mensaje que se pintan distinto (el servidor las rotula así): el encabezado pesa, el pie se apaga.
const PARTE = { Encabezado: 'encabezado', Pie: 'pie' };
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
// Lista para decidir: nada lo impide y a esta persona le toca. «Le falta algo»: tiene algo en rojo.
const estaLista = item => !item.problems.length && item.canDecide;
const falta = item => item.problems.length > 0;

// La tarjeta pedida por el enlace: «#por-aprobar/wa_template:<id>» → «wa_template:<id>».
function pedidaPorEnlace() {
  const m = /^#por-aprobar\/([a-z_]{3,30}:[A-Za-z0-9-]{1,64})$/.exec(globalThis.location?.hash || '');
  return m ? m[1] : null;
}

function fila(item, { elegida, variasMarcas, kinds, ahora }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  const icono = TIPO[item.kind]?.icono;
  return html`<li data-key="${item.key}">
    <button
      type="button"
      class="pa-fila"
      data-do="elegir"
      data-id="${item.key}"
      data-tono="${tonoDe(item.kind)}"
      ${attrs({ 'aria-current': elegida ? 'true' : null })}
    >
      <span class="pa-sello">${when(icono, () => icon(icono))}</span>
      <span class="pa-fila__texto">
        <span class="pa-fila__arriba">
          <span class="pa-fila__tipo">${variasMarcas ? `${tipo} · ${item.brandName}` : tipo}</span>
          <span class="pa-fila__hace">${hace(item.updatedAt, ahora)}</span>
        </span>
        <span class="pa-fila__titulo">${item.title}</span>
        <span class="pa-fila__pie">
          ${when(quien(item), () => html`<span class="pa-fila__quien">${quien(item)}</span>`)}
          ${when(falta(item), () => html`<span class="k-chip k-chip--bad">Le falta algo</span>`)}
          ${when(item.note, () => html`<span class="k-chip k-chip--accent">Con nota</span>`)}
          ${when(item.note?.changedAfter, () => html`<span class="k-chip k-chip--ok">Ya cambió</span>`)}
        </span>
      </span>
    </button>
  </li>`;
}

// «Así le llega»: el mensaje como lo verá la persona, sobre el color de su tipo. No imita a ningún servicio.
function muestra(item) {
  const p = item.preview;
  if (!p && !item.image) {
    // Sin mensaje que enseñar (un comprobante, un nombre): lo que hay que decidir, en grande.
    return html`<section class="pa-muestra pa-muestra--datos" aria-label="De qué se trata">
      <p class="pa-rotulo">De qué se trata</p>
      ${when(item.summary, () => html`<p class="pa-muestra__resumen">${item.summary}</p>`)}
      ${when(item.facts.length, () => fichaDatos(item.facts, 'pa-datos pa-datos--grande'))}
    </section>`;
  }
  return html`<section class="pa-muestra" aria-label="${p?.title || 'Vista previa'}">
    <p class="pa-rotulo">${p?.title || 'Vista previa'}</p>
    <div class="pa-globo">
      ${when(item.image, () => html`<img class="pa-globo__imagen" src="${item.image.url}" alt="${item.image.alt || ''}" />`)}
      ${(p?.blocks || []).map(
        b =>
          html`<div class="pa-globo__parte" data-parte="${PARTE[b.label] || ''}">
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
    ${when(p?.more, () => html`<p class="pa-muestra__pie">Y ${p.more} más: se ven completos en su pantalla de siempre.</p>`)}
    ${when(p?.note, () => html`<p class="pa-muestra__pie">${p.note}</p>`)}
  </section>`;
}

function fichaDatos(facts, clase = 'pa-datos') {
  return html`<dl class="${clase}">
    ${facts.map(
      f =>
        html`<div class="pa-dato">
          <dt class="pa-dato__rotulo">${f.label}</dt>
          <dd class="pa-dato__valor">${f.value}</dd>
        </div>`,
    )}
  </dl>`;
}

function avisos(item) {
  if (!item.problems.length && !item.warnings.length && !item.ok.length) return '';
  const grupo = (textos, clase, nombre) =>
    when(
      textos.length,
      () =>
        html`<div class="k-notice ${clase} pa-aviso" role="group" aria-label="${nombre}">
          <ul class="pa-lista">
            ${textos.map(t => html`<li>${t}</li>`)}
          </ul>
        </div>`,
    );
  return html`<section class="pa-bloque" aria-label="Antes de decidir">
    <p class="pa-rotulo">Antes de decidir</p>
    ${grupo(item.problems, 'k-notice--bad', 'Lo que impide aprobarlo')}
    ${grupo(item.warnings, 'k-notice--warn', 'Avisos antes de aprobar')} ${grupo(item.ok, 'k-notice--ok', 'En orden')}
  </section>`;
}

function notaDelEquipo(item, ocupado) {
  const n = item.note;
  if (!n) return '';
  return html`<section class="pa-nota" aria-label="Nota para Claude">
    <p class="pa-rotulo">Nota para Claude · ${n.mine ? 'tuya' : n.author}</p>
    <p class="pa-nota__texto">${n.text}</p>
    <p class="pa-nota__estado">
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
          <button type="button" class="k-btn" data-do="quitar-nota" data-id="${n.id}" ${attrs({ disabled: ocupado })}>
            Quitar la nota
          </button>
        </div>`,
    )}
  </section>`;
}

function detalle(item, { kinds, ahora, ocupado, notaAbierta, borrador, uid, posicion, total }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  const campo = uid('nota');
  // Lo que hace el botón principal, dicho antes de tocarlo: el mismo texto de su confirmación (lo arma el servidor).
  const principal = item.actions.find(a => a.tone === 'primary' && a.call && a.confirm?.text);
  const efecto = principal && !principal.disabled ? principal.confirm.text : '';
  const conMuestra = Boolean(item.preview || item.image);
  return html`<article class="pa-detalle__tarjeta" data-key="${item.key}" data-tono="${tonoDe(item.kind)}">
    <header class="pa-banda">
      <div class="pa-banda__fila">
        <button type="button" class="pa-banda__btn pa-volver" data-do="volver">${glyph('chevron-left')} Lista</button>
        <span class="k-chip k-chip--accent">${tipo}</span>
        <span class="k-chip pa-banda__marca">${item.brandName}</span>
        <span class="pa-paso">
          <button
            type="button"
            class="pa-banda__btn pa-banda__btn--icono"
            data-do="anterior"
            aria-label="Anterior"
            ${attrs({ disabled: posicion <= 1 })}
          >
            ${glyph('chevron-left')}
          </button>
          <span class="pa-paso__n" aria-live="polite">${posicion} de ${total}</span>
          <button
            type="button"
            class="pa-banda__btn pa-banda__btn--icono"
            data-do="siguiente"
            aria-label="Siguiente"
            ${attrs({ disabled: posicion >= total })}
          >
            ${glyph('chevron-right')}
          </button>
        </span>
      </div>
      <h2 class="pa-titulo">${item.title}</h2>
      <p class="pa-banda__quien">
        ${item.by?.assistant ? `Lo dejó Claude (conexión «${item.by.name}»)` : item.by?.name ? `De ${item.by.name}` : ''}
        ${item.updatedAt ? ` · ${hace(item.updatedAt, ahora)}` : ''}
      </p>
    </header>
    <div class="pa-cuerpo">
      ${muestra(item)}
      <div class="pa-lado">
        ${when(
          conMuestra && item.summary && item.summary !== efecto,
          () =>
            html`<section class="pa-bloque" aria-label="Qué es">
              <p class="pa-rotulo">Qué es</p>
              <p class="pa-resumen">${item.summary}</p>
            </section>`,
        )}
        ${when(conMuestra && item.facts.length, () => fichaDatos(item.facts))}
        ${when(
          item.assistantNote,
          () =>
            html`<section class="pa-bloque" aria-label="Nota escrita por el asistente">
              <p class="pa-rotulo">Nota escrita por el asistente</p>
              <p class="pa-texto">${item.assistantNote}</p>
            </section>`,
        )}
        ${avisos(item)}
        ${when(
          efecto,
          () =>
            html`<section class="pa-efecto" aria-label="Qué pasa al tocar el botón">
              <p class="pa-rotulo">Al tocar «${principal.label}»</p>
              <p class="pa-efecto__texto">${efecto}</p>
            </section>`,
        )}
        ${notaDelEquipo(item, ocupado)}
        ${when(!item.canDecide && item.cannotWhy, () => html`<p class="pa-porque">${item.cannotWhy}</p>`)}
        ${when(
          item.screen,
          () =>
            html`<button type="button" class="k-link pa-enlace pa-enlace--cuerpo" data-do="ir" data-target="${item.screen.view}">
              Abrir en su pantalla de siempre: ${item.screen.label}
            </button>`,
        )}
      </div>
    </div>
    <footer class="pa-pie">
      ${when(
        item.noteable && notaAbierta,
        () =>
          html`<form class="pa-form" data-form="nota" novalidate>
            <label class="k-label" for="${campo}">¿Qué quieres que Claude cambie?</label>
            <textarea class="k-input pa-form__texto" id="${campo}" name="nota" rows="3" maxlength="${NOTE_MAX}" placeholder="Por ejemplo: hazla más corta y quita el pie.">
${borrador}</textarea
            >
            <p class="k-hint">No aprueba ni cambia nada: Claude la lee cuando le pidas seguir con esta marca.</p>
            <div class="k-actions">
              <button type="submit" class="k-btn k-btn--primary" ${attrs({ disabled: ocupado })}>Guardar la nota</button>
              <button type="button" class="k-btn k-btn--ghost" data-do="cerrar-nota">Cancelar</button>
            </div>
          </form>`,
      )}
      <div class="pa-pie__fila" ${attrs({ hidden: Boolean(item.noteable && notaAbierta) })}>
        <div class="pa-pie__botones">
          ${item.actions.map(
            a =>
              html`<button
                type="button"
                class="k-btn ${a.tone === 'primary' ? 'k-btn--primary pa-pie__principal' : a.tone === 'danger' ? 'k-btn--danger' : ''}"
                data-do="accion"
                data-id="${a.id}"
                ${attrs({ disabled: ocupado, title: a.disabled || null, 'aria-disabled': a.disabled ? 'true' : null })}
              >
                ${a.label}
              </button>`,
          )}
          ${when(
            item.noteable && !notaAbierta,
            () =>
              html`<button type="button" class="k-btn pa-pie__claude" data-do="abrir-nota" ${attrs({ disabled: ocupado })}>
                ${item.note ? 'Cambiar la nota para Claude' : 'Pedir cambio a Claude'}
              </button>`,
          )}
        </div>
        ${when(
          item.screen,
          () =>
            html`<button type="button" class="k-link pa-enlace pa-enlace--pie" data-do="ir" data-target="${item.screen.view}">
              Abrir en su pantalla de siempre: ${item.screen.label}
            </button>`,
        )}
      </div>
    </footer>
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
    // Además del tipo: todas, sólo las listas para decidir o sólo las que tienen algo en rojo.
    let estado = keep.get('estado') || 'all';
    let elegida = pedidaPorEnlace() || keep.get('elegida') || null;
    // En celular la tarjeta ocupa la pantalla: sólo se muestra cuando la persona tocó una fila (o llegó por un enlace).
    let abierta = Boolean(pedidaPorEnlace());
    // Quien llega por un enlace a una tarjeta la ve aunque la última vez dejara un filtro puesto.
    if (abierta) {
      filtro = 'all';
      estado = 'all';
    }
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

    const deTipo = () => (filtro === 'all' ? datos.items : datos.items.filter(i => i.kind === filtro));
    const visibles = () =>
      estado === 'ready' ? deTipo().filter(estaLista) : estado === 'blocked' ? deTipo().filter(falta) : deTipo();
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
      const listas = deTipo().filter(estaLista).length;
      const faltan = deTipo().filter(falta).length;
      // El filtro por estado sólo tiene sentido si separa algo; si se quedó sin nada, vuelve a «Todas».
      const conEstado = listas > 0 && faltan > 0;
      if (!conEstado || !visibles().length) estado = 'all';
      const lista = visibles();
      if (!lista.some(i => i.key === elegida)) elegida = lista[0]?.key || null;
      keep.set('filtro', filtro);
      keep.set('estado', estado);
      keep.set('elegida', elegida);
      const item = actual();
      const variasMarcas = !marca && brands.length > 1;
      const ahora = datos.now || Date.now();
      const pestana = (id, label, n) =>
        html`<button type="button" class="k-tab" role="tab" data-do="filtrar" data-id="${id}" aria-selected="${filtro === id ? 'true' : 'false'}">
          ${when(id !== 'all', () => html`<span class="pa-punto" data-tono="${tonoDe(id)}"></span>`)} ${label}
          <span class="k-tab__count">${n}</span>
        </button>`;
      const porEstado = (id, label, n) =>
        html`<button type="button" class="pa-estado__btn" data-do="estado" data-id="${id}" aria-pressed="${estado === id ? 'true' : 'false'}">
          ${label}${when(n !== null, () => html` <span class="pa-estado__n">${n}</span>`)}
        </button>`;
      const posicion = lista.findIndex(i => i.key === elegida) + 1;
      render(
        cuerpo,
        html`<div class="k-stack pa-marco" data-abierta="${abierta && item ? 'si' : 'no'}">
          <div class="k-tabs" role="tablist" aria-label="Filtrar por tipo">
            ${pestana('all', 'Todo', counts.all)} ${kinds.filter(k => counts[k.id]).map(k => pestana(k.id, k.plural, counts[k.id]))}
          </div>
          ${when(
            datos.truncated?.length,
            () =>
              html`<p class="k-hint">Hay más de las que caben aquí: se muestran las más recientes de cada tipo.</p>`,
          )}
          <div class="pa-cols" data-abierta="${abierta && item ? 'si' : 'no'}">
            <div class="pa-izq">
              ${when(
                conEstado,
                () =>
                  html`<div class="pa-estado" role="group" aria-label="Filtrar por estado">
                    ${porEstado('all', 'Todas', null)} ${porEstado('ready', 'Listas para decidir', listas)}
                    ${porEstado('blocked', 'Les falta algo', faltan)}
                  </div>`,
              )}
              <ul class="pa-lista-filas" aria-label="Pendientes">
                ${lista.map(i => fila(i, { elegida: i.key === elegida, variasMarcas, kinds, ahora }))}
              </ul>
            </div>
            <div class="pa-detalle">
              ${when(item, () =>
                detalle(item, {
                  kinds,
                  ahora,
                  ocupado,
                  notaAbierta,
                  borrador: borradores.get(item.key) || '',
                  uid: ctx.uid,
                  posicion,
                  total: lista.length,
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

    // Pasar a la anterior o a la siguiente de la lista que se ve, sin volver a ella.
    function mover(paso) {
      if (!datos || ocupado) return false;
      const lista = visibles();
      const destino = lista[lista.findIndex(x => x.key === elegida) + paso];
      if (!destino) return false;
      elegida = destino.key;
      notaAbierta = false;
      pintar();
      const cuerpoTarjeta = root.querySelector('.pa-cuerpo');
      if (cuerpoTarjeta) cuerpoTarjeta.scrollTop = 0;
      return true;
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
        // Se queda en la tarjeta que sigue (también en celular): decidir varias seguidas no obliga a volver a la lista.
        elegida = despues;
        notaAbierta = false;
        if (!despues) abierta = false;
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
            estado: (_evento, boton) => {
              estado = boton.dataset.id;
              notaAbierta = false;
              abierta = false;
              pintar();
            },
            anterior: () => {
              mover(-1);
            },
            siguiente: () => {
              mover(1);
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
    // Con el foco dentro de la bandeja (no al escribir), ← y → pasan a la anterior y a la siguiente.
    const alTeclear = evento => {
      if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
      if (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight') return;
      if (evento.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (mover(evento.key === 'ArrowRight' ? 1 : -1)) evento.preventDefault();
    };
    root.addEventListener('submit', alEnviar);
    root.addEventListener('input', alEscribir);
    root.addEventListener('keydown', alTeclear);
    ctx.onUnmount(() => {
      root.removeEventListener('submit', alEnviar);
      root.removeEventListener('input', alEscribir);
      root.removeEventListener('keydown', alTeclear);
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
      estado = 'all';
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

/**
 * Pantalla «Áreas de cursos» (docs/PLAN_CARRUSEL_POR_AREA.md).
 *
 * El área de cada curso de una marca («Mascotas», «Bovinos y granja»…). Con dos áreas o más, quien escribe «Hola» al
 * número de WhatsApp que atiende toda la marca recibe «¿Qué área te interesa?» como lista para tocar y, al elegir, los
 * cursos de esa área como carrusel con el flyer de cada uno. A la derecha, «Así le llega» con lo que se va escribiendo.
 * Administración las elige; el resto del equipo las ve. Todo lo valida y lo guarda el servidor (/api/course-areas).
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort, isStale, mutation } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';
import { areaMenuRows, shortDay } from '../../kit/shared/area-menu.js';

const OTROS = 'Otros cursos';
// Las negritas de WhatsApp (*así*) como en el teléfono; el resto, texto tal cual.
const negritas = texto =>
  String(texto)
    .split('*')
    .map((parte, i) => (i % 2 ? html`<b>${parte}</b>` : parte));

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let error = null;
    let aviso = null;
    let vivo = true;
    let marca = ctx.keep.get('marca') ?? null;
    const borradores = ctx.keep.get('borradores') ?? {}; // {brandId: {courseId: 'Área'}}
    const guardar = mutation((clientRef, brandId, cuerpo) =>
      api.put('/api/course-areas/' + brandId, { ...cuerpo, clientRef }),
    );
    ctx.keep.set('borradores', borradores);

    const ficha = () => datos.brands.find(b => b.brandId === marca) || datos.brands[0];
    const valor = (b, k) => (borradores[b.brandId]?.[k.id] ?? k.area).trim();
    const cambiado = b => b.courses.some(k => valor(b, k) !== k.area);

    async function cargar() {
      try {
        datos = await api.get('/api/course-areas');
        error = null;
        if (!datos.brands.some(b => b.brandId === marca))
          marca =
            (ctx.brand !== 'all' && datos.brands.find(b => b.brandId === ctx.brand)?.brandId) ||
            datos.brands[0]?.brandId ||
            null;
      } catch (e) {
        if (isAbort(e)) return;
        error = e;
      }
      if (vivo) pintar();
    }

    // El menú tal como quedaría con lo escrito: las mismas reglas que el servidor (las áreas con más cursos primero,
    // los cursos sin área en «Otros cursos», hace falta tener al menos dos grupos y caben nueve).
    function menu(b) {
      const grupos = new Map();
      let alguna = false;
      for (const k of b.courses.filter(x => x.offered)) {
        const nombre = valor(b, k) || OTROS;
        if (nombre !== OTROS) alguna = true;
        if (!grupos.has(nombre)) grupos.set(nombre, []);
        grupos.get(nombre).push(k);
      }
      const lista = [...grupos]
        .map(([name, courses]) => ({ name, courses }))
        .sort((x, y) =>
          x.name === OTROS
            ? 1
            : y.name === OTROS
              ? -1
              : y.courses.length - x.courses.length || x.name.localeCompare(y.name, 'es'),
        );
      if (!alguna || lista.length < 2)
        return { grupos: null, motivo: 'Pon al menos dos áreas para que el asistente pregunte por área.' };
      if (lista.length > 9) return { grupos: null, motivo: 'Son más de 9 áreas: no caben en una lista de WhatsApp.' };
      return { grupos: lista, motivo: '' };
    }

    function pintar() {
      if (error) return render(root, failure({ text: 'No se pudieron cargar las áreas.', error, retry: cargar }));
      if (!datos) return render(root, loading('Cargando las áreas…'));
      const b = ficha();
      const puede = datos.canManage;
      const off = attrs({ disabled: !puede });
      const m = b ? menu(b) : null;
      const total = b ? b.courses.filter(k => k.offered).length : 0;
      // los mismos renglones que manda el asistente (emoji, cursos que caben en la descripción y encabezado)
      const lista = m?.grupos
        ? areaMenuRows(
            m.grupos.map(g => {
              const first = g.courses.filter(k => k.startsAt).sort((x, y) => x.startsAt - y.startsAt)[0];
              return {
                name: g.name,
                titles: g.courses.map(k => k.title),
                next: first ? shortDay(first.startsAt, first.timezone) : null,
              };
            }),
            total,
            { emojis: b.emojis !== false, brandName: b.brandName },
          )
        : { rows: [], header: '' };
      const nombres = b
        ? [...new Set([...b.names, ...b.courses.map(k => valor(b, k)).filter(Boolean)])].sort((x, y) =>
            x.localeCompare(y, 'es'),
          )
        : [];
      render(
        root,
        html`<section class="ar k-page">
          <header class="k-head"><div><p class="k-eyebrow">Ventas · Áreas de cursos</p><h1>Áreas de cursos</h1><p class="k-lead">Agrupa los cursos de cada marca por área. Quien escribe «Hola» al WhatsApp de la marca elige primero el área y después ve sólo esos cursos, cada uno con su flyer.</p></div></header>
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${when(
            !b,
            () =>
              empty({
                title: 'Todavía no tienes marcas',
                text: 'Pide a administración que te dé acceso a una marca para ver sus áreas.',
              }),
            () => html`
              <div class="ar-brands" role="group" aria-label="Marca">
                ${datos.brands.map(
                  x =>
                    html`<button type="button" class="${['ar-brand', x.brandId === b.brandId ? 'on' : '']}" data-do="ar-brand" data-id="${x.brandId}" aria-pressed="${x.brandId === b.brandId}"><span>${x.brandName}</span><span class="k-chip k-chip--${x.menu ? 'ok' : 'draft'}">${x.menu ? x.menu.length + ' áreas' : 'Sin áreas'}</span></button>`,
                )}
              </div>
              ${when(
                !puede,
                () =>
                  html`<div class="k-notice k-notice--warn" role="note">Sólo administración puede cambiar las áreas. Aquí ves cómo están las de ${b.brandName}.</div>`,
              )}
              ${when(
                !b.multi,
                () =>
                  html`<div class="k-notice k-notice--warn" role="note">${b.brandName} todavía no tiene un número de WhatsApp que atienda toda la marca. El menú por áreas sale sólo en ese número.</div>`,
              )}
              <div class="ar-grid">
                <div class="k-card ar-block">
                  <h3>El área de cada curso</h3>
                  <p class="k-hint">Escribe el área o elige una que ya usaste. Un curso sin área va en «${OTROS}». Hasta ${datos.maxLength} letras.</p>
                  <datalist id="${ctx.uid('areas')}">${nombres.map(n => html`<option value="${n}"></option>`)}</datalist>
                  <ul class="ar-courses">
                    ${b.courses.map(
                      k =>
                        html`<li class="ar-course">
                          <div class="ar-course-name"><span>${k.title}</span>
                            ${when(!k.offered, () => html`<span class="k-chip k-chip--draft">Sin apertura</span>`)}
                            ${when(k.offered && !k.flyer, () => html`<span class="k-chip k-chip--warn">Sin flyer aprobado</span>`)}
                          </div>
                          <input class="k-input ar-input" type="text" list="${ctx.uid('areas')}" maxlength="${datos.maxLength}" aria-label="${'Área de ' + k.title}" placeholder="${OTROS}" data-do="ar-input" data-id="${k.id}" value="${valor(b, k)}" ${off} />
                        </li>`,
                    )}
                  </ul>
                  ${when(
                    puede,
                    () =>
                      html`<div class="ar-actions">
                        <button type="button" class="k-btn k-btn--primary" data-do="ar-save" ${attrs({ 'aria-disabled': guardar.pending })}>${guardar.pending ? 'Guardando…' : 'Guardar'}</button>
                        ${when(cambiado(b), () => html`<button type="button" class="k-btn k-btn--ghost" data-do="ar-reset">Deshacer cambios</button>`)}
                        <small class="k-hint">${cambiado(b) ? 'Tienes cambios sin guardar.' : 'Todo guardado.'}</small>
                      </div>`,
                  )}
                </div>
                <aside class="k-card ar-block ar-preview">
                  <h3>Así le llega</h3>
                  ${when(
                    m.grupos,
                    () => html`
                      <div class="ar-bubble">
                        ${when(lista.header, () => html`<b class="ar-header">${lista.header}</b>`)}
                        <span class="ar-greeting">${negritas(b.greeting || '¿Qué área te interesa?')}</span>
                        ${when(lista.footer, () => html`<small class="ar-footer">${lista.footer}</small>`)}
                        <span class="ar-button">${lista.button}</span>
                        <b class="ar-section">${lista.section}</b>
                        <ol class="ar-areas">
                          ${lista.rows.map(r => html`<li><span>${r.title}</span><small>${r.description}</small></li>`)}
                        </ol>
                      </div>
                      <p class="k-hint">Al tocar un área:</p>
                      <ul class="ar-outcomes">
                        ${m.grupos.map(g => {
                          const carrusel =
                            g.courses.length >= 2 && g.courses.length <= 10 && g.courses.every(k => k.flyer);
                          const como =
                            g.courses.length === 1
                              ? 'Recibe la ficha del curso'
                              : carrusel
                                ? 'Carrusel con ' + g.courses.length + ' flyers'
                                : 'Lista para tocar (a algún curso le falta su flyer aprobado)';
                          return html`<li><b>${g.name}</b><span class="${['k-chip', carrusel || g.courses.length === 1 ? 'k-chip--ok' : 'k-chip--warn']}">${como}</span></li>`;
                        })}
                      </ul>
                    `,
                    () =>
                      html`<p class="ar-nothing">${m.motivo}</p><p class="k-hint">Mientras tanto, el saludo muestra la lista de todos los cursos, como hoy.</p>`,
                  )}
                </aside>
              </div>
            `,
          )}
        </section>`,
      );
    }

    root.addEventListener('click', async event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el)) return;
      const d = el.dataset;
      if (d.do === 'ar-brand') {
        marca = d.id;
        ctx.keep.set('marca', marca);
        aviso = null;
        return pintar();
      }
      if (d.do === 'ar-reset') {
        delete borradores[ficha().brandId];
        aviso = null;
        return pintar();
      }
      if (d.do === 'ar-save') {
        if (guardar.pending) return;
        const b = ficha();
        const areas = Object.fromEntries(b.courses.filter(k => valor(b, k) !== k.area).map(k => [k.id, valor(b, k)]));
        try {
          const r = await guardar.run(b.brandId, { areas, expectedVersion: b.version });
          datos.brands = datos.brands.map(x => (x.brandId === b.brandId ? r.brand : x));
          delete borradores[b.brandId];
          aviso = {
            kind: 'ok',
            text: r.brand.menu
              ? 'Guardado. El saludo de ' + r.brand.brandName + ' ya pregunta por ' + r.brand.menu.length + ' áreas.'
              : 'Guardado. Con menos de dos áreas, el saludo sigue mostrando la lista de todos los cursos.',
          };
          ctx.toast('Áreas guardadas.');
          pintar();
        } catch (e) {
          if (isAbort(e)) return;
          if (isStale(e)) {
            aviso = { kind: 'bad', text: 'Alguien cambió las áreas mientras tanto. Se cargó la versión actual.' };
            delete borradores[b.brandId];
            await cargar();
            return;
          }
          aviso = { kind: 'bad', text: e.message || 'No se pudo guardar.' };
          pintar();
        }
      }
    });
    root.addEventListener('input', event => {
      const el = event.target.closest('[data-do="ar-input"]');
      if (!el) return;
      const b = ficha();
      borradores[b.brandId] = { ...(borradores[b.brandId] || {}), [el.dataset.id]: el.value };
      aviso = null;
      clearTimeout(pintarLuego);
      pintarLuego = setTimeout(() => {
        // repinta la vista previa sin perder el cuadro en el que se escribe
        const activo = document.activeElement?.dataset?.id;
        const pos = document.activeElement?.selectionStart;
        pintar();
        const de = activo && root.querySelector('[data-do="ar-input"][data-id="' + CSS.escape(activo) + '"]');
        if (de) {
          de.focus();
          if (pos !== undefined && pos !== null) de.setSelectionRange(pos, pos);
        }
      }, 250);
    });
    let pintarLuego = null;
    ctx.onUnmount(() => clearTimeout(pintarLuego));

    pintar();
    cargar();
    return () => {
      vivo = false;
      clearTimeout(pintarLuego);
    };
  },
};

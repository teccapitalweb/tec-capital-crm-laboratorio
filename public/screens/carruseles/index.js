import { html, render, attrs, when } from '../../kit/html.js';
import { isAbort, newClientRef } from '../../kit/api.js';
import { loading, failure } from '../../kit/components/feedback.js';
const money = c =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: c.currency }).format(c.priceCents / 100);
export default {
  mount(root, ctx) {
    const api = ctx.api;
    let alive = true,
      busy = false,
      data = null,
      brands = [],
      brand = ctx.brand || '',
      error = null,
      notice = '',
      active = null,
      result = null,
      turns = [],
      initial = '',
      request = 0;
    let historyText = '¿Hay descuento para estudiantes?';
    let draft = {
      title: 'Cursos de GlobalVet',
      body: 'Te comparto estas opciones. ¿Qué curso te interesa?',
      cards: [],
      clientRef: newClientRef(),
    };
    async function load() {
      const ticket = ++request;
      try {
        brands = (await api.get('/api/carousels/brands')).brands;
        if (!brands.some(b => b.id === brand))
          brand = brands.find(b => b.id === 'globalvet')?.id || brands[0]?.id || '';
        if (!brand) {
          data = { items: [], cards: [] };
          paint();
          return;
        }
        const [list, options] = await Promise.all([
          api.get('/api/carousels?brand=' + encodeURIComponent(brand)),
          api.get('/api/carousels/options?brand=' + encodeURIComponent(brand)),
        ]);
        if (!alive || ticket !== request) return;
        data = { items: list.items, cards: options.cards };
        error = null;
        paint();
      } catch (e) {
        if (!isAbort(e) && alive && ticket === request) {
          error = e;
          paint();
        }
      }
    }
    function formState() {
      const f = root.querySelector('[data-form]');
      if (!f) return;
      draft.title = f.elements.title.value;
      draft.body = f.elements.body.value;
      draft.cards = Array.from(f.querySelectorAll('input[name=course]:checked')).map(el => {
        const c = data.cards[Number(el.value)];
        return { courseId: c.courseId, editionId: c.editionId };
      });
    }
    function reset() {
      active = null;
      result = null;
      turns = [];
      initial = '';
      notice = '';
      draft = {
        title: 'Cursos de ' + (brands.find(b => b.id === brand)?.name || ''),
        body: 'Te comparto estas opciones. ¿Qué curso te interesa?',
        cards: [],
        clientRef: newClientRef(),
      };
    }
    function pick(id) {
      active = data.items.find(x => x.id === id);
      if (!active) return;
      draft = {
        title: active.title,
        body: active.body,
        cards: active.cards.map(c => ({ courseId: c.courseId, editionId: c.editionId })),
        clientRef: active.client_ref,
      };
      initial = active.cards[0]?.courseId || '';
      turns = [];
      result = null;
      notice = '';
      paint();
    }
    async function save() {
      if (busy) return;
      formState();
      busy = true;
      error = null;
      paint();
      try {
        const input = { brandId: brand, ...draft };
        const saved = active
          ? await api.put('/api/carousels/' + active.id, { ...input, expectedRevision: active.revision })
          : await api.post('/api/carousels', input);
        active = saved.item;
        initial = active.cards[0].courseId;
        turns = [];
        result = null;
        notice = 'Borrador guardado. No se activó ningún envío.';
        await load();
      } catch (e) {
        error = e;
      } finally {
        busy = false;
        if (alive) paint();
      }
    }
    async function simulate(index) {
      if (busy || !active) return;
      const history = root.querySelector('[name=history]')?.value || '';
      if (!turns.length)
        turns = history
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean)
          .map(mensaje => ({ rol: 'alumno', mensaje }));
      const next = [...turns, { cardIndex: index }];
      if (next.length > 10) {
        notice = 'Llegaste a diez turnos. Reinicia la prueba para continuar.';
        paint();
        return;
      }
      busy = true;
      error = null;
      paint();
      try {
        result = await api.post('/api/carousels/' + active.id + '/simulate', {
          brandId: brand,
          expectedRevision: active.revision,
          initialCourseId: initial,
          turns: next,
        });
        turns = next;
      } catch (e) {
        error = e;
      } finally {
        busy = false;
        if (alive) paint();
      }
    }
    function paint() {
      if (!alive) return;
      if (!data && !error) return render(root, loading('Cargando carruseles…'));
      if (!data) return render(root, failure({ error, retry: load }));
      render(
        root,
        html`<section class="cc k-page"><header class="k-head"><div><p class="k-eyebrow">WhatsApp · Contenido</p><h1>Carruseles</h1><p class="k-lead">Prepara tarjetas de cursos y comprueba cómo continúa la conversación.</p></div><span class="k-chip k-chip--draft">Sólo borradores</span></header>
 <div class="cc-controls"><label>Consultora<select class="k-input" data-do="brand" ${attrs({ disabled: busy })}>${brands.map(b => html`<option value="${b.id}" ${attrs({ selected: b.id === brand })}>${b.name}</option>`)}</select></label><label>Borrador<select class="k-input" data-do="draft" ${attrs({ disabled: busy })}><option value="">Nuevo carrusel</option>${data.items.map(i => html`<option value="${i.id}" ${attrs({ selected: i.id === active?.id })}>${i.title}</option>`)}</select></label></div>
 ${when(error, () => html`<div class="k-notice k-notice--bad" role="alert">${error.message}</div>`)}
 ${when(notice, () => html`<div class="k-notice k-notice--ok" role="status">${notice}</div>`)}
 <div class="cc-layout"><form data-form class="cc-editor"><h2>${active ? 'Editar borrador' : 'Nuevo carrusel'}</h2><label>Título interno<input class="k-input" name="title" maxlength="100" required value="${draft.title}" /></label><label>Mensaje de presentación<textarea class="k-input" name="body" maxlength="1000" rows="3" required>${draft.body}</textarea></label>
 <fieldset><legend>Tarjetas · elige de 2 a 10 cursos</legend>${data.cards.map((c, index) => html`<label class="cc-option"><input type="checkbox" name="course" value="${index}" ${attrs({ checked: draft.cards.some(d => d.editionId === c.editionId), disabled: busy })} /><span><b>${c.title}</b><small>${money(c)} · ${c.unavailable || 'Edición disponible'}</small></span></label>`)}</fieldset>
 ${when(!data.cards.length, () => html`<p>Esta consultora aún no tiene ediciones publicadas. Prepara primero su catálogo.</p>`)}
 <button class="k-btn k-btn--primary" type="submit" ${attrs({ disabled: busy || !brand })}>${busy ? 'Procesando…' : 'Guardar borrador'}</button><p class="cc-muted">Guardar no envía a Meta ni activa mensajes.</p></form>
 <section class="cc-preview"><h2>Vista previa guardada</h2>${when(
   active,
   () => html`<p class="cc-message">${active.body}</p><div class="cc-rail" aria-label="Tarjetas del carrusel">${active.cards.map(
     (c, index) =>
       html`<article class="cc-card">${when(
         c.image,
         () =>
           html`<a class="cc-flyer" href="${c.image.fileUrl}" target="_blank" rel="noopener" aria-label="Abrir flyer de ${c.title}"><img src="${c.image.fileUrl}" alt="Flyer de ${c.title}" /><span class="cc-image-error" hidden>La imagen no pudo cargarse. Abre el archivo de Catálogo para revisarlo.</span></a>`,
         () =>
           html`<div class="cc-art"><span>${brands.find(b => b.id === brand)?.name}</span><strong>${c.title}</strong><small>Sin flyer para revisar de esta edición</small></div>`,
       )}<div class="cc-card-body"><h3>${c.title}</h3>${when(c.image, () => html`<p class="cc-source">Flyer existente de Catálogo · ${c.image.filename}</p><p>${c.image.availability === 'Listo para enviar' ? 'Revisa fecha y precio impresos antes de usarlo.' : 'Sólo referencia · ' + c.image.availability + '. Revisa fecha y precio impresos.'}</p>`)}<b>${money(c)}</b><p>Precio de catálogo</p><p>${c.instructor || 'Docente por confirmar'}</p>${when(c.unavailable, () => html`<p>${c.unavailable}</p>`)}</div><button class="k-btn" data-do="select-card" data-index="${index}" type="button" ${attrs({ disabled: busy || Boolean(c.unavailable) })}>Probar «Me interesa»</button></article>`,
   )}</div>
 <div class="cc-test"><h3>Probar con contexto</h3><p>La conversación comienza en ${active.cards.find(c => c.courseId === initial)?.title}. Escribe mensajes previos, uno por línea, y elige otra tarjeta.</p><label>Mensajes anteriores<textarea class="k-input" name="history" rows="2" ${attrs({ disabled: turns.length > 0 || busy })}>${historyText}</textarea></label><button class="k-btn" data-do="reset-test" type="button" ${attrs({ disabled: busy })}>Reiniciar prueba</button>
 ${when(result, () => html`<div class="cc-result" role="status"><b>${result.turnos.at(-1).curso}</b><p>${result.turnos.at(-1).respuesta || result.turnos.at(-1).motivo || 'El equipo continuará la conversación.'}</p><span class="k-chip k-chip--warn">${result.turnos.at(-1).precioPorConfirmar ? 'Descuento pendiente · asesor confirma el precio' : 'Revisa el resultado de la conversación'}</span><p>${result.aviso}</p><details><summary>Ver conversación simulada</summary>${result.turnos.map(t => html`<p><b>${t.rol === 'asesor' ? 'Asesor' : 'Alumno'}:</b> ${t.mensaje}<br><b>Respuesta:</b> ${t.respuesta || t.motivo || 'Sin respuesta automática'}</p>`)}</details></div>`)}</div>
 <div class="k-notice k-notice--warn">${active.warnings.join(' ')}</div>`,
   () => html`<p>Guarda el borrador para ver sus tarjetas y probar la selección con el contexto del alumno.</p>`,
 )}</section></div></section>`,
      );
    }
    root.addEventListener(
      'error',
      e => {
        if (!e.target.matches?.('.cc-flyer img')) return;
        e.target.hidden = true;
        e.target.parentElement.querySelector('.cc-image-error').hidden = false;
      },
      true,
    );
    root.addEventListener('submit', e => {
      if (e.target.matches('[data-form]')) {
        e.preventDefault();
        e.stopPropagation();
        save();
      }
    });
    root.addEventListener('input', e => {
      if (e.target.name === 'history') historyText = e.target.value;
      if (e.target.closest('[data-form]')) formState();
    });
    root.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.do === 'brand') {
        brand = el.value;
        reset();
        data = null;
        error = null;
        paint();
        load();
      }
      if (el.dataset.do === 'draft') {
        el.value ? pick(el.value) : (reset(), paint());
      }
    });
    root.addEventListener('click', e => {
      if (e.target.closest('button')) e.stopPropagation();
      const el = e.target.closest('[data-do]');
      if (!el) return;
      if (el.dataset.do === 'select-card') simulate(Number(el.dataset.index));
      if (el.dataset.do === 'reset-test') {
        turns = [];
        result = null;
        paint();
      }
    });
    paint();
    load();
    return () => {
      alive = false;
      request++;
    };
  },
};

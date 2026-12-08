/**
 * Pantalla «Membresía» (docs/PLAN_MEMBRESIA.md).
 *
 * La ficha del club o plataforma de cursos grabados de cada marca: cómo se llama, dónde se ve, cuánto cuesta, qué
 * incluye y sus beneficios. Con la ficha encendida, el asistente la menciona UNA vez por conversación, al final de una
 * respuesta, cuando viene al caso; nunca manda un mensaje por su cuenta. A la derecha se ve «Así lo dice el asistente»
 * con lo que la persona va escribiendo. Todo lo valida y lo redacta el servidor (/api/membresia); aquí sólo se pinta.
 * Administración la llena; el resto del equipo la ve.
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort, isStale, mutation } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const CAMPOS = ['enabled', 'name', 'url', 'summary', 'monthly', 'annual', 'includes', 'liveDiscountPct', 'trial'];
const momento = t =>
  t ? new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).format(t) : '';
// Negritas de WhatsApp (*así*) como el teléfono.
const rico = text =>
  html`${String(text || '')
    .split('\n')
    .map(line => {
      const parts = line.split(/(\*[^*\n]+\*)/g);
      return html`${parts.map(p => (/^\*[^*]+\*$/.test(p) ? html`<b>${p.slice(1, -1)}</b>` : p))}<br />`;
    })}`;
const NUNCA = [
  'En el saludo o al dar el precio, el temario o las fechas',
  'Cuando la conversación pasa a una persona',
  'Como mensaje por su cuenta o en una difusión',
  'Dos veces en la misma conversación',
];

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let error = null;
    let aviso = null;
    let vivo = true;
    let marca = ctx.keep.get('marca') ?? null; // la marca que se está viendo
    let cuando = ctx.keep.get('cuando') ?? 'later'; // el momento de la vista previa
    const borradores = ctx.keep.get('borradores') ?? {}; // {brandId: ficha que la persona está escribiendo}
    const previas = {}; // {brandId: {text, missing}} de lo que se está escribiendo
    let fallo = null; // {field, text}: el campo que el servidor rechazó
    let reloj = null;
    let turno = 0;
    const guardar = mutation((clientRef, brandId, cuerpo) =>
      api.put('/api/membresia/' + brandId, { ...cuerpo, clientRef }),
    );
    ctx.keep.set('borradores', borradores);
    ctx.onUnmount(() => clearTimeout(reloj));

    const ficha = () => datos.brands.find(b => b.brandId === marca) || datos.brands[0];
    const base = b => ({
      enabled: b.enabled,
      name: b.name,
      url: b.url,
      summary: b.summary,
      monthly: b.monthly ?? '',
      annual: b.annual ?? '',
      includes: b.includes,
      liveDiscountPct: b.liveDiscountPct || '',
      trial: b.trial,
    });
    const valores = b => borradores[b.brandId] || base(b);
    const cambiado = b => {
      const a = base(b),
        v = valores(b);
      return CAMPOS.some(k => String(a[k] ?? '') !== String(v[k] ?? ''));
    };
    const cuerpo = v => ({ ...v, liveDiscountPct: v.liveDiscountPct === '' ? 0 : Number(v.liveDiscountPct) });

    async function cargar() {
      try {
        datos = await api.get('/api/membresia');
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
      if (vivo && datos && marca) previa();
    }

    // «Así lo dice el asistente» con lo que se está escribiendo: lo redacta el servidor, sin guardar nada.
    async function previa() {
      const b = ficha();
      if (!b || !datos.canManage) return;
      const n = ++turno;
      try {
        const r = await api.post('/api/membresia/preview', {
          ...cuerpo(valores(b)),
          brandId: b.brandId,
          moment: cuando,
        });
        if (n !== turno || !vivo) return;
        previas[b.brandId] = r;
        fallo = null;
      } catch (e) {
        if (isAbort(e) || n !== turno || !vivo) return;
        fallo = { field: e.data?.field || '', text: e.message || 'Revisa lo que escribiste.' };
      }
      pintar();
    }
    const pronto = () => {
      clearTimeout(reloj);
      reloj = setTimeout(previa, 350);
    };

    function estado(b) {
      if (b.enabled) return ['ok', 'Encendida'];
      if (b.ready) return ['warn', 'Apagada'];
      return ['draft', 'Sin llenar'];
    }

    function pintar() {
      if (error) return render(root, failure({ text: 'No se pudo cargar la membresía.', error, retry: cargar }));
      if (!datos) return render(root, loading('Cargando la membresía…'));
      const b = ficha();
      const puede = datos.canManage;
      const v = b ? valores(b) : null;
      const off = attrs({ disabled: !puede });
      const mal = campo => attrs({ 'aria-invalid': fallo?.field === campo ? 'true' : null });
      const texto = b ? (puede ? (previas[b.brandId]?.text ?? b.preview) : b.preview) : '';
      const falta = b ? (puede ? (previas[b.brandId]?.missing ?? b.missing) : b.missing) : [];
      render(
        root,
        html`<section class="mb k-page">
          <header class="k-head"><div><p class="k-eyebrow">Ventas · Membresía</p><h1>Membresía</h1><p class="k-lead">El club o plataforma de cursos grabados de cada marca. Con la ficha encendida, el asistente la menciona una sola vez por conversación, cuando viene al caso. Nunca manda un mensaje por su cuenta.</p></div></header>
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${when(
            !b,
            () =>
              empty({
                title: 'Todavía no tienes marcas',
                text: 'Pide a administración que te dé acceso a una marca para ver su membresía.',
              }),
            () => html`
              <div class="mb-brands" role="group" aria-label="Marca">
                ${datos.brands.map(x => {
                  const [tono, palabra] = estado(x);
                  return html`<button type="button" class="${['mb-brand', x.brandId === b.brandId ? 'on' : '']}" data-do="mb-brand" data-id="${x.brandId}" aria-pressed="${x.brandId === b.brandId}"><span class="mb-brand-name">${x.brandName}</span><span class="k-chip k-chip--${tono}">${palabra}</span></button>`;
                })}
              </div>
              ${when(
                !puede,
                () =>
                  html`<div class="k-notice k-notice--warn" role="note">Sólo administración puede cambiar esta ficha. Aquí ves lo que el asistente dice de la membresía de ${b.brandName}.</div>`,
              )}
              <div class="mb-grid">
                <div class="mb-col">
                  <div class="k-card mb-block mb-power ${v.enabled ? 'on' : ''}">
                    <label class="mb-switch"><input type="checkbox" data-do="mb-check" data-name="enabled" ${attrs({ checked: Boolean(v.enabled) })} ${off} /><span>${v.enabled ? 'El asistente la menciona' : 'El asistente no la menciona'}</span></label>
                    <p class="k-hint">${
                      falta.length
                        ? 'Para encenderla falta ' + falta.join(' y ') + '.'
                        : v.enabled
                          ? 'Una sola vez por conversación, al final de la respuesta de siempre.'
                          : 'La ficha está lista. Enciéndela cuando quieras que el asistente la mencione.'
                    }</p>
                  </div>
                  <div class="k-card mb-block">
                    <h3>La membresía</h3>
                    <label class="k-field"><span class="k-label">Cómo se llama</span><input class="k-input" type="text" maxlength="${datos.limits.name}" data-do="mb-input" data-name="name" value="${v.name}" placeholder="Club de la marca" ${mal('name')} ${off} /></label>
                    <label class="k-field"><span class="k-label">Enlace donde se ve</span><input class="k-input" type="url" inputmode="url" maxlength="${datos.limits.url}" data-do="mb-input" data-name="url" value="${v.url}" placeholder="https://club.tumarca.com" ${mal('url')} ${off} /></label>
                    <label class="k-field"><span class="k-label">Qué es, en una frase</span><input class="k-input" type="text" maxlength="${datos.limits.summary}" data-do="mb-input" data-name="summary" value="${v.summary}" placeholder="Nuestra plataforma con cursos grabados para estudiar a tu ritmo" ${mal('summary')} ${off} /></label>
                  </div>
                  <div class="k-card mb-block">
                    <h3>Precio</h3>
                    <div class="mb-two">
                      <label class="k-field"><span class="k-label">Al mes (pesos)</span><input class="k-input" type="text" inputmode="decimal" data-do="mb-input" data-name="monthly" value="${v.monthly}" placeholder="Sin precio" ${mal('monthly')} ${off} /></label>
                      <label class="k-field"><span class="k-label">Al año (pesos)</span><input class="k-input" type="text" inputmode="decimal" data-do="mb-input" data-name="annual" value="${v.annual}" placeholder="Sin precio" ${mal('annual')} ${off} /></label>
                    </div>
                    <p class="k-hint">Escribe el precio que la membresía cobra hoy. Si lo dejas vacío, el asistente no dice ningún precio.</p>
                  </div>
                  <div class="k-card mb-block">
                    <h3>Qué incluye y beneficios</h3>
                    <label class="k-field"><span class="k-label">Qué incluye</span><textarea class="k-input" rows="4" data-do="mb-input" data-name="includes" placeholder="Una cosa por renglón" ${mal('includes')} ${off}>${v.includes}</textarea><span class="k-hint">Una cosa por renglón, hasta ${datos.limits.includesLines}.</span></label>
                    <div class="mb-two">
                      <label class="k-field"><span class="k-label">Descuento en cursos en vivo (%)</span><input class="k-input" type="text" inputmode="numeric" data-do="mb-input" data-name="liveDiscountPct" value="${v.liveDiscountPct}" placeholder="Sin descuento" ${mal('liveDiscountPct')} ${off} /></label>
                      <label class="k-field"><span class="k-label">Prueba gratis</span><input class="k-input" type="text" maxlength="${datos.limits.trial}" data-do="mb-input" data-name="trial" value="${v.trial}" placeholder="Registro gratis con un curso para empezar" ${mal('trial')} ${off} /></label>
                    </div>
                  </div>
                  ${when(
                    puede,
                    () =>
                      html`<div class="mb-actions">
                        <button type="button" class="k-btn k-btn--primary" data-do="mb-save" ${attrs({ 'aria-disabled': guardar.pending })}>${guardar.pending ? 'Guardando…' : 'Guardar'}</button>
                        ${when(cambiado(b), () => html`<button type="button" class="k-btn k-btn--ghost" data-do="mb-reset">Deshacer cambios</button>`)}
                        <small class="k-hint">${
                          cambiado(b)
                            ? 'Tienes cambios sin guardar.'
                            : b.updatedAt
                              ? 'Guardada el ' +
                                momento(b.updatedAt) +
                                (b.updatedByName ? ' por ' + b.updatedByName : '') +
                                '.'
                              : 'Todavía no se ha guardado nada para esta marca.'
                        }</small>
                      </div>`,
                  )}
                </div>
                <aside class="mb-col">
                  <div class="k-card mb-block mb-preview">
                    <h3>Así lo dice el asistente</h3>
                    ${when(
                      puede,
                      () =>
                        html`<div class="mb-moments" role="group" aria-label="Momento">${datos.moments.map(m => html`<button type="button" class="${['mb-moment', m.id === cuando ? 'on' : '']}" data-do="mb-moment" data-id="${m.id}" aria-pressed="${m.id === cuando}">${m.label}</button>`)}</div>`,
                    )}
                    ${when(
                      fallo,
                      () => html`<div class="k-notice k-notice--bad" role="alert">${fallo.text}</div>`,
                      () =>
                        texto
                          ? html`<div class="mb-bubble">${rico(texto)}</div>`
                          : html`<p class="mb-nothing">Escribe el nombre y el enlace para ver cómo lo diría.</p>`,
                    )}
                    <small class="k-hint">Va al final de la respuesta de siempre, con el estilo de mensajes de la marca.</small>
                  </div>
                  <div class="k-card mb-block">
                    <h3>Cuándo la menciona</h3>
                    <ul class="mb-list mb-yes">${datos.moments.map(m => html`<li>${m.label}</li>`)}</ul>
                    <h3>Cuándo no</h3>
                    <ul class="mb-list mb-no">${NUNCA.map(t => html`<li>${t}</li>`)}</ul>
                  </div>
                  <div class="k-card mb-block mb-count">
                    <h3>Últimos 30 días</h3>
                    <p class="mb-num">${b.mentions30}</p>
                    <p class="k-hint">${b.mentions30 === 1 ? 'conversación en la que se mencionó' : 'conversaciones en las que se mencionó'}</p>
                  </div>
                </aside>
              </div>
            `,
          )}
        </section>`,
      );
    }

    function anotar(name, value) {
      const b = ficha();
      borradores[b.brandId] = { ...valores(b), [name]: value };
      if (!cambiado(b)) delete borradores[b.brandId];
    }

    root.addEventListener('click', async event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el)) return;
      const d = el.dataset;
      if (d.do === 'mb-brand') {
        marca = d.id;
        ctx.keep.set('marca', marca);
        aviso = null;
        fallo = null;
        pintar();
        return previa();
      }
      if (d.do === 'mb-moment') {
        cuando = d.id;
        ctx.keep.set('cuando', cuando);
        pintar();
        return previa();
      }
      if (d.do === 'mb-reset') {
        delete borradores[ficha().brandId];
        fallo = null;
        aviso = null;
        pintar();
        return previa();
      }
      if (d.do === 'mb-save') {
        if (guardar.pending) return;
        const b = ficha();
        try {
          const r = await guardar.run(b.brandId, { ...cuerpo(valores(b)), expectedRevision: b.revision });
          datos.brands = datos.brands.map(x => (x.brandId === b.brandId ? r.brand : x));
          delete borradores[b.brandId];
          delete previas[b.brandId];
          fallo = null;
          aviso = {
            kind: 'ok',
            text: r.brand.enabled
              ? 'Guardada. El asistente de ' + r.brand.brandName + ' ya la menciona, una vez por conversación.'
              : 'Guardada. Sigue apagada: el asistente no la menciona.',
          };
          ctx.toast('Membresía guardada.');
          pintar();
          previa();
        } catch (e) {
          if (isAbort(e)) return;
          if (isStale(e)) {
            aviso = { kind: 'bad', text: 'Alguien cambió esta ficha mientras tanto. Se cargó la versión actual.' };
            delete borradores[b.brandId];
            await cargar();
            return;
          }
          fallo = e.data?.field ? { field: e.data.field, text: e.message } : fallo;
          aviso = { kind: 'bad', text: e.message || 'No se pudo guardar.' };
          pintar();
        }
      }
    });
    root.addEventListener('change', event => {
      const el = event.target.closest('[data-do="mb-check"]');
      if (!el) return;
      anotar(el.dataset.name, el.checked);
      aviso = null;
      pintar();
    });
    root.addEventListener('input', event => {
      const el = event.target.closest('[data-do="mb-input"]');
      if (!el) return;
      anotar(el.dataset.name, el.value);
      pronto();
    });

    pintar();
    cargar();
    return () => {
      vivo = false;
      clearTimeout(reloj);
    };
  },
};

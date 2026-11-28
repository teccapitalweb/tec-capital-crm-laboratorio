/**
 * Pantalla «Resumen diario» (docs/PLAN_RESUMEN_DIARIO.md).
 *
 * Cada persona del equipo decide si quiere recibir, cada noche, cómo le fue al día a cada marca y qué toca mañana:
 * a qué hora, por dónde (aviso en la app o WhatsApp con la plantilla aprobada), de qué marcas y con qué partes. Abajo
 * se ve «Así te llega» con las cifras de hoy hasta este momento y los últimos envíos. Todo lo valida el servidor
 * (/api/resumen-diario); «Mandarme uno ahora» manda el de hoy sin esperar la hora.
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort, isStale, mutation } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const HORAS = Array.from({ length: 24 }, (_, h) => h);
const horaTexto = h => {
  const d = new Date(2026, 0, 1, h, 0);
  return new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(d);
};
const momento = t =>
  t
    ? new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(t)
    : '';
const PARTES = [
  ['conversations', 'Conversaciones nuevas'],
  ['intents', 'Pidieron precio e inscribirse'],
  ['payments', 'Pagos confirmados y monto'],
  ['assistant', 'Cuánto contestó el asistente solo'],
  ['waiting', 'Sin respuesta ahora mismo'],
  ['next', '«Qué toca mañana» (3 chats)'],
  ['compare', 'Comparar con ayer (↑ ↓)'],
];
// Negritas de WhatsApp (*así*) como el teléfono.
const rico = text =>
  html`${String(text || '')
    .split('\n')
    .map(line => {
      const parts = line.split(/(\*[^*\n]+\*)/g);
      return html`${parts.map(p => (/^\*[^*]+\*$/.test(p) ? html`<b>${p.slice(1, -1)}</b>` : p))}<br />`;
    })}`;

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let borrador = ctx.keep.get('borrador') ?? null; // los ajustes que la persona está editando
    let error = null;
    let aviso = null;
    let enviando = false;
    let vivo = true;
    const guardar = mutation((clientRef, cuerpo) => api.put('/api/resumen-diario', { ...cuerpo, clientRef }));
    const mandar = mutation(clientRef => api.post('/api/resumen-diario/send-now', { clientRef }));

    const base = () => ({
      enabled: datos.settings.enabled,
      hour: datos.settings.hour,
      minute: datos.settings.minute,
      scope: datos.settings.scope,
      brandId: datos.settings.brand_id || datos.brands[0]?.id || '',
      channel: datos.settings.channel,
      phone: '',
      parts: { ...datos.settings.parts },
    });
    const valores = () => borrador || base();
    const recordar = () => (borrador ? ctx.keep.set('borrador', borrador) : ctx.keep.delete('borrador'));

    async function cargar() {
      try {
        datos = await api.get('/api/resumen-diario');
        error = null;
      } catch (e) {
        if (isAbort(e)) return;
        error = e;
      }
      if (vivo) pintar();
    }

    function pintar() {
      if (error) return render(root, failure({ text: 'No se pudo cargar el resumen diario.', error, retry: cargar }));
      if (!datos) return render(root, loading('Cargando el resumen diario…'));
      const v = valores();
      const pill = (name, value, label) =>
        html`<button type="button" class="${['k-chip', 'rd-pill', v[name] === value ? 'on' : '']}" data-do="rd-set" data-name="${name}" data-value="${value}" aria-pressed="${v[name] === value}">${label}</button>`;
      const tpl = datos.template;
      render(
        root,
        html`<section class="rd k-page">
          <header class="k-head"><div><p class="k-eyebrow">Ajustes · Resumen diario</p><h1>Resumen diario</h1><p class="k-lead">Cada noche te llega cómo le fue al día a cada marca y qué toca mañana. Nada de esto sale a clientes: sólo a ti.</p></div></header>
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${when(
            !datos.brands.length,
            () =>
              empty({
                title: 'Todavía no tienes marcas',
                text: 'Pide a administración que te dé acceso a una marca para recibir su resumen.',
              }),
            () => html`
              <div class="rd-grid">
                <div class="rd-col">
                  <div class="k-card rd-block">
                    <h3>Cuándo y a quién</h3>
                    <label class="rd-switch"><input type="checkbox" data-do="rd-check" data-name="enabled" ${attrs({ checked: v.enabled })} /><span>${v.enabled ? 'Encendido' : 'Apagado'}</span></label>
                    <div class="rd-row"><span class="rd-label">Hora</span><select class="k-input rd-hour" data-do="rd-select" data-name="hour" aria-label="Hora del resumen">${HORAS.map(h => html`<option value="${h}" ${attrs({ selected: h === Number(v.hour) })}>${horaTexto(h)}</option>`)}</select><small>hora de la marca (Operación → Horarios)</small></div>
                    <div class="rd-row"><span class="rd-label">Marcas</span><span class="rd-pills">${pill('scope', 'per_brand', 'Todas, una por marca')}${pill('scope', 'single', 'Un solo mensaje')}${pill('scope', 'brand', 'Sólo una')}</span></div>
                    ${when(
                      v.scope === 'brand',
                      () =>
                        html`<div class="rd-row"><span class="rd-label">Cuál</span><select class="k-input" data-do="rd-select" data-name="brandId" aria-label="Marca">${datos.brands.map(b => html`<option value="${b.id}" ${attrs({ selected: b.id === v.brandId })}>${b.name}</option>`)}</select></div>`,
                    )}
                  </div>
                  <div class="k-card rd-block">
                    <h3>Qué incluye</h3>
                    <div class="rd-checks">${PARTES.map(([k, l]) => html`<label class="rd-check ${v.parts[k] ? 'on' : ''}"><input type="checkbox" data-do="rd-part" data-name="${k}" ${attrs({ checked: Boolean(v.parts[k]) })} /><span>${l}</span></label>`)}</div>
                  </div>
                  <div class="k-card rd-block">
                    <h3>Cómo llega</h3>
                    <div class="rd-pills">${pill('channel', 'app', 'Aviso en la app del CRM')}${pill('channel', 'whatsapp', 'WhatsApp real · plantilla «resumen_diario»')}</div>
                    ${when(
                      v.channel === 'whatsapp',
                      () => html`
                        <div class="rd-row"><span class="rd-label">A tu número</span><input class="k-input" type="tel" inputmode="numeric" data-do="rd-input" data-name="phone" placeholder="${datos.settings.phoneMasked || '52 1 55 1234 5678'}" value="${v.phone}" aria-label="Tu número de WhatsApp con clave de país" /><small>${datos.settings.phoneMasked ? 'Guardado: ' + datos.settings.phoneMasked + '. Escribe otro para cambiarlo.' : 'Con clave de país, sólo dígitos.'}</small></div>
                        <div class="k-notice k-notice--warn rd-warn">Como el mensaje lo inicia el negocio, WhatsApp exige que vaya como <b>plantilla aprobada por Meta</b>. Da de alta en Conectores → Plantillas una plantilla de utilidad llamada <code>${tpl.name}</code> con este cuerpo y mándala a aprobación; mientras no esté aprobada, el resumen te llega como aviso en la app.</div>
                        <pre class="rd-tpl">${tpl.body}</pre>
                        <ul class="rd-status">${tpl.brands.map(b => html`<li><b>${b.brandName}</b>: ${b.approved ? 'plantilla aprobada ✓' : 'sin plantilla aprobada'} · ${b.realNumber ? 'número real activo ✓' : 'sin número real'} · ${b.live ? 'WhatsApp real activo ✓' : 'WhatsApp real apagado'}</li>`)}</ul>
                      `,
                    )}
                  </div>
                  <div class="rd-actions">
                    <button type="button" class="k-btn k-btn--primary" data-do="rd-save" ${attrs({ 'aria-disabled': guardar.pending })}>${guardar.pending ? 'Guardando…' : 'Guardar'}</button>
                    <button type="button" class="k-btn" data-do="rd-send" ${attrs({ 'aria-disabled': enviando })}>${enviando ? 'Enviando…' : 'Mandarme uno ahora'}</button>
                    <small class="k-hint">Los números salen de las mismas definiciones de Analítica y de «Qué toca ahora»; nada se calcula aparte.</small>
                  </div>
                </div>
                <aside class="rd-col">
                  <div class="k-card rd-block rd-preview">
                    <h3>Así te llega</h3>
                    <div class="rd-bubble">${rico(datos.preview)}<span class="rd-time">${horaTexto(Number(v.hour))}</span></div>
                    <small class="k-hint">Con las cifras de hoy hasta este momento${v.scope === 'per_brand' && datos.brands.length > 1 ? ' (la primera marca; llega uno por marca)' : ''}.</small>
                  </div>
                  <div class="k-card rd-block">
                    <h3>Últimos envíos</h3>
                    ${when(
                      !datos.runs.length,
                      () => html`<p class="k-hint">Todavía no ha salido ninguno.</p>`,
                      () =>
                        html`<ul class="rd-runs">${datos.runs.map(r => html`<li class="${r.status === 'failed' ? 'bad' : ''}"><b>${r.brandName}</b> · ${momento(r.created_at)} · ${r.channel === 'whatsapp' ? 'WhatsApp' : 'aviso en la app'}${r.status === 'failed' ? ' · no salió' : ''}${r.detail ? html`<small>${r.detail}</small>` : ''}</li>`)}</ul>`,
                    )}
                  </div>
                </aside>
              </div>
            `,
          )}
        </section>`,
      );
    }

    function cambiar(name, value) {
      borrador = { ...valores(), [name]: value };
      recordar();
      pintar();
    }
    root.addEventListener('click', async event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el)) return;
      const d = el.dataset;
      if (d.do === 'rd-set') return cambiar(d.name, d.value);
      if (d.do === 'rd-save') {
        if (guardar.pending) return;
        const v = valores();
        try {
          const r = await guardar.run({
            ...v,
            hour: Number(v.hour),
            minute: Number(v.minute) || 0,
            expectedRevision: datos.settings.revision,
          });
          datos.settings = r.settings;
          borrador = null;
          recordar();
          aviso = {
            kind: 'ok',
            text: r.settings.enabled
              ? 'Guardado. Te llega cada día a las ' + horaTexto(r.settings.hour) + '.'
              : 'Guardado: el resumen queda apagado.',
          };
          await cargar();
          ctx.toast('Ajustes guardados.');
        } catch (e) {
          if (isAbort(e)) return;
          aviso = {
            kind: 'error',
            text: isStale(e)
              ? 'Alguien cambió estos ajustes mientras tanto. Recarga la pantalla.'
              : e.message || 'No se pudo guardar.',
          };
          pintar();
        }
        return;
      }
      if (d.do === 'rd-send') {
        if (enviando) return;
        enviando = true;
        pintar();
        try {
          const r = await mandar.run();
          const first = r.sent[0];
          aviso = {
            kind: first?.status === 'failed' ? 'error' : 'ok',
            text: first
              ? first.status === 'failed'
                ? first.detail
                : 'Listo: ' +
                  r.sent.length +
                  (r.sent.length === 1 ? ' resumen enviado' : ' resúmenes enviados') +
                  (first.channel === 'app' ? ' como aviso en la app' : ' por WhatsApp') +
                  (first.detail && first.channel === 'app' && valores().channel === 'whatsapp'
                    ? '. ' + first.detail
                    : '.')
              : 'No hay nada que mandar.',
          };
          ctx.toast('Resumen enviado.');
        } catch (e) {
          if (!isAbort(e)) aviso = { kind: 'error', text: e.message || 'No se pudo enviar.' };
        } finally {
          enviando = false;
        }
        await cargar();
      }
    });
    root.addEventListener('change', event => {
      const el = event.target.closest('[data-do]');
      if (!el) return;
      const d = el.dataset;
      if (d.do === 'rd-check') return cambiar(d.name, el.checked);
      if (d.do === 'rd-select') return cambiar(d.name, el.value);
      if (d.do === 'rd-part') {
        borrador = { ...valores(), parts: { ...valores().parts, [d.name]: el.checked } };
        recordar();
        pintar();
      }
    });
    root.addEventListener('input', event => {
      const el = event.target.closest('[data-do="rd-input"]');
      if (!el) return;
      borrador = { ...valores(), [el.dataset.name]: el.value };
      recordar();
    });

    pintar();
    cargar();
    return () => {
      vivo = false;
    };
  },
};

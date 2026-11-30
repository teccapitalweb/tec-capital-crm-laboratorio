/**
 * Pantalla «Reactivación» (docs/PLAN_REACTIVACION.md).
 *
 * Los que pidieron precio o informes y no compraron, retomados solos con una secuencia. Se eligen y se reactivan en lote
 * (reutiliza las secuencias, con su consentimiento); «Lo que se recupera» mide cuántos volvieron, pidieron inscribirse y
 * pagaron. Un interruptor por marca enciende la reactivación automática (sólo administración). Todo lo valida el servidor.
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort, isStale, mutation } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const money = (cents, currency = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency, maximumFractionDigits: 0 }).format((cents || 0) / 100);
const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
const initials = n =>
  String(n || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('') || '·';
const CHIPS = [
  ['all', 'Todos'],
  ['d3_7', 'Hace 3–7 días'],
  ['d7_30', 'Hace 7–30 días'],
  ['d30', 'Hace +30 días'],
];
const dayLabel = d => (d === 1 ? 'hace 1 día' : 'hace ' + d + ' días');

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let error = null;
    let aviso = null;
    let vivo = true;
    let filter = 'all';
    let bulkSeq = '';
    const sel = new Set();
    let autoBorrador = null;
    const reactivar = mutation((clientRef, body) => api.post('/api/reactivacion/enroll', { ...body, clientRef }));
    const guardarAuto = mutation((clientRef, body) => api.put('/api/reactivacion/settings', { ...body, clientRef }));

    async function cargar() {
      try {
        datos = await api.get('/api/reactivacion?brand=' + encodeURIComponent(ctx.brand || 'all'));
        error = null;
        if (!bulkSeq && datos.sequences[0]) bulkSeq = datos.sequences[0].id;
        for (const id of [...sel]) if (!datos.pool.items.some(i => i.id === id)) sel.delete(id);
      } catch (e) {
        if (isAbort(e)) return;
        error = e;
      }
      if (vivo) pintar();
    }

    const anchos = () => {
      for (const el of root.querySelectorAll('[data-w]'))
        el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w) || 0))}%`;
    };
    const autoVals = () => {
      const s = datos.settings;
      return (
        autoBorrador || {
          enabled: s.enabled,
          sequenceId: s.sequence_id || datos.sequences[0]?.id || '',
          minDays: s.min_days,
          dailyCap: s.daily_cap,
        }
      );
    };

    function pintar() {
      if (error) return render(root, failure({ text: 'No se pudo cargar la reactivación.', error, retry: cargar }));
      if (!datos) return render(root, loading('Cargando la reactivación…'));
      const { pool, sequences, recovered, settings } = datos;
      const items = pool.items.filter(i => filter === 'all' || i.bucket === filter);
      const rec = recovered;

      render(
        root,
        html`<section class="ra k-page">
          <header class="k-head">
            <div>
              <p class="k-eyebrow">Ventas · Reactivación</p>
              <h1>Reactivación</h1>
              <p class="k-lead">Los que pidieron precio o informes y no compraron. Retómalos solos con una secuencia de seguimiento.</p>
            </div>
          </header>
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${when(
            !sequences.length && !pool.total && !rec.reactivados,
            () =>
              empty({
                title: 'Nada que reactivar por ahora',
                text: 'Cuando alguien pida precio o informes y no compre, aparecerá aquí para retomarlo. Primero crea una secuencia de seguimiento en WhatsApp → Secuencias.',
              }),
            () => html`
              <div class="ra-hero">
                <div><div class="ra-cap">Por reactivar</div><div class="ra-big">${pool.total}</div></div>
                <div class="ra-sub">Pidieron precio o informes hace más de ${pool.minDays} ${pool.minDays === 1 ? 'día' : 'días'}, sin pedido y sin volver a escribir.</div>
                ${when(
                  settings,
                  () =>
                    html`<div class="ra-auto ${autoVals().enabled ? 'on' : ''}">
                      <div class="ra-auto-head">
                        <span><b>Reactivación automática</b><small>${autoVals().enabled ? 'Encendida' : 'Apagada'}${ctx.user?.role === 'admin' ? '' : ' · sólo administración'}</small></span>
                        ${when(
                          ctx.user?.role === 'admin',
                          () =>
                            html`<button type="button" class="ra-switch" data-do="ra-auto-toggle" role="switch" aria-checked="${autoVals().enabled}" aria-label="Reactivación automática"><i></i></button>`,
                        )}
                      </div>
                      ${when(
                        ctx.user?.role === 'admin' && autoVals().enabled,
                        () => html`<div class="ra-auto-cfg">
                          <label>Con la secuencia<select class="k-input" data-do="ra-auto-seq">${sequences.map(s => html`<option value="${s.id}" ${attrs({ selected: s.id === autoVals().sequenceId })}>${s.title}</option>`)}</select></label>
                          <label>Desde hace<input class="k-input" type="number" min="1" max="90" data-do="ra-auto-days" value="${autoVals().minDays}" /> días</label>
                          <label>Máx. por día<input class="k-input" type="number" min="1" max="500" data-do="ra-auto-cap" value="${autoVals().dailyCap}" /></label>
                          <button type="button" class="k-btn k-btn--primary" data-do="ra-auto-save" ${attrs({ 'aria-disabled': guardarAuto.pending })}>Guardar</button>
                        </div>`,
                      )}
                    </div>`,
                )}
              </div>
              ${when(
                settings && !settings.canRun,
                () =>
                  html`<div class="k-notice k-notice--warn" role="status">Para reactivar, <b>${settings.brandName}</b> necesita el asistente en modo <b>plantillas</b> o <b>autónomo</b> con la automatización encendida (Operación → Seguimientos). Si no, las secuencias no envían.</div>`,
              )}

              <div class="ra-grid">
                <div class="k-card ra-block">
                  <h2>A quién retomar</h2>
                  <p class="ra-note">Marca a quién reactivar · sólo se inscribe a quien dio su consentimiento y no está ya en una secuencia.</p>
                  <div class="ra-chips">
                    ${CHIPS.filter(([k]) => k === 'all' || pool.counts[k]).map(
                      ([k, l]) =>
                        html`<button type="button" class="k-chip ${filter === k ? 'on' : ''}" data-do="ra-filter" data-k="${k}" aria-pressed="${filter === k}">${l}<i>${pool.counts[k]}</i></button>`,
                    )}
                    ${when(
                      items.length,
                      () =>
                        html`<button type="button" class="ra-link" data-do="ra-all">${items.every(i => sel.has(i.id)) ? 'Quitar todos' : 'Marcar todos'}</button>`,
                    )}
                  </div>
                  ${when(
                    !items.length,
                    () => html`<p class="k-hint">Nada en este grupo. ✅</p>`,
                    () => html`<div class="ra-rows">
                      ${items.map(
                        i => html`<button type="button" class="ra-row ${sel.has(i.id) ? 'on' : ''}" data-do="ra-pick" data-id="${i.id}">
                          <span class="ra-ck" aria-hidden="true"></span>
                          <span class="ra-av">${initials(i.customerName)}</span>
                          <span class="ra-who"><b>${i.customerName}</b><small>${i.courseTitle} · ${i.channel} · ${i.intent}</small></span>
                          <span class="ra-when ${i.days >= 30 ? 'cold' : ''}">${dayLabel(i.days)}</span>
                        </button>`,
                      )}
                    </div>`,
                  )}
                  <div class="ra-bar">
                    <label class="ra-with">Retomarlos con<select class="k-input" data-do="ra-bulk-seq" ${attrs({ disabled: !sequences.length })}>${sequences.length ? sequences.map(s => html`<option value="${s.id}" ${attrs({ selected: s.id === bulkSeq })}>${s.title}</option>`) : html`<option>Sin secuencias encendidas</option>`}</select></label>
                    <span class="ra-bar-sp"></span>
                    <button type="button" class="k-btn k-btn--primary ra-go" data-do="ra-enroll" ${attrs({ 'aria-disabled': !sel.size || !sequences.length || reactivar.pending })}>${reactivar.pending ? 'Reactivando…' : 'Reactivar a los ' + sel.size + ' seleccionados'}</button>
                  </div>
                </div>

                <div class="k-card ra-block ra-rec">
                  <h2>Lo que se recupera</h2>
                  <p class="ra-note">De los reactivados en los últimos 30 días.</p>
                  <div class="ra-cap">Reactivados</div>
                  <div class="ra-big2">${rec.reactivados}</div>
                  <div class="ra-fun">
                    ${[
                      ['Volvieron a escribir', rec.volvieron, 'seq4'],
                      ['Pidieron inscribirse', rec.inscribirse, 'seq5'],
                      ['Pagaron', rec.pagaron, 'wa'],
                    ].map(
                      ([l, n, tone]) => html`<div class="ra-step">
                        <div class="ra-step-row"><span>${l}</span><b>${n}</b></div>
                        <div class="ra-fbar"><i class="ra-${tone}" data-w="${pct(n, rec.reactivados)}"></i></div>
                      </div>`,
                    )}
                  </div>
                  <div class="ra-money">${rec.pagaron ? money(rec.amountCents, rec.currency) + ' recuperados' : 'Aún sin pagos recuperados'}</div>
                </div>
              </div>
            `,
          )}
        </section>`,
      );
      anchos();
    }

    async function doEnroll() {
      if (reactivar.pending || !sel.size || !bulkSeq) return;
      try {
        const r = await reactivar.run({ conversationIds: [...sel], sequenceId: bulkSeq });
        sel.clear();
        const skipped = r.skipped.length;
        aviso = {
          kind: r.enrolled.length ? 'ok' : 'warn',
          text:
            (r.enrolled.length
              ? r.enrolled.length + (r.enrolled.length === 1 ? ' persona reactivada' : ' personas reactivadas')
              : 'No se reactivó a nadie') +
            (skipped ? ' · ' + skipped + ' se omitieron (ya en secuencia, sin consentimiento o ya con pedido)' : '') +
            '.',
        };
        ctx.toast('Reactivación enviada.');
        await cargar();
      } catch (e) {
        if (!isAbort(e)) {
          aviso = { kind: 'error', text: e.message || 'No se pudo reactivar.' };
          pintar();
        }
      }
    }
    async function doSaveAuto() {
      if (guardarAuto.pending) return;
      const v = autoVals();
      try {
        const r = await guardarAuto.run({
          brandId: datos.settings.brand_id,
          enabled: v.enabled,
          sequenceId: v.sequenceId,
          minDays: Number(v.minDays),
          dailyCap: Number(v.dailyCap),
          expectedRevision: datos.settings.revision,
        });
        datos.settings = { ...r.settings, brandName: datos.settings.brandName, canRun: datos.settings.canRun };
        autoBorrador = null;
        aviso = { kind: 'ok', text: r.settings.enabled ? 'Reactivación automática encendida.' : 'Guardado.' };
        ctx.toast('Ajustes guardados.');
        await cargar();
      } catch (e) {
        if (!isAbort(e)) {
          aviso = {
            kind: 'error',
            text: isStale(e) ? 'Alguien cambió el ajuste. Recarga.' : e.message || 'No se pudo guardar.',
          };
          pintar();
        }
      }
    }

    root.addEventListener('click', event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el)) return;
      const d = el.dataset;
      if (d.do === 'ra-filter') {
        filter = d.k;
        return pintar();
      }
      if (d.do === 'ra-pick') {
        sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id);
        return pintar();
      }
      if (d.do === 'ra-all') {
        const shown = datos.pool.items.filter(i => filter === 'all' || i.bucket === filter);
        const every = shown.every(i => sel.has(i.id));
        for (const i of shown) every ? sel.delete(i.id) : sel.add(i.id);
        return pintar();
      }
      if (d.do === 'ra-enroll') return doEnroll();
      if (d.do === 'ra-auto-toggle') {
        autoBorrador = { ...autoVals(), enabled: !autoVals().enabled };
        return pintar();
      }
      if (d.do === 'ra-auto-save') return doSaveAuto();
    });
    root.addEventListener('change', event => {
      const el = event.target.closest('[data-do]');
      if (!el) return;
      const d = el.dataset;
      if (d.do === 'ra-bulk-seq') {
        bulkSeq = el.value;
        return pintar();
      }
      if (d.do === 'ra-auto-seq') autoBorrador = { ...autoVals(), sequenceId: el.value };
      if (d.do === 'ra-auto-days') autoBorrador = { ...autoVals(), minDays: el.value };
      if (d.do === 'ra-auto-cap') autoBorrador = { ...autoVals(), dailyCap: el.value };
    });

    pintar();
    cargar();
    return () => {
      vivo = false;
    };
  },
};

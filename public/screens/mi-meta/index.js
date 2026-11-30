/**
 * Pantalla «Mi meta» (docs/PLAN_MI_META.md).
 *
 * El tablero del vendedor: sumando sus marcas (las que puede ver en la bandeja), cómo va este mes contra su meta
 * —inscripciones y monto—, el embudo del mes y «Para llegar a la meta» (los tres chats más cerca de venderse, de «Qué
 * toca ahora»). La meta la pone cada quien por marca, abajo. Todo lo calcula el servidor (/api/metas) con las mismas
 * definiciones de Analítica; aquí sólo se pinta. Un toque en «Para llegar a la meta» abre esa conversación.
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort, isStale, mutation } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const money = (cents, currency = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency, maximumFractionDigits: 0 }).format((cents || 0) / 100);
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
// Color de cada marca: una clase de tono (la hoja define --tone con un color de gráfica, igual en claro y oscuro). El
// kit no admite colores ni anchos interpolados en style=, así que van por clase (color) y data-w (ancho, lo fija anchos()).
const TONES = 6;
const tone = i => 'mm-tone-' + (i % TONES);
// Ancho de las barras: un atributo, no un estilo en línea (reglas del kit y CSP). Se corre tras cada pintado.
function anchos(root) {
  for (const el of root.querySelectorAll('[data-w]'))
    el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w) || 0))}%`;
}
const CHIP = {
  done: ['ok', 'Meta cumplida 🎉'],
  ok: ['ok', 'Vas a buen ritmo'],
  warn: ['warn', 'Le falta empuje'],
  bad: ['bad', 'Atención'],
  none: ['soft', 'Sin meta'],
};
const chip = state => CHIP[state] || CHIP.none;

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let error = null;
    let aviso = null;
    let vivo = true;
    let abrirMetas = ctx.keep.get('abrirMetas') ?? false; // ¿está abierto el editor de metas?
    const borrador = ctx.keep.get('borrador') ?? {}; // {brandId: {enrollments, amount}} que la persona escribe
    // mutation inyecta el clientRef como primer argumento; el servidor lo ignora, pero así el reintento no duplica.
    const guardar = mutation((clientRef, brandId, cuerpo) =>
      api.put('/api/metas/' + brandId, { ...cuerpo, clientRef }),
    );

    async function cargar() {
      try {
        datos = await api.get('/api/metas');
        error = null;
      } catch (e) {
        if (isAbort(e)) return;
        error = e;
      }
      if (vivo) pintar();
    }

    const valor = (b, campo) => {
      const d = borrador[b.id];
      if (d && campo in d) return d[campo];
      return campo === 'enrollments' ? b.goalEnrollments || '' : b.goalAmountCents ? b.goalAmountCents / 100 : '';
    };

    function heroCol(cap, big, small, done, goal, extra) {
      return html`<div class="mm-hcol">
        <div class="mm-cap">${cap}</div>
        <div class="mm-big">${big}${small ? html`<small>${small}</small>` : ''}</div>
        ${extra || ''}
        ${when(goal > 0, () => html`<div class="mm-bar"><i data-w="${pct(done, goal)}"></i></div>`)}
      </div>`;
    }

    function pintar() {
      if (error) return render(root, failure({ text: 'No se pudo cargar tu meta.', error, retry: cargar }));
      if (!datos) return render(root, loading('Cargando tu meta…'));
      const { month, totals, brands, funnel, todo } = datos;
      const sinMeta = !totals.goalEnrollments && !totals.goalAmountCents;
      const [chipCls, chipText] = chip(totals.state);
      const falta = Math.max(0, totals.goalEnrollments - totals.inscritos);
      const f = funnel;

      render(
        root,
        html`<section class="mm k-page">
          <header class="k-head">
            <div>
              <p class="k-eyebrow">Resultados · Mi meta</p>
              <h1>Mi meta</h1>
              <p class="k-lead">Cómo voy este mes — ${cap(month.label)} — sumando ${brands.length === 1 ? 'mi consultora' : 'mis ' + brands.length + ' consultoras'}.</p>
            </div>
          </header>
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${when(
            !brands.length,
            () =>
              empty({
                title: 'Todavía no tienes marcas',
                text: 'Pide a administración que te dé acceso a una consultora para ver tu meta.',
              }),
            () => html`
              <div class="mm-hero">
                ${heroCol(
                  'Inscripciones del mes',
                  totals.inscritos,
                  totals.goalEnrollments ? ' / ' + totals.goalEnrollments : '',
                  totals.inscritos,
                  totals.goalEnrollments,
                  totals.goalEnrollments
                    ? html`<div class="mm-sub">${falta > 0 ? html`Te faltan <b>${falta}</b> para tu meta` : '¡Meta alcanzada!'}</div>`
                    : html`<div class="mm-sub">Pon tu meta abajo para ver tu avance</div>`,
                )}
                ${heroCol(
                  'Vendido',
                  money(totals.amountCents, totals.currency),
                  '',
                  totals.amountCents,
                  totals.goalAmountCents,
                  totals.goalAmountCents
                    ? html`<div class="mm-sub">de ${money(totals.goalAmountCents, totals.currency)} de meta</div>`
                    : html`<div class="mm-sub">${totals.inscritos ? 'este mes' : 'aún sin pagos este mes'}</div>`,
                )}
                <div class="mm-hcol">
                  <div class="mm-cap">${month.remaining === 0 ? 'Hoy' : 'Quedan'}</div>
                  <div class="mm-big mm-days">${month.remaining === 0 ? 'Último día' : month.remaining + (month.remaining === 1 ? ' día' : ' días')}</div>
                  <div class="mm-sub">${totals.perDay ? 'Ritmo: ' + totals.perDay + ' por día' : 'Sin inscripciones aún'}</div>
                  <span class="mm-chip mm-chip--${chipCls}">● ${sinMeta ? 'Pon tu meta' : chipText}</span>
                </div>
              </div>

              <div class="mm-grid">
                <div class="k-card mm-block">
                  <h2>Mis consultoras</h2>
                  <p class="mm-note">Inscripciones vs. meta de cada marca este mes · toca una para ir a sus conversaciones.</p>
                  <div class="mm-brands">
                    ${brands.map((b, i) => {
                      const [cls, text] = chip(b.state);
                      return html`<button type="button" class="mm-brand" data-do="mm-open" data-brand="${b.id}" title="Ir a las conversaciones de ${b.name}">
                        <span class="mm-bname"><span class="mm-dot ${tone(i)}"></span>${b.name}</span>
                        <span class="mm-bprog">
                          <span class="mm-bbar"><i class="${tone(i)}" data-w="${pct(b.inscritos, b.goalEnrollments)}"></i></span>
                          <span class="mm-bmeta">${b.goalEnrollments ? html`<b>${b.inscritos}</b> / ${b.goalEnrollments} inscritos` : html`<b>${b.inscritos}</b> inscritos`} · <b>${money(b.amountCents, b.currency)}</b></span>
                        </span>
                        <span class="mm-state mm-state--${cls}">${text}</span>
                      </button>`;
                    })}
                  </div>
                </div>

                <div class="k-card mm-block">
                  <h2>El embudo del mes</h2>
                  <p class="mm-note">De cuántos chats salen las inscripciones · las ${brands.length} ${brands.length === 1 ? 'marca' : 'marcas'} juntas.</p>
                  <div class="mm-funnel">
                    ${[
                      ['Conversaciones nuevas', f.conversations, 'seq2', f.conversations, null],
                      ['Pidieron precio', f.price, 'seq3', f.conversations, 'pidió precio'],
                      ['Pidieron inscribirse', f.enroll, 'seq4', f.price, 'pidió inscribirse'],
                      ['Inscritos', f.inscritos, 'seq5', f.enroll, 'pagó'],
                    ].map(
                      ([label, n, step, prev, verbo]) => html`
                        ${when(verbo, () => html`<div class="mm-conv">↓ ${pct(n, prev)}% ${verbo}</div>`)}
                        <div class="mm-fstep">
                          <div class="mm-frow"><span class="mm-flabel">${label}</span><b class="mm-fval">${n}</b></div>
                          <div class="mm-fbar"><i class="mm-${step}" data-w="${pct(n, f.conversations)}"></i></div>
                        </div>
                      `,
                    )}
                  </div>

                  <h2 class="mm-h2b">Para llegar a la meta</h2>
                  <p class="mm-note">Lo que más cerca está de volverse venta.</p>
                  ${when(
                    !todo.length,
                    () => html`<p class="k-hint">Nada urgente ahora mismo. ✅</p>`,
                    () => html`<div class="mm-todo">
                      ${todo.map(
                        t => html`<div class="mm-task">
                          <span class="mm-tdot mm-tdot--${t.action}"></span>
                          <span class="mm-tt"><span class="mm-t1">${t.label} · ${t.customerName}</span><span class="mm-t2">${t.brandName}${t.courseTitle ? ' · ' + t.courseTitle : ''}</span></span>
                          <button type="button" class="k-btn k-btn--primary mm-go" data-do="mm-todo" data-id="${t.id}">${t.actionLabel}</button>
                        </div>`,
                      )}
                    </div>`,
                  )}
                </div>
              </div>

              <div class="k-card mm-block mm-goals ${abrirMetas ? 'open' : ''}">
                <button type="button" class="mm-goals-head" data-do="mm-toggle" aria-expanded="${abrirMetas}">
                  <span><b>Ajustar mis metas</b> · lo que quiero lograr cada mes en cada consultora</span>
                  <span class="mm-caret">${abrirMetas ? '▾' : '▸'}</span>
                </button>
                ${when(
                  abrirMetas,
                  () => html`<div class="mm-goals-body">
                    ${brands.map(
                      (b, i) => html`<div class="mm-goal" data-brand="${b.id}">
                        <span class="mm-bname"><span class="mm-dot ${tone(i)}"></span>${b.name}</span>
                        <label class="mm-gfield"><span>Inscripciones / mes</span><input class="k-input" type="number" min="0" inputmode="numeric" data-do="mm-input" data-brand="${b.id}" data-field="enrollments" value="${valor(b, 'enrollments')}" placeholder="0" /></label>
                        <label class="mm-gfield"><span>Monto / mes (MXN)</span><input class="k-input" type="number" min="0" inputmode="numeric" data-do="mm-input" data-brand="${b.id}" data-field="amount" value="${valor(b, 'amount')}" placeholder="0" /></label>
                        <button type="button" class="k-btn k-btn--primary mm-gsave" data-do="mm-save" data-brand="${b.id}" ${attrs({ 'aria-disabled': guardar.pending })}>Guardar</button>
                      </div>`,
                    )}
                    <p class="k-hint">Tu meta es mensual: el tablero mide el mes en curso contra ella. Cada quien pone la suya; nadie más la ve.</p>
                  </div>`,
                )}
              </div>
            `,
          )}
        </section>`,
      );
      anchos(root);
    }

    root.addEventListener('click', async event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el)) return;
      const d = el.dataset;
      if (d.do === 'mm-open') return ctx.go?.('inbox');
      if (d.do === 'mm-todo') return ctx.openConversation?.(d.id);
      if (d.do === 'mm-toggle') {
        abrirMetas = !abrirMetas;
        ctx.keep.set('abrirMetas', abrirMetas);
        return pintar();
      }
      if (d.do === 'mm-save') {
        if (guardar.pending) return;
        const b = datos.brands.find(x => x.id === d.brand);
        if (!b) return;
        const edit = borrador[d.brand] || {};
        const enrollments = Number(edit.enrollments ?? b.goalEnrollments) || 0;
        const amount = Number(edit.amount ?? (b.goalAmountCents ? b.goalAmountCents / 100 : 0)) || 0;
        try {
          const r = await guardar.run(d.brand, { enrollments, amount, expectedRevision: b.revision });
          delete borrador[d.brand];
          ctx.keep.set('borrador', borrador);
          aviso = { kind: 'ok', text: 'Meta guardada para ' + r.brand.name + '.' };
          ctx.toast('Meta guardada.');
          await cargar();
        } catch (e) {
          if (isAbort(e)) return;
          aviso = {
            kind: 'error',
            text: isStale(e)
              ? 'Alguien cambió esta meta mientras tanto. Recarga la pantalla.'
              : e.message || 'No se pudo guardar.',
          };
          pintar();
        }
      }
    });
    root.addEventListener('input', event => {
      const el = event.target.closest('[data-do="mm-input"]');
      if (!el) return;
      const { brand, field } = el.dataset;
      borrador[brand] = { ...(borrador[brand] || {}), [field]: el.value };
      ctx.keep.set('borrador', borrador);
    });

    pintar();
    cargar();
    return () => {
      vivo = false;
    };
  },
};

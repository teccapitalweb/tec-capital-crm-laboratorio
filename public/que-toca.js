// «Qué toca ahora» (docs/PLAN_QUE_TOCA_AHORA.md): el bloque arriba de la lista de Conversaciones con lo que vende primero
// (chips por motivo, tarjetas en orden de urgencia y un botón con el siguiente paso) y la franja en el chat con la misma
// razón y sus botones. Sólo lee /api/que-toca; las acciones son las de siempre del chat (responder, Cobrar, la franja de
// venta, Respuestas). Acciones con el prefijo «qt-». Sólo para el equipo.
window.createQueTocaUI = function ({ state, api, esc, icon, toast, open }) {
  const $ = s => document.querySelector(s);
  const KINDS = [
    ['all', 'Todo'],
    ['hot', 'Dudando'],
    ['wait', 'Sin respuesta'],
    ['price', 'Pidió precio'],
    ['think', 'Lo pensó'],
    ['pay', 'Pago'],
    ['access', 'Accesos'],
  ];
  const ICON = {
    hot: 'flame',
    wait: 'clock-3',
    price: 'credit-card',
    think: 'message-square',
    pay: 'receipt',
    access: 'key-round',
  };
  let data = null; // última respuesta de /api/que-toca
  let filter = 'all';
  let expanded = false;
  let loading = null;
  // Plegado por persona (se recuerda en este navegador): sólo la cabecera con el contador.
  let collapsed = (() => {
    try {
      return localStorage.getItem('tc-qt-collapsed') === '1';
    } catch {
      return false;
    }
  })();
  const byId = new Map();

  const card = it =>
    `<div class="qt-card" data-kind="${esc(it.kind)}" data-id="${esc(it.id)}"><button type="button" class="qt-open" data-action="qt-open" data-id="${esc(it.id)}"><span class="qt-av">${esc(initials(it.customerName))}</span><span class="qt-who"><b>${esc(it.customerName)}</b><small>${esc(it.courseTitle)}${it.agentName ? ' · atiende ' + esc(it.agentName) : it.auto ? ' · automática' : ''}</small><span class="qt-why ${esc(it.kind)}">${icon(ICON[it.kind] || 'zap')}${esc(it.label)}</span></span></button><button type="button" class="qt-do${it.kind === 'think' ? ' ghost' : ''}" data-action="qt-act" data-id="${esc(it.id)}" data-act="${esc(it.action)}">${esc(it.actionLabel)}</button></div>`;
  const initials = name =>
    String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(w => w[0].toUpperCase())
      .join('') || '·';

  function paint() {
    const box = $('#que-toca');
    if (!box) return;
    if (!data || !data.total) {
      box.innerHTML = data
        ? `<div class="qt qt-empty"><span>${icon('zap')}</span><b>Qué toca ahora</b><small>Nada urgente por ahora: todo contestado y sin pagos pendientes.</small></div>`
        : '';
      window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
      return;
    }
    const items = data.items.filter(i => filter === 'all' || i.kind === filter);
    const shown = expanded ? items : items.slice(0, 6);
    const head = `<button type="button" class="qt-head" data-action="qt-toggle" aria-expanded="${!collapsed}">${icon('zap')}<b>Qué toca ahora</b><span class="qt-n">${data.total} por atender</span>${icon(collapsed ? 'chevron-down' : 'chevron-up')}</button>`;
    if (collapsed) {
      box.innerHTML = `<div class="qt qt-collapsed" role="region" aria-label="Qué toca ahora">${head}</div>`;
      window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
      return;
    }
    box.innerHTML = `<div class="qt" role="region" aria-label="Qué toca ahora">${head}<div class="qt-chips">${KINDS.filter(
      ([k]) => k === 'all' || data.counts[k],
    )
      .map(
        ([k, l]) =>
          `<button type="button" class="qt-chip${filter === k ? ' on' : ''}" data-action="qt-filter" data-kind="${k}" aria-pressed="${filter === k}">${esc(l)}<i>${data.counts[k]}</i></button>`,
      )
      .join(
        '',
      )}</div><div class="qt-cards">${shown.map(card).join('') || '<p class="qt-none">Nada en este grupo.</p>'}</div>${items.length > 6 ? `<button type="button" class="qt-more" data-action="qt-more">${expanded ? 'Ver menos' : 'Ver todo lo pendiente · ' + items.length}</button>` : ''}</div>`;
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
  }
  // Carga (o recarga) la lista; con varias llamadas seguidas sólo corre una.
  async function load() {
    if (!$('#que-toca')) return;
    if (loading) return loading;
    loading = (async () => {
      try {
        const brand = state.brand || 'all';
        data = await api('/api/que-toca?brand=' + encodeURIComponent(brand) + '&limit=100');
        byId.clear();
        for (const it of data.items) byId.set(it.id, it);
      } catch {
        data = data || null;
      } finally {
        loading = null;
      }
      paint();
      if (state.selected) mount(state.selected);
    })();
    return loading;
  }
  // La franja del chat: la misma razón de la tarjeta, con sus botones, sobre el cuadro de texto.
  async function mount(id) {
    const box = $('#conv-next');
    if (!box) return;
    box.dataset.id = id;
    let it = byId.get(id);
    if (it === undefined) {
      try {
        it = (await api('/api/que-toca/conversations/' + id)).item;
      } catch {
        it = null;
      }
      if (box.dataset.id !== id) return;
    }
    if (!it) {
      box.innerHTML = '';
      return;
    }
    const second =
      it.action === 'reply'
        ? `<button type="button" class="btn" data-action="qr-open">Respuestas rápidas</button><button type="button" class="btn primary" data-action="pay-new">Cobrar</button>`
        : it.action === 'charge'
          ? `<button type="button" class="btn" data-template="price">Mandar precio otra vez</button><button type="button" class="btn primary" data-action="pay-new">Cobrar</button>`
          : it.action === 'followup'
            ? `<button type="button" class="btn" data-template="schedule">Mandar fechas</button><button type="button" class="btn primary" data-action="qr-open">Respuestas rápidas</button>`
            : `<button type="button" class="btn primary" data-action="qt-act" data-id="${esc(it.id)}" data-act="${esc(it.action)}">${esc(it.actionLabel)}</button>`;
    box.innerHTML = `<div class="qt-next ${esc(it.kind)}" role="group" aria-label="Qué toca ahora en esta conversación">${icon(ICON[it.kind] || 'zap')}<span><b>${esc(it.label)}</b><small>${esc(hint(it))}</small></span><span class="qt-next-actions">${second}</span></div><div class="sp-slot" id="conv-next-sp"></div>`;
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
    mountNext(id);
  }

  // «Siguiente paso de venta» (docs/PLAN_SIGUIENTE_PASO.md): bajo la franja, la IA redacta el mensaje para retomar a quien
  // se quedó callado (sólo precio / lo pensó / sin respuesta). Redactar cuesta IA y es a petición; enviar lo hace el
  // compositor de siempre (una persona). Estado por conversación en memoria.
  const spByConv = new Map();
  const rich = t =>
    esc(String(t || ''))
      .replace(/\n/g, '<br>')
      .replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  function spCardHtml(id, v, ui) {
    if (!v || !v.eligible || (ui && ui.state === 'hidden')) return '';
    const name = esc(firstNameOf(v.customerName));
    const head = `<div class="sp-head"><span class="sp-spark">${icon('sparkles')}</span><b>Siguiente paso</b><span class="sp-ia">Automatización · IA</span></div>`;
    if (ui && ui.state === 'loading')
      return `<div class="sp-card" data-id="${esc(id)}">${head}<p class="sp-reason">${icon('loader-circle')} Redactando con la IA…</p></div>`;
    if (ui && ui.state === 'off')
      return `<div class="sp-card" data-id="${esc(id)}">${head}<p class="sp-reason">${esc(ui.detail || 'La IA no dejó un mensaje.')}</p><div class="sp-acts"><button type="button" class="btn" data-action="qt-sp-draft" data-id="${esc(id)}">Reintentar</button><button type="button" class="btn ghost" data-action="qt-sp-dismiss" data-id="${esc(id)}">Cerrar</button></div></div>`;
    const draft = (ui && ui.draft) || v.draft;
    if (draft)
      return `<div class="sp-card" data-id="${esc(id)}">${head}<div class="sp-label">Así le llega</div><div class="sp-preview">${rich(draft.text)}</div><div class="sp-acts"><button type="button" class="btn primary" data-action="qt-sp-send" data-id="${esc(id)}">${icon('send')} Enviar</button><button type="button" class="btn" data-action="qt-sp-edit" data-id="${esc(id)}">Editar y enviar</button><button type="button" class="btn ghost" data-action="qt-sp-regen" data-id="${esc(id)}">${icon('refresh-cw')} Otra versión</button><button type="button" class="btn ghost" data-action="qt-sp-dismiss" data-id="${esc(id)}">Descartar</button></div><p class="sp-note">Redactado con el precio, la promoción y las fechas del catálogo. Nunca inventa datos ni confirma pagos. Tú decides antes de enviar; cuenta contra tu tope mensual de IA.</p></div>`;
    return `<div class="sp-card sp-idle" data-id="${esc(id)}">${head}<p class="sp-reason">La IA puede redactar el mensaje para retomar a <b>${name}</b>.</p><div class="sp-acts"><button type="button" class="btn primary" data-action="qt-sp-draft" data-id="${esc(id)}">${icon('sparkles')} Redactar siguiente paso</button><button type="button" class="btn ghost" data-action="qt-sp-dismiss" data-id="${esc(id)}">Ahora no</button></div></div>`;
  }
  const firstNameOf = n =>
    String(n || '')
      .trim()
      .split(/\s+/)[0] || 'esta persona';
  function spRender(id) {
    const slot = $('#conv-next-sp');
    if (!slot || $('#conv-next')?.dataset.id !== id) return;
    const ui = spByConv.get(id);
    slot.innerHTML = spCardHtml(id, ui?.view, ui);
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
  }
  async function mountNext(id) {
    let ui = spByConv.get(id);
    if (!ui || !ui.view) {
      try {
        const view = await api('/api/siguiente-paso/conversations/' + id);
        ui = { ...(spByConv.get(id) || {}), view };
        spByConv.set(id, ui);
      } catch {
        return;
      }
    }
    spRender(id);
  }
  async function spGenerate(id) {
    const ui = spByConv.get(id) || {};
    spByConv.set(id, { ...ui, state: 'loading' });
    spRender(id);
    try {
      const r = await api('/api/siguiente-paso/conversations/' + id + '/draft', { method: 'POST', body: {} });
      if (r.draft) spByConv.set(id, { ...spByConv.get(id), state: 'ready', draft: r.draft });
      else spByConv.set(id, { ...spByConv.get(id), state: 'off', detail: r.detail });
    } catch (e) {
      spByConv.set(id, { ...spByConv.get(id), state: 'off', detail: e.message || 'No se pudo redactar.' });
    }
    spRender(id);
  }
  function spSend(id, editOnly) {
    const ui = spByConv.get(id);
    const text = ui?.draft?.text || ui?.view?.draft?.text;
    if (!text || state.selected !== id) return;
    const ta = document.getElementById('message-input');
    state.drafts[id] = text;
    if (ta) {
      ta.value = text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (editOnly) {
      ta?.focus();
      return;
    }
    document.getElementById('message-form')?.requestSubmit();
    spByConv.set(id, { ...ui, state: 'hidden' });
    spRender(id);
  }
  async function spDismiss(id) {
    spByConv.set(id, { ...(spByConv.get(id) || {}), state: 'hidden' });
    spRender(id);
    try {
      await api('/api/siguiente-paso/conversations/' + id + '/dismiss', { method: 'POST', body: {} });
    } catch {
      // sin conexión: queda oculto sólo en esta vista
    }
  }
  const hint = it =>
    ({
      hot: 'Está dudando y el asistente ya le contestó. Es el momento de que una persona entre a resolverle la duda y cerrar la venta.',
      wait: 'Su último mensaje sigue sin respuesta. Siguiente: contestar y, si quiere inscribirse, mandarle el enlace de pago.',
      price: 'Ya vio el precio y no tiene pedido. Siguiente: mandarle el enlace de pago o resolver lo que la frena.',
      think:
        'Quedó en pensarlo y no volvió a escribir. Siguiente: un mensaje corto con las fechas o la promoción vigente.',
      pay: 'Mandó su comprobante y hay que confirmarlo. La franja de abajo lo muestra leído por la IA.',
      access:
        'El pago ya está confirmado, pero sus accesos no han salido. Siguiente: enviárselos desde la franja de abajo.',
    })[it.kind] || '';
  function focusInput() {
    const input = $('#message-input');
    if (input) input.focus({ preventScroll: true });
  }
  async function action(name, element) {
    if (name === 'qt-filter') {
      filter = element.dataset.kind || 'all';
      expanded = false;
      paint();
      return;
    }
    if (name === 'qt-toggle') {
      collapsed = !collapsed;
      try {
        localStorage.setItem('tc-qt-collapsed', collapsed ? '1' : '0');
      } catch {
        // sin almacenamiento local: sólo para esta vista
      }
      paint();
      return;
    }
    if (name === 'qt-more') {
      expanded = !expanded;
      paint();
      return;
    }
    const id = element.dataset.id;
    if (!id) return;
    if (name === 'qt-sp-draft' || name === 'qt-sp-regen') return spGenerate(id);
    if (name === 'qt-sp-send') return spSend(id, false);
    if (name === 'qt-sp-edit') return spSend(id, true);
    if (name === 'qt-sp-dismiss') return spDismiss(id);
    if (name === 'qt-open') {
      await open(id);
      return;
    }
    if (name === 'qt-act') {
      const act = element.dataset.act;
      if (state.selected !== id) await open(id);
      if (act === 'reply') return focusInput();
      if (act === 'charge') return $('.quick-replies [data-action="pay-new"]')?.click();
      if (act === 'followup') return $('.quick-replies [data-action="qr-open"]')?.click();
      if (act === 'review' || act === 'access') {
        const strip = $('#conv-sale');
        if (strip) strip.scrollIntoView({ block: 'nearest' });
        const send = $('#conv-sale [data-action="sale-send"]');
        if (act === 'access' && send) send.click();
        else if (!strip?.innerHTML) toast('La franja de la venta aparece en un momento.');
      }
    }
  }
  return { load, mount, action, paint };
};

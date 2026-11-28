// «Qué toca ahora» (docs/PLAN_QUE_TOCA_AHORA.md): el bloque arriba de la lista de Conversaciones con lo que vende primero
// (chips por motivo, tarjetas en orden de urgencia y un botón con el siguiente paso) y la franja en el chat con la misma
// razón y sus botones. Sólo lee /api/que-toca; las acciones son las de siempre del chat (responder, Cobrar, la franja de
// venta, Respuestas). Acciones con el prefijo «qt-». Sólo para el equipo.
window.createQueTocaUI = function ({ state, api, esc, icon, toast, open }) {
  const $ = s => document.querySelector(s);
  const KINDS = [
    ['all', 'Todo'],
    ['wait', 'Sin respuesta'],
    ['price', 'Pidió precio'],
    ['think', 'Lo pensó'],
    ['pay', 'Pago'],
    ['access', 'Accesos'],
  ];
  const ICON = { wait: 'clock-3', price: 'credit-card', think: 'message-square', pay: 'receipt', access: 'key-round' };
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
    box.innerHTML = `<div class="qt-next ${esc(it.kind)}" role="group" aria-label="Qué toca ahora en esta conversación">${icon(ICON[it.kind] || 'zap')}<span><b>${esc(it.label)}</b><small>${esc(hint(it))}</small></span><span class="qt-next-actions">${second}</span></div>`;
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
  }
  const hint = it =>
    ({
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

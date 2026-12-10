window.createOperationsUI = function ({
  state,
  api,
  esc,
  icon,
  icons,
  showModal,
  swapPage,
  toast,
  refresh,
  setView,
  selectConversation,
}) {
  const recipesUI = window.createRecipesUI({ state, api, esc, icon, showModal, toast }),
    simulatorUI = window.createSimulatorUI({ state, api, esc, icon, showModal, toast }),
    paymentsUI = window.createPaymentsUI({ state, api, esc, icon, showModal, toast }),
    connectorsUI = window.createConnectorsUI({ state, api, esc, icon, showModal, toast }),
    certificatesUI = window.createCertificatesUI({
      state,
      api,
      esc,
      icon,
      showModal,
      toast,
      refreshCoordination: () => coordinationUI.refreshDetail(),
    }),
    coordinationUI = window.createCoordinationUI({
      state,
      api,
      esc,
      icon,
      showModal,
      toast,
      certificates: certificatesUI,
      openChat: async id => {
        document.querySelector('#modal').close();
        state.channel = 'all';
        state.filter = 'all';
        state.query = '';
        setView('inbox');
        await selectConversation(id);
      },
    }),
    financeUI = window.createFinanceUI({ state, api, esc, icon, showModal, toast }),
    legacyUI = window.createLegacyUI({ state, api, esc, icon, showModal, toast }),
    campaignsUI = window.createCampaignsUI({ state, api, esc, icon, showModal, toast });
  const alliesUI = window.createAlliesUI({ state, api, esc, icon, showModal, toast });
  const integrationsUI = window.createIntegrationsUI({ state, api, esc, icon, showModal, toast });
  const aiStatusUI = window.createAiStatusUI({ state, api, esc, icon });
  const flowsUI = window.createFlowsUI({ state, api, esc, icon, toast });
  let alliesAllowed = null; // función de RH o administración; se consulta una vez por sesión
  const adsUI = window.createAdsUI({ state, api, esc, icon, showModal, toast });
  let adsAllowed = null; // función de trafiquer o administración; se consulta una vez por sesión
  const readinessUI = window.createReadinessUI({
    state,
    api,
    esc,
    icon,
    toast,
    go: async (view, t) => {
      if (view === 'operations') {
        configDirty = false;
        tab = t || 'queue';
        offset = 0;
        await render();
        document.querySelector('#page .content-page')?.scrollTo(0, 0);
      } else setView(view);
    },
  });
  let financeAllowed = null; // administración o función de contadora; se consulta una vez por sesión
  const $ = s => document.querySelector(s),
    admin = () => state.user?.role === 'admin',
    stamp = t =>
      t ? new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(t) : 'Sin objetivo',
    brand = id => state.brands.find(b => b.id === id)?.name || '';
  // La última pestaña abierta se recuerda en este navegador (docs/PLAN_COMODIDAD.md): al volver a Operación, la persona
  // sigue donde estaba. Si esa pestaña ya no está disponible para ella, se abre la cola de atención.
  const TAB_KEY = 'tc-ops-tab';
  const savedTab = () => {
    try {
      return localStorage.getItem(TAB_KEY) || '';
    } catch {
      return '';
    }
  };
  let tab = savedTab() || 'queue',
    filter = 'all',
    query = '',
    offset = 0,
    data = null,
    detail = null,
    macroList = [],
    config = null,
    preview = null,
    notifications = [],
    cursor = null,
    renderVersion = 0,
    configDirty = false;
  const priority = { normal: 'Normal', high: 'Alta', urgent: 'Urgente' },
    statuses = {
      pending: 'Pendiente',
      accepted: 'Aceptada',
      declined: 'Rechazada',
      cancelled: 'Cancelada',
      expired: 'Vencida',
    };
  const btn = (action, label, id = '', extra = '') =>
    `<button type="button" class="btn" data-action="ops-${action}" data-id="${esc(id)}" ${extra}>${label}</button>`;
  const opts = (rows, selected, label = r => r.name) =>
    rows.map(r => `<option value="${r.id}" ${r.id === selected ? 'selected' : ''}>${esc(label(r))}</option>`).join('');
  const field = (label, name, value = '', type = 'text', extra = '') =>
    `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
  const chip = (label, kind = '') => `<span class="ops-chip ${kind}">${label}</span>`;
  const empty = copy => `<div class="crm-empty">${icon('inbox')}<h3>Todo en orden</h3><p>${copy}</p></div>`;
  const note = copy => `<p class="crm-hint">${copy}</p>`;
  // Las 17 pestañas, agrupadas por tarea: primero se elige el grupo y después la pestaña. Mismas pestañas, mismos permisos.
  function opsGroups() {
    return [
      [
        'Atención',
        [
          ['queue', 'Cola de atención'],
          ['notifications', 'Mis avisos'],
          ['coordination', 'Coordinación'],
          ['macros', 'Macros'],
          ['settings', 'Horarios y reparto'],
        ],
      ],
      [
        'Ventas y cobro',
        [
          ['payments', 'Pagos'],
          ['certificates', 'Certificados'],
          ...(financeAllowed ? [['finance', 'Finanzas']] : []),
          ...(admin()
            ? [
                ['campaigns', 'Campañas'],
                ['recipes', 'Seguimientos'],
                ['flows', 'Flujo de bienvenida'],
              ]
            : []),
        ],
      ],
      ['Crecimiento', [...(adsAllowed ? [['ads', 'Pauta']] : []), ...(alliesAllowed ? [['allies', 'Aliados']] : [])]],
      [
        'Sistema',
        admin()
          ? [
              ['setup', 'Preparar marca'],
              ['connectors', 'Conectores'],
              ['events', 'Eventos'],
              ['api', 'API y webhooks'],
              ['ai', 'Inteligencia artificial'],
              ['legacy', 'Históricos'],
              ['demo', 'Demo'],
            ]
          : [],
      ],
    ].filter(([, items]) => items.length);
  }
  function opsTabs() {
    const groups = opsGroups();
    const current = groups.find(([, items]) => items.some(([id]) => id === tab)) || groups[0];
    const pill = ([title, items]) =>
      `<button data-action="ops-tab" data-id="${items[0][0]}" class="${title === current[0] ? 'active' : ''}" aria-pressed="${title === current[0]}">${title}</button>`;
    return `<div class="ops-groups" role="group" aria-label="Áreas de operación">${groups.map(pill).join('')}</div><div class="cat-tabs ops-subtabs">${current[1].map(([id, title]) => `<button data-action="ops-tab" data-id="${id}" class="${tab === id ? 'active' : ''}">${title}</button>`).join('')}</div>`;
  }
  function nav() {
    return `<button data-view="operations" class="${state.view === 'operations' ? 'active' : ''}" aria-label="Operación del equipo">${icon('list-start')}<span class="nav-label-text">Operación</span><span data-ops-unread class="ops-counter" hidden></span></button>`;
  }
  async function badge() {
    if (!state.user || state.user.role === 'customer') return;
    try {
      const r = await api('/api/operations/notifications');
      document.querySelectorAll('[data-ops-unread]').forEach(e => {
        e.textContent = r.unread > 99 ? '99+' : r.unread;
        e.hidden = !r.unread;
      });
    } catch {}
  }
  async function render() {
    const version = ++renderVersion;
    try {
      if (financeAllowed === null) financeAllowed = await financeUI.probe();
      if (adsAllowed === null) adsAllowed = await adsUI.probe();
      if (alliesAllowed === null) alliesAllowed = await alliesUI.probe();
      if (tab === 'allies' && alliesAllowed) await alliesUI.load();
      if (tab === 'ads' && adsAllowed) await adsUI.load();
      if (tab === 'finance' && financeAllowed) await financeUI.load();
      if (tab === 'queue')
        data = await api(
          '/api/operations/queue?' + new URLSearchParams({ brand: state.brand, filter, q: query, offset }),
        );
      if (tab === 'notifications') {
        const r = await api('/api/operations/notifications');
        notifications = r.items;
        cursor = r.nextBefore;
      }
      if (tab === 'settings') {
        const id = state.brand === 'all' ? state.brands[0]?.id : state.brand;
        if (id) config = await api('/api/operations/brands/' + id);
      }
      if (tab === 'recipes' && admin()) await recipesUI.load();
      if (tab === 'flows' && admin()) await flowsUI.load();
      if (tab === 'demo' && admin()) await simulatorUI.load();
      if (tab === 'setup' && admin()) await readinessUI.load();
      if (tab === 'payments') await paymentsUI.load();
      if (tab === 'connectors' && admin()) await connectorsUI.load();
      if (tab === 'coordination') await coordinationUI.load('coordination');
      if (tab === 'certificates') await certificatesUI.load();
      if (tab === 'events' && admin()) await coordinationUI.load('events');
      if (tab === 'api' && admin()) await integrationsUI.load();
      if (tab === 'ai' && admin()) await aiStatusUI.load();
      if (tab === 'legacy' && admin()) await legacyUI.load();
      if (tab === 'campaigns' && admin()) await campaignsUI.load();
      if (tab === 'macros') {
        macroList = (await api('/api/operations/macros')).macros;
      }
      if (version !== renderVersion || state.view !== 'operations') return;
      draw();
      badge();
    } catch (e) {
      toast(e.message);
    }
  }
  function draw() {
    if (!opsGroups().some(([, items]) => items.some(([id]) => id === tab))) tab = 'queue';
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
    let content = '';
    if (tab === 'queue') {
      content = `<div class="ops-stats">${[
        ['all', 'Atención humana', 'sky'],
        ['unassigned', 'Sin asignar', 'butter'],
        ['mine', 'A mi cargo', 'lilac'],
        ['overdue', 'Fuera de objetivo', 'peach'],
      ]
        .map(
          ([id, title, tone]) =>
            `<button data-action="ops-filter" data-id="${id}" data-tone="${tone}" class="ops-stat ${filter === id ? 'active' : ''}"><strong>${data.counts[id]}</strong><span>${title}</span></button>`,
        )
        .join(
          '',
        )}</div><form id="ops-search-form" class="crm-toolbar"><label class="search">${icon('search')}<input name="query" aria-label="Buscar en la cola" placeholder="Persona, curso o marca" value="${esc(query)}"></label><button type="submit" class="btn">Buscar</button>${btn('reload', icon('refresh-cw') + ' Actualizar')}</form><div class="ops-queue">${data.conversations.map(c => `<article class="ops-row"><div class="ops-row-person"><span class="avatar">${esc(c.customer_name.slice(0, 2).toUpperCase())}</span><div><strong>${esc(c.customer_name)}</strong><small>${esc(c.brand_name)} · ${esc(c.course_title)}</small><span class="channel-chip ${c.channel}">${{ whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' }[c.channel]}</span></div></div><div class="ops-row-state">${chip(priority[c.priority], c.priority)}<span>${esc(c.agent_name || 'En cola · sin responsable')}</span><small>${c.waiting_since ? 'Espera desde ' + stamp(c.waiting_since) : 'Sin respuesta pendiente'}</small></div><div class="ops-row-goal">${c.due_at ? chip((c.due_at <= Date.now() ? 'Vencido · ' : 'Responder antes de ') + stamp(c.due_at), c.due_at <= Date.now() ? 'urgent' : '') : chip('Objetivo sin activar')}<small>${c.inHours ? 'Dentro del horario' : 'Fuera del horario'} · ${c.routingEnabled ? 'Reparto activo' : 'Reparto manual'}</small></div><div class="actions">${btn('chat', 'Abrir chat', c.id)}${btn('detail', 'Gestionar', c.id)}</div></article>`).join('') || empty('No hay conversaciones en esta vista.')}</div><div class="ops-pagination"><span>${data.total} conversaciones · orden por prioridad y espera</span>${offset ? btn('prev', 'Anterior') : ''}${data.nextOffset !== null ? btn('next', 'Siguiente') : ''}</div>${note('La cola reúne atención humana. El reparto automático usa integrantes conectados, disponibles y con capacidad. Las tareas comerciales mantienen su propia fecha. Las horas de la cola se muestran en la zona de tu dispositivo.')}`;
    } else if (tab === 'notifications')
      content = `<div class="crm-toolbar"><p>Tus avisos privados de asignación, menciones, transferencias y respuesta.</p>${btn('read-all', 'Marcar todo como leído')}</div><div id="ops-notification-list">${notificationRows(notifications)}</div>${cursor ? btn('more-notifications', 'Ver anteriores', String(cursor)) : ''}${note('Los avisos se guardan y se actualizan con la aplicación abierta. No son notificaciones push ni mensajes a WhatsApp.')}`;
    else if (tab === 'settings') content = config ? configForm() : empty('Crea primero una marca.');
    else if (tab === 'recipes' && admin()) content = recipesUI.html();
    else if (tab === 'flows' && admin()) content = flowsUI.html();
    else if (tab === 'demo' && admin()) content = simulatorUI.html();
    else if (tab === 'setup' && admin()) content = readinessUI.html();
    else if (tab === 'payments') content = paymentsUI.html();
    else if (tab === 'connectors' && admin()) content = connectorsUI.html();
    else if (tab === 'coordination') content = coordinationUI.html('coordination');
    else if (tab === 'certificates') content = certificatesUI.html();
    else if (tab === 'events' && admin()) content = coordinationUI.html('events');
    else if (tab === 'api' && admin()) content = integrationsUI.html();
    else if (tab === 'ai' && admin()) content = aiStatusUI.html();
    else if (tab === 'legacy' && admin()) content = legacyUI.html();
    else if (tab === 'campaigns' && admin()) content = campaignsUI.html();
    else if (tab === 'finance' && financeAllowed) content = financeUI.html();
    else if (tab === 'ads' && adsAllowed) content = adsUI.html();
    else if (tab === 'allies' && alliesAllowed) content = alliesUI.html();
    else
      content = `<div class="crm-toolbar"><p>Acciones manuales con vista previa y registro de ejecución.</p>${admin() ? btn('edit-macro', icon('plus') + ' Nueva macro') : ''}</div><div class="ops-macro-grid">${
        macroList
          .filter(m => state.brand === 'all' || m.brand_id === state.brand)
          .map(
            m =>
              `<article class="crm-panel"><div class="ops-card-top">${chip(m.enabled ? 'Activa' : 'Pausada', m.enabled ? 'good' : '')}<small>v${m.revision} · ${esc(brand(m.brand_id))}</small></div><h2>${esc(m.title)}</h2>${macroActions(m.actions)}<div class="actions">${btn('edit-macro', admin() ? 'Editar' : 'Ver', m.id)}${btn('macro-history', 'Versiones', m.id)}</div></article>`,
          )
          .join('') || empty('Crea una macro para combinar plantilla, etapa, seguimiento y nota interna.')
      }</div>${note('Las macros se ejecutan por decisión del asesor desde el chat. Las recetas automáticas y la IA corresponden a la siguiente fase.')}`;
    swapPage(
      `<div class="content-page ops-page"><div class="ops-bar"><div class="page-heading"><div><span class="eyebrow">Atención · por marca</span><h1>Operación</h1><p>La cola de atención, los cobros, las campañas y el sistema: elige un área y después su pestaña.</p></div></div><label class="crm-brand-filter">Marca<select id="ops-brand"><option value="all">Todas mis marcas</option>${opts(state.brands, state.brand)}</select></label>${opsTabs()}</div>${content}</div>`,
    );
    // Rastro en la cabecera: «Operación · Atención · Coordinación», para saber siempre dónde se está.
    const here = opsGroups().find(([, items]) => items.some(([id]) => id === tab)),
      label = here?.[1].find(([id]) => id === tab)?.[1],
      crumb = $('#breadcrumb-title');
    if (crumb && here) crumb.textContent = 'Operación · ' + here[0] + ' · ' + label;
  }
  function notificationRows(items) {
    return (
      items
        .map(
          n =>
            `<article class="ops-notification ${n.read_at ? '' : 'unread'}"><span class="ops-notification-icon">${icon({ mention: 'at-sign', transfer: 'arrow-right-left', sla: 'clock-alert', assignment: 'user-round-check', catalogue: 'tag', scheduled: 'clock', appointment: 'calendar-clock', hot: 'flame', task: 'list-checks' }[n.kind] || 'bell')}</span><div><strong>${esc(n.title)}</strong><small>${esc(brand(n.brand_id))} · ${stamp(n.created_at)}</small></div><div class="actions">${n.conversation_id ? btn('notification-open', 'Ver conversación', n.id, `data-chat="${n.conversation_id}"`) : ''}${!n.read_at ? btn('read', 'Leído', n.id) : ''}</div></article>`,
        )
        .join('') || empty('No tienes avisos todavía.')
    );
  }
  const holidayText = list => (list || []).map(h => h.date + (h.name ? ' ' + h.name : '')).join('\n');
  function parseHolidays(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .map(l => {
        const m = l.match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/);
        if (!m)
          throw new Error('Línea de festivo no válida: «' + l.slice(0, 40) + '». Usa AAAA-MM-DD y un nombre opcional.');
        return { date: m[1], name: m[2] };
      });
  }
  // Festivos de ley en México (Ley Federal del Trabajo, art. 74) como punto de partida editable; confirma tu calendario antes de guardar.
  function mexicoHolidays(year) {
    const nth = (month, weekday, n) => {
      let d = new Date(Date.UTC(year, month, 1)),
        c = 0;
      while (true) {
        if (d.getUTCDay() === weekday && ++c === n) return d;
        d = new Date(d.getTime() + 86400000);
      }
    };
    const iso = d => d.toISOString().slice(0, 10),
      fixed = (m, day) => iso(new Date(Date.UTC(year, m, day)));
    const list = [
      [fixed(0, 1), 'Año Nuevo'],
      [iso(nth(1, 1, 1)), 'Día de la Constitución'],
      [iso(nth(2, 1, 3)), 'Natalicio de Benito Juárez'],
      [fixed(4, 1), 'Día del Trabajo'],
      [fixed(8, 16), 'Día de la Independencia'],
      [iso(nth(10, 1, 3)), 'Día de la Revolución'],
      [fixed(11, 25), 'Navidad'],
    ];
    if ((year - 2024) % 6 === 0) list.push([fixed(9, 1), 'Transmisión del Poder Ejecutivo']);
    return list.map(([date, name]) => ({ date, name }));
  }
  function suggestHolidays() {
    const box = document.querySelector('#ops-settings-form [name=holidays]');
    if (!box) return;
    const y = new Date().getFullYear(),
      existing = parseHolidays(box.value),
      known = new Set(existing.map(h => h.date));
    const merged = [
      ...existing,
      ...[...mexicoHolidays(y), ...mexicoHolidays(y + 1)].filter(h => !known.has(h.date)),
    ].sort((a, b) => (a.date < b.date ? -1 : 1));
    box.value = holidayText(merged);
    configDirty = true;
    toast('Revisa la lista y guarda la configuración para aplicarla.');
  }
  const time = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  function configForm() {
    const p = config.settings;
    return `<div class="ops-config"><section class="crm-panel"><div class="ops-card-top"><h2>${esc(brand(p.brand_id))}</h2>${btn('settings-history', 'Historial', p.brand_id)}</div>${note('Configuración v' + p.revision + '. Un intervalo por día en la zona de la marca. Los objetivos pendientes conservan el horario y plazo con que se crearon. Usa 24:00 para terminar a medianoche.')}<form id="ops-settings-form" class="form-grid">${hidden('brandId', p.brand_id)}${hidden('expectedRevision', p.revision)}<fieldset ${admin() ? '' : 'disabled'}><label class="checkbox-field"><input type="checkbox" name="routingEnabled" ${p.routing_enabled ? 'checked' : ''}> Repartir automáticamente las solicitudes de atención humana</label><label class="checkbox-field"><input type="checkbox" name="slaEnabled" ${p.sla_enabled ? 'checked' : ''}> Activar objetivos de respuesta humana</label>${field('Zona horaria IANA', 'timezone', p.timezone, 'text', 'required placeholder="America/Mexico_City"')}<div class="ops-hours">${['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'].map((d, i) => `<div class="ops-hours-row"><label><input type="checkbox" name="day${i}" ${p.hours[i] ? 'checked' : ''}> ${d}</label><input type="time" name="start${i}" aria-label="Inicio ${d}" value="${time(p.hours[i]?.[0] ?? 540)}"><span>a</span><input type="text" inputmode="numeric" pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00" name="end${i}" aria-label="Final ${d}" value="${time(p.hours[i]?.[1] ?? 1080)}"></div>`).join('')}</div><label class="field">Festivos y días sin atención<textarea name="holidays" rows="4" spellcheck="false" placeholder="2026-12-25 Navidad">${esc(holidayText(p.holidays))}</textarea></label><div class="actions"><button type="button" class="btn" data-action="ops-holidays-mx">Sugerir festivos de México</button></div>${note('Una fecha por línea (AAAA-MM-DD y un nombre opcional). Esos días se consideran cerrados en la zona de la marca: no corren los objetivos de respuesta ni se reparte. Las esperas ya iniciadas conservan su plazo.')}<div class="cat-form-columns">${field('Primera respuesta · minutos hábiles', 'firstMinutes', p.first_minutes, 'number', 'min="1" max="480" required')}${field('Respuestas siguientes · minutos hábiles', 'nextMinutes', p.next_minutes, 'number', 'min="1" max="480" required')}</div><h3>Integrantes que reciben reparto automático</h3>${config.members.map(m => `<label class="checkbox-field"><input type="checkbox" name="member" value="${m.id}" ${p.member_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('')}${note('Se omiten integrantes ausentes, desconectados, sin acceso o con carga completa. Si nadie puede atender, el chat permanece en cola.')}<button type="submit" class="btn primary">Guardar configuración</button></fieldset><div class="ops-feedback" role="status"></div></form></section><section class="crm-panel"><h2>Disponibilidad y capacidad</h2>${note(admin() ? 'El límite cuenta todas las conversaciones abiertas del integrante, entre todas sus marcas. Reducirlo no expulsa chats ya asignados.' : 'La carga mostrada de otros integrantes corresponde a esta marca. El servidor comprueba su límite total.')}<div class="ops-members">${config.members.map(m => `<article><span class="avatar">${esc(m.name.slice(0, 2).toUpperCase())}</span><div><strong>${esc(m.name)}</strong><small>${m.online ? 'Conectado' : 'Desconectado'} · ${m.availability === 'available' ? 'Disponible' : 'Ausente'}</small><small>${m.load} abiertos · límite ${m.max_open}</small></div>${admin() ? btn('limit', 'Ajustar', m.id) : ''}</article>`).join('')}</div>${note('Cada asesor cambia Disponible/Ausente en Mi configuración. La presencia requiere una sesión conectada; no equivale a una garantía de respuesta.')}</section></div>`;
  }
  async function panel(id) {
    detail = await api('/api/operations/conversations/' + id);
    const { conversation: c, state: s, members, notes, transfers, macros } = detail;
    const writable = c.status !== 'resolved' && (!c.assigned_to || c.assigned_to === state.user.id || admin());
    showModal(
      'Coordinación de la conversación',
      `<div class="ops-detail"><div class="ops-card-top">${chip(esc(brand(c.brand_id)))}${chip(c.status === 'resolved' ? 'Cerrada' : c.assigned_to ? 'Asignada' : 'Sin asignar')}${chip(priority[s.priority], s.priority)}</div><p>${esc(state.courses.find(k => k.id === c.course_id)?.title || 'Curso')} · ${esc(members.find(m => m.id === c.assigned_to)?.name || 'En cola')}</p><div class="ops-detail-metrics"><span>Primera respuesta humana<strong>${s.first_human_at ? stamp(s.first_human_at) : 'Pendiente'}</strong></span><span>Objetivo actual<strong>${s.waiting_since ? stamp(s.due_at) : 'Sin respuesta pendiente'}</strong></span></div><div class="actions">${btn('chat', 'Abrir chat', c.id)}${btn('detail', 'Actualizar ficha', c.id)}${writable && !c.assigned_to ? btn('take', 'Tomar conversación', c.id) : ''}${writable && c.assigned_to ? btn('release-form', 'Devolver a cola', c.id) : ''}</div>${
        writable
          ? `<form id="ops-priority-form" class="ops-inline-form">${hidden('conversationId', c.id)}${hidden('expectedRevision', s.revision)}<label class="field">Prioridad<select name="priority">${Object.entries(
              priority,
            )
              .map(([v, n]) => `<option value="${v}" ${s.priority === v ? 'selected' : ''}>${n}</option>`)
              .join('')}</select></label><button type="submit" class="btn">Guardar prioridad</button></form>`
          : ''
      }<h3>Transferencias con contexto</h3>${
        transfers
          .slice(0, 4)
          .map(
            t =>
              `<article class="ops-transfer">${chip(statuses[t.status])}<strong>${esc(t.from_name || 'Cola')} → ${esc(t.to_name)}</strong><p>${esc(t.context)}</p><small>Solicitud ${stamp(t.created_at)} · vence ${stamp(t.expires_at)}</small><div class="actions">${t.status === 'pending' && t.to_id === state.user.id ? btn('transfer-accept', 'Aceptar', t.id) + btn('transfer-decline', 'Rechazar', t.id) : ''}${t.status === 'pending' && (admin() || t.requested_by === state.user.id) ? btn('transfer-cancel', 'Cancelar solicitud', t.id) : ''}</div></article>`,
          )
          .join('') ||
        note(
          'El responsable actual conserva la atención hasta que el destinatario acepte. El cambio incluye las tareas y chats abiertos de la misma oportunidad.',
        )
      }${
        writable && !transfers.some(t => t.status === 'pending')
          ? `<form id="ops-transfer-form" class="form-grid">${hidden('conversationId', c.id)}${hidden('expectedRevision', s.revision)}<label class="field">Transferir a<select name="toId" required><option value="">Elegir integrante</option>${opts(
              members.filter(m => m.id !== c.assigned_to),
              '',
              m => m.name + ' · ' + (m.online ? 'conectado' : 'desconectado') + ' · ' + m.load + '/' + m.max_open,
            )}</select></label><label class="field">Contexto y siguiente paso<textarea name="context" required minlength="5" maxlength="2000" rows="3" placeholder="Qué necesita, qué se acordó y qué falta resolver"></textarea></label><button type="submit" class="btn">Solicitar transferencia</button></form>`
          : ''
      }<div id="ops-replies" class="ops-replies" data-conversation="${c.id}"></div><h3>Notas internas y menciones</h3>${note('Sólo el equipo autorizado puede ver estas notas. Se guardan en la ficha del contacto.')}<form id="ops-note-form" class="form-grid">${hidden('conversationId', c.id)}<label class="field">Nota<textarea name="text" required maxlength="4000" rows="3" placeholder="Contexto para el equipo"></textarea></label><label class="field">Avisar a (opcional)<select name="mentions" multiple size="${Math.min(4, Math.max(2, members.length))}">${opts(
        members.filter(m => m.id !== state.user.id),
        '',
      )}</select><small>Puedes seleccionar varias personas.</small></label><button type="submit" class="btn">Guardar nota interna</button></form><div class="ops-notes">${notes
        .slice(0, 15)
        .map(
          n =>
            `<article><strong>${esc(n.author_name)}</strong><small>${stamp(n.created_at)}</small><p>${esc(n.text)}</p></article>`,
        )
        .join(
          '',
        )}</div>${writable && macros.length ? `<h3>Aplicar una macro</h3><form id="ops-macro-preview-form" class="form-grid">${hidden('conversationId', c.id)}<label class="field">Macro<select name="macroId">${opts(macros, '', m => m.title + ' · v' + m.revision)}</select></label><button type="submit" class="btn">Previsualizar acciones</button></form>` : ''}<h3>Historial de operación</h3><div id="ops-history" data-chat="${c.id}">Cargando…</div><div class="ops-feedback" role="status"></div></div>`,
    );
    await history(c.id);
    icons();
  }
  async function history(id, before = '') {
    const el = $('#ops-history');
    if (!el) return;
    const r = await api('/api/operations/conversations/' + id + '/history' + (before ? '?before=' + before : ''));
    if ($('#ops-history') !== el) return;
    if (!before) el.innerHTML = '';
    el.querySelector('[data-action=ops-history-more]')?.remove();
    const titles = {
      'waiting': 'Espera de respuesta humana',
      'response': 'Respuesta humana',
      'assignment': 'Responsable actualizado',
      'priority': 'Prioridad actualizada',
      'note': 'Nota interna',
      'transfer.requested': 'Transferencia solicitada',
      'transfer.accepted': 'Transferencia aceptada',
      'transfer.declined': 'Transferencia rechazada',
      'transfer.cancelled': 'Transferencia cancelada',
      'transfer.ended': 'Transferencia finalizada',
      'macro.applied': 'Macro aplicada',
      'resolved': 'Conversación cerrada',
      'automation.resumed': 'Reglas reactivadas',
      'commercial.closed': 'Seguimiento comercial cerrado',
    };
    el.insertAdjacentHTML(
      'beforeend',
      r.events
        .map(
          e =>
            `<article class="timeline-event"><span class="timeline-dot"></span><div><strong>${titles[e.kind] || 'Cambio de operación'}</strong><p>${esc(e.details.reason || e.details.context || e.details.title || (e.kind === 'priority' ? priority[e.details.priority] : e.kind === 'response' ? (e.details.withinTarget === false ? 'Respuesta fuera del objetivo' : e.details.withinTarget === true ? 'Respuesta dentro del objetivo' : 'Sin objetivo activo') : 'Registro guardado'))}</p><small>${esc(e.actor_name || 'Sistema')} · ${stamp(e.created_at)}</small></div></article>`,
        )
        .join('') || note('Los siguientes cambios quedarán registrados aquí.'),
    );
    if (r.nextBefore)
      el.insertAdjacentHTML('beforeend', btn('history-more', 'Ver anteriores', id, `data-before="${r.nextBefore}"`));
  }
  function macroActions(a) {
    return `<ul class="ops-action-list">${a.templateId ? '<li>Enviar plantilla aprobada con datos vigentes</li>' : ''}${a.stage ? '<li>Actualizar etapa a ' + { nuevo: 'Nuevo interés', interesado: 'Interesado', inscripcion: 'Inscripción solicitada' }[a.stage] + '</li>' : ''}${a.taskTitle ? '<li>Crear tarea: ' + esc(a.taskTitle) + ' · en ' + a.delayMinutes + ' minutos</li>' : ''}${a.note ? '<li>Guardar nota interna: ' + esc(a.note) + '</li>' : ''}</ul>`;
  }
  async function editMacro(id = '') {
    const cat = await api('/api/catalogue');
    macroList = (await api('/api/operations/macros')).macros;
    const m = macroList.find(x => x.id === id),
      b = m?.brand_id || (state.brand !== 'all' ? state.brand : state.brands[0]?.id),
      a = m?.actions || {};
    showModal(
      m ? 'Gestionar macro' : 'Nueva macro',
      `<form id="ops-macro-form" class="form-grid">${hidden('id', id)}${hidden('expectedRevision', m?.revision || 0)}<fieldset ${admin() ? '' : 'disabled'}><label class="field">Marca<select name="brandId" id="ops-macro-brand" ${m ? 'disabled' : ''}>${opts(state.brands, b)}</select></label>${m ? hidden('brandId', b) : ''}${field('Nombre de la macro', 'title', m?.title || '', 'text', 'required maxlength="120"')}<label class="field">Plantilla aprobada (opcional)<select name="templateId" id="ops-macro-template"><option value="">Sin mensaje al cliente</option>${opts(
        cat.templates.filter(t => t.brand_id === b && t.status === 'approved'),
        a.templateId,
        t => t.title,
      )}</select></label><label class="field">Etapa (opcional)<select name="stage"><option value="">Conservar etapa</option>${opts(
        [
          { id: 'nuevo', name: 'Nuevo interés' },
          { id: 'interesado', name: 'Interesado' },
          { id: 'inscripcion', name: 'Inscripción solicitada' },
        ],
        a.stage,
      )}</select></label>${field('Tarea de seguimiento (opcional)', 'taskTitle', a.taskTitle || '', 'text', 'maxlength="180"')}${field('Crear tarea para dentro de · minutos', 'delayMinutes', a.delayMinutes || 1440, 'number', 'min="1" max="525600"')}<label class="field">Nota interna (opcional)<textarea name="note" maxlength="2000" rows="3">${esc(a.note || '')}</textarea></label><label class="checkbox-field"><input type="checkbox" name="enabled" ${m?.enabled ? 'checked' : ''}> Activa para el equipo</label>${note('Al aplicarla se muestra todo lo que hará. No puede retroceder una etapa ni confirmar ventas. Los reintentos no duplican el mensaje o la tarea.')}<button type="submit" class="btn primary">Guardar versión</button></fieldset><div class="ops-feedback" role="status"></div></form>`,
    );
  }
  async function action(name, el) {
    if (name.startsWith('ais-')) {
      if (name === 'ais-reload') {
        await render();
        return true;
      }
      if (name === 'ais-ping') {
        await aiStatusUI.test(el);
        await render();
        return true;
      }
      if (name === 'ais-go') {
        if (el.dataset.tab) {
          tab = el.dataset.tab;
          offset = 0;
          await render();
        } else if (el.dataset.view) setView(el.dataset.view);
        return true;
      }
      return false;
    }
    if (name.startsWith('int-')) {
      el.disabled = true;
      try {
        const r = await integrationsUI.action(name, el);
        if (r === 'reload' || r === 'reload-keep') await render();
        else if (r === 'draw') draw();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('aly-')) {
      el.disabled = true;
      try {
        const r = await alliesUI.action(name, el);
        if (r === 'reload') await render();
        else if (r === 'draw') draw();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('ads-')) {
      el.disabled = true;
      try {
        const r = await adsUI.action(name, el);
        if (r === 'reload') await render();
        else if (r === 'draw') draw();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('rdy-')) {
      el.disabled = true;
      try {
        if ((await readinessUI.action(name, el)) === 'draw') draw();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('cmp-')) {
      el.disabled = true;
      try {
        if ((await campaignsUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('leg-')) {
      el.disabled = true;
      try {
        if ((await legacyUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('cert-')) {
      el.disabled = true;
      try {
        if ((await certificatesUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('fin-')) {
      el.disabled = true;
      try {
        if ((await financeUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('co-')) {
      el.disabled = true;
      try {
        if ((await coordinationUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('cn-')) {
      el.disabled = true;
      try {
        if ((await connectorsUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (
      [
        'pay-reload',
        'pay-filter',
        'pay-detail',
        'pay-preview',
        'pay-coupon-new',
        'pay-coupon-edit',
        'pay-coupon-status',
      ].includes(name)
    ) {
      el.disabled = true;
      try {
        if ((await paymentsUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('sim-')) {
      el.disabled = true;
      try {
        if ((await simulatorUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (name.startsWith('fl-')) {
      try {
        if ((await flowsUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      }
      return true;
    }
    if (name.startsWith('rcp-')) {
      el.disabled = true;
      try {
        if ((await recipesUI.action(name, el)) === 'reload') await render();
      } catch (e) {
        toast(e.message);
      } finally {
        el.disabled = false;
      }
      return true;
    }
    if (!name.startsWith('ops-')) return false;
    const id = el.dataset.id;
    el.disabled = true;
    try {
      if (name === 'ops-tab') {
        configDirty = false;
        tab = id;
        offset = 0;
        await render();
      }
      if (name === 'ops-filter') {
        filter = id;
        offset = 0;
        await render();
      }
      if (name === 'ops-reload') await render();
      if (name === 'ops-next') {
        offset = data.nextOffset;
        await render();
      }
      if (name === 'ops-prev') {
        offset = Math.max(0, offset - 50);
        await render();
      }
      if (name === 'ops-detail') await panel(id || state.selected);
      if (name === 'ops-chat') {
        document.querySelector('#modal').close();
        state.channel = 'all';
        state.filter = 'all';
        state.query = '';
        setView('inbox');
        await selectConversation(id);
      }
      if (name === 'ops-take') {
        await api('/api/operations/conversations/' + id + '/take', {
          method: 'POST',
          body: { expectedRevision: detail.state.revision, clientRef: (el.dataset.ref ||= crypto.randomUUID()) },
        });
        await panel(id);
        await refresh();
      }
      if (name === 'ops-release-form')
        showModal(
          'Devolver a la cola',
          `<form id="ops-release-form" class="form-grid">${hidden('conversationId', id)}${hidden('expectedRevision', detail.state.revision)}<label class="field">Motivo y siguiente paso<textarea name="reason" required maxlength="500" rows="3"></textarea></label>${note('Se libera la atención de los chats abiertos de esta oportunidad. Si el reparto está activo, pueden reasignarse al siguiente integrante disponible.')}<button type="submit" class="btn primary">Devolver a cola</button><div class="ops-feedback" role="status"></div></form>`,
        );
      if (name.startsWith('ops-transfer-')) {
        await api('/api/operations/transfers/' + id + '/' + name.slice(13), {
          method: 'POST',
          body: { clientRef: (el.dataset.ref ||= crypto.randomUUID()) },
        });
        await panel(detail.conversation.id);
        await refresh();
      }
      if (name === 'ops-history-more') await history(id, el.dataset.before);
      if (name === 'ops-read' || name === 'ops-read-all') {
        await api('/api/operations/notifications/read', { method: 'POST', body: name === 'ops-read' ? { id } : {} });
        await render();
      }
      if (name === 'ops-notification-open') {
        await api('/api/operations/notifications/read', { method: 'POST', body: { id } });
        await panel(el.dataset.chat);
        badge();
      }
      if (name === 'ops-more-notifications') {
        const r = await api('/api/operations/notifications?before=' + encodeURIComponent(id));
        notifications.push(...r.items);
        cursor = r.nextBefore;
        draw();
      }
      if (name === 'ops-settings-history') {
        const r = await api(
          '/api/operations/brands/' + id + '/history' + (el.dataset.before ? '?before=' + el.dataset.before : ''),
        );
        const rows = r.events
          .map(e => {
            const p = e.details.next;
            return `<article class="ops-version"><strong>v${p.revision} · ${p.routing_enabled ? 'Reparto activo' : 'Reparto manual'}</strong><small>${esc(e.actor_name || 'Sistema')} · ${stamp(e.created_at)}</small><p>${esc(p.timezone)} · ${p.sla_enabled ? 'Objetivos: ' + p.first_minutes + ' / ' + p.next_minutes + ' minutos hábiles' : 'Objetivos desactivados'}</p><p>${['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((d, i) => d + ': ' + (p.hours[i] ? time(p.hours[i][0]) + '–' + time(p.hours[i][1]) : 'cerrado')).join(' · ')}</p></article>`;
          })
          .join('');
        showModal(
          'Historial de horarios y reparto',
          rows + (r.nextBefore ? btn('settings-history', 'Ver anteriores', id, `data-before="${r.nextBefore}"`) : ''),
        );
      }
      if (name === 'ops-limit') {
        const m = config.members.find(m => m.id === id);
        showModal(
          'Límite de conversaciones',
          `<form id="ops-limit-form" class="form-grid">${hidden('userId', id)}${hidden('expectedRevision', m.revision)}<p>${esc(m.name)} · ${m.load} abiertos actualmente</p>${field('Máximo entre todas sus marcas', 'maxOpen', m.max_open, 'number', 'required min="1" max="100"')}<button type="submit" class="btn primary">Guardar límite</button><div class="ops-feedback" role="status"></div></form>`,
        );
      }
      if (name === 'ops-holidays-mx') suggestHolidays();
      if (name === 'ops-edit-macro') await editMacro(id);
      if (name === 'ops-macro-history') {
        const r = await api('/api/operations/macros/' + id + '/history');
        showModal(
          'Versiones de la macro',
          r.versions
            .map(
              v =>
                `<article class="ops-version"><strong>v${v.revision} · ${esc(v.snapshot.title)}</strong><small>${esc(v.actor_name)} · ${stamp(v.created_at)} · ${v.snapshot.enabled ? 'Activa' : 'Pausada'}</small>${macroActions(v.snapshot.actions)}</article>`,
            )
            .join(''),
        );
      }
      if (name === 'ops-macro-run') {
        await api('/api/operations/conversations/' + preview.conversationId + '/macro-run', {
          method: 'POST',
          body: { macroId: preview.macroId, previewToken: preview.previewToken, clientRef: preview.ref },
        });
        toast('Macro aplicada. Acciones registradas.');
        await panel(preview.conversationId);
        await refresh();
      }
      return true;
    } finally {
      el.disabled = false;
    }
  }
  async function change(el) {
    if (el.id === 'fl-brand') {
      flowsUI.setBrand(el.value);
      await render();
      return true;
    }
    if (el.closest?.('#fl-builder')) {
      flowsUI.touch();
      return true;
    }
    if (el.id === 'aly-search') {
      alliesUI.setQuery(el.value);
      await render();
      return true;
    }
    if (el.id === 'ads-day') {
      adsUI.setDay(el.value);
      await render();
      return true;
    }
    if (el.id?.startsWith('cmp-')) return campaignsUI.change(el);
    if (
      el.id === 'rcp-brand' ||
      el.id === 'rcp-trigger' ||
      el.classList?.contains('rcp-reply-mode') ||
      el.classList?.contains('rcp-reply-ai')
    ) {
      const r = await recipesUI.change(el);
      if (el.classList?.contains('rcp-reply-mode') || el.classList?.contains('rcp-reply-ai')) await render();
      return r;
    }
    if (el.id === 'ops-brand') {
      configDirty = false;
      state.brand = el.value;
      if ($('#brand-picker')) $('#brand-picker').value = state.brand;
      offset = 0;
      await render();
      return true;
    }
    if (el.id === 'ops-macro-brand') {
      const r = await api('/api/catalogue');
      $('#ops-macro-template').innerHTML =
        '<option value="">Sin mensaje al cliente</option>' +
        opts(
          r.templates.filter(t => t.brand_id === el.value && t.status === 'approved'),
          '',
          t => t.title,
        );
      return true;
    }
    return false;
  }
  async function submit(form, input) {
    const id = form.getAttribute('id');
    if (id?.startsWith('int-')) {
      const r = await integrationsUI.submit(form, input);
      if (r === 'reload' || r === 'reload-keep') await render();
      return true;
    }
    if (id?.startsWith('aly-')) {
      const r = await alliesUI.submit(form);
      if (r === 'reload') await render();
      return true;
    }
    if (id?.startsWith('ads-')) {
      const r = await adsUI.submit(form);
      if (r === 'reload') await render();
      return true;
    }
    if (id?.startsWith('cmp-')) {
      if ((await campaignsUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('leg-')) {
      if ((await legacyUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('sim-')) {
      if ((await simulatorUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('pay-')) {
      if ((await paymentsUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('cn-')) {
      if ((await connectorsUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('co-')) {
      if ((await coordinationUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('fin-')) {
      if ((await financeUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('cert-')) {
      if ((await certificatesUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (id?.startsWith('rcp-')) {
      if ((await recipesUI.submit(form, input)) === 'reload') await render();
      return true;
    }
    if (!id?.startsWith('ops-')) return false;
    try {
      if (id === 'ops-search-form') {
        query = input.query;
        offset = 0;
        await render();
        return true;
      }
      if (id === 'ops-settings-form') {
        const values = new FormData(form),
          minutes = v => {
            const [h, m] = v.split(':').map(Number);
            return h * 60 + m;
          };
        const hours = Array.from({ length: 7 }, (_, i) =>
          values.has('day' + i) ? [minutes(input['start' + i]), minutes(input['end' + i])] : null,
        );
        await api('/api/operations/brands/' + input.brandId, {
          method: 'PATCH',
          body: {
            ...input,
            hours,
            holidays: parseHolidays(input.holidays),
            routingEnabled: values.has('routingEnabled'),
            slaEnabled: values.has('slaEnabled'),
            memberIds: values.getAll('member'),
          },
        });
        configDirty = false;
        toast('Horario y reparto guardados');
        await render();
      }
      if (id === 'ops-limit-form') {
        await api('/api/operations/members/' + input.userId + '/limit', { method: 'PATCH', body: input });
        $('#modal').close();
        await render();
      }
      if (
        id === 'ops-note-form' ||
        id === 'ops-transfer-form' ||
        id === 'ops-release-form' ||
        id === 'ops-priority-form'
      ) {
        const type = {
          'ops-note-form': 'notes',
          'ops-transfer-form': 'transfer',
          'ops-release-form': 'release',
          'ops-priority-form': 'priority',
        }[id];
        await api('/api/operations/conversations/' + input.conversationId + '/' + type, {
          method: 'POST',
          body: {
            ...input,
            mentions: new FormData(form).getAll('mentions'),
            clientRef: (form.dataset.ref ||= crypto.randomUUID()),
          },
        });
        toast(
          {
            notes: 'Nota interna guardada',
            transfer: 'Transferencia solicitada',
            release: 'Conversación devuelta a cola',
            priority: 'Prioridad guardada',
          }[type],
        );
        await panel(input.conversationId);
        await refresh();
      }
      if (id === 'ops-macro-form') {
        await api('/api/operations/macros' + (input.id ? '/' + input.id : ''), {
          method: input.id ? 'PATCH' : 'POST',
          body: {
            ...input,
            enabled: new FormData(form).has('enabled'),
            actions: {
              templateId: input.templateId,
              stage: input.stage,
              taskTitle: input.taskTitle,
              delayMinutes: input.delayMinutes,
              note: input.note,
            },
          },
        });
        $('#modal').close();
        toast('Versión de macro guardada');
        await render();
      }
      if (id === 'ops-macro-preview-form') {
        const r = await api('/api/operations/conversations/' + input.conversationId + '/macro-preview', {
          method: 'POST',
          body: { macroId: input.macroId },
        });
        preview = { ...r, conversationId: input.conversationId, ref: crypto.randomUUID() };
        showModal(
          'Revisar macro antes de aplicar',
          `<div class="ops-card-top">${chip('Acción manual')}<strong>${esc(r.title)}</strong></div>${macroActions(r.actions)}${r.prepared ? `<h3>Mensaje al cliente</h3><pre class="cat-preview-copy">${esc(r.prepared.text)}</pre>${r.prepared.flyerUrl ? `<a class="btn" href="${esc(r.prepared.flyerUrl)}" target="_blank" rel="noopener">Revisar adjunto</a>` : ''}` : note('Esta macro no envía un mensaje al cliente.')}<div class="actions">${btn('macro-run', 'Aplicar estas acciones', r.macroId)}</div>${note('Se validarán de nuevo el contenido, responsable, capacidad y etapa antes de ejecutar.')}<div class="ops-feedback" role="status"></div>`,
        );
      }
    } catch (e) {
      const target = form.querySelector('.ops-feedback') || $('.ops-feedback');
      if (target) target.textContent = e.message;
      toast(e.message);
    }
    return true;
  }
  document.addEventListener('input', e => {
    if (e.target.closest('#ops-settings-form')) configDirty = true;
  });
  const autoRefresh = () => {
    if (tab === 'legacy' || tab === 'api' || tab === 'ai' || tab === 'flows') return;
    if (
      ((tab === 'recipes' ||
        tab === 'demo' ||
        tab === 'payments' ||
        tab === 'connectors' ||
        tab === 'coordination' ||
        tab === 'events' ||
        tab === 'finance' ||
        tab === 'certificates' ||
        tab === 'campaigns') &&
        $('#modal')?.open) ||
      tab === 'finance' ||
      document.activeElement?.closest(
        '#sim-form,#sim-catalogue-form,.rcp-channel,#cn-test-form,#cn-wa-form,#cn-tpl-form,[id^=cn-tpl-adopt-],[id^=cn-ad-],#co-events-form,.co-settings,.co-section form,.cert-settings,#cert-search',
      ) ||
      (tab === 'settings' && configDirty) ||
      document.activeElement?.closest('#ops-search-form')
    )
      return;
    return render();
  };
  return {
    nav,
    render,
    autoRefresh,
    action,
    change,
    submit,
    badge,
    openTab: async t => {
      tab = t;
      offset = 0;
      await render();
    },
  };
};

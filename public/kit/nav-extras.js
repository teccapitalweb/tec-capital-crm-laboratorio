/**
 * Dos añadidos al menú y a la entrada de las pantallas nuevas, sin tocar public/app.js:
 *
 * 1. Contador en el menú. Una pantalla declara en su screen.json `nav.badge` (una ruta GET propia que responde
 *    {total}); aquí se pide y se pinta el número junto a su botón del menú. El menú se vuelve a dibujar en cada cambio
 *    de vista, así que el número se repone solo (un observador del documento). Se actualiza al volver a la pestaña,
 *    cada minuto y poco después de cualquier aviso en vivo.
 *
 * 2. Enlace directo. /crm#<pantalla> abre esa pantalla nueva al entrar (por ejemplo /crm#por-aprobar, el enlace que
 *    el asistente conectado le da a la persona); lo que venga después de «/» lo lee la propia pantalla (al montarse,
 *    o al recibir el suceso «kit.link» si ya estaba abierta). Sólo abre
 *    pantallas registradas y del rol de quien entró; el fragmento (#) no viaja al servidor.
 *
 * No toca la red ni el documento por su cuenta más que por lo que recibe: se puede probar con un documento de mentira.
 */
const DEEP = /^#([a-z][a-z0-9-]{2,30})(?:\/[\w:.-]{0,120})?$/;
const EVERY_MS = 60_000;
const AFTER_EVENT_MS = 1500;
const MIN_GAP_MS = 4000; // con muchos avisos en vivo seguidos, el número se pide como mucho cada 4 s
const LINK_WAIT_MS = 3 * 60_000; // por si primero hay que iniciar sesión

export function startNavExtras({
  screens,
  host = () => globalThis.TC?.host,
  doc = globalThis.document,
  win = globalThis.window,
  fetchJson = async url => {
    const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    return response.ok ? response.json() : null;
  },
}) {
  const counts = new Map();
  const asked = new Set();
  let busy = false;
  let queued = false;
  let afterEvent = null;
  let lastAsked = 0;

  const withBadge = () => screens.list().filter(screen => screen.nav?.badge);
  const buttonOf = id => doc.querySelector(`.nav button[data-view="${id}"]`);

  function paint() {
    for (const screen of withBadge()) {
      const button = buttonOf(screen.id);
      if (!button) continue;
      if (!asked.has(screen.id)) refresh(); // el menú acaba de aparecer (se inició sesión): se pide ya
      const n = counts.get(screen.id) || 0;
      const text = n > 99 ? '99+' : String(n);
      let badge = button.querySelector('[data-k-badge]');
      if (!n) {
        // sin pendientes: ni número ni el nombre con cuenta (el botón vuelve a llamarse por su texto)
        if (badge) {
          badge.remove();
          button.removeAttribute('aria-label');
        }
        continue;
      }
      if (!badge) {
        badge = doc.createElement('span');
        badge.setAttribute('data-k-badge', '');
        badge.className = 'ops-counter'; // el mismo distintivo del contador de Operación, en los dos menús
        button.append(badge);
      }
      if (badge.textContent !== text) badge.textContent = text;
      const label = `${screen.nav.label}: ${n} ${n === 1 ? 'pendiente' : 'pendientes'}`;
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    }
  }

  async function refresh() {
    if (busy) {
      queued = true;
      return;
    }
    const list = withBadge().filter(screen => buttonOf(screen.id));
    if (!list.length || doc.hidden) return;
    busy = true;
    lastAsked = Date.now();
    try {
      for (const screen of list) {
        asked.add(screen.id);
        try {
          const data = await fetchJson(screen.nav.badge);
          if (data && Number.isFinite(data.total)) counts.set(screen.id, Math.max(0, Math.floor(data.total)));
        } catch {
          // sin red o sin sesión: el menú sigue como estaba
        }
      }
    } finally {
      busy = false;
    }
    paint();
    if (queued) {
      queued = false;
      refresh();
    }
  }

  /** Un aviso en vivo llegó: algo pudo cambiar. Varios seguidos piden el número una sola vez. */
  function poke() {
    if (afterEvent) return;
    afterEvent = setTimeout(
      () => {
        afterEvent = null;
        refresh();
      },
      Math.max(AFTER_EVENT_MS, lastAsked + MIN_GAP_MS - Date.now()),
    );
  }

  // ---- enlace directo
  function openLinked() {
    const match = DEEP.exec(win.location.hash || '');
    if (!match) return true;
    const app = host();
    const user = app?.state?.user;
    // Hasta que haya sesión y menú del equipo no se puede saber si esa pantalla es de esta persona.
    if (!user || !doc.querySelector('.nav button[data-view]')) return false;
    const screen = screens.get(match[1]);
    if (!screen || !screen.roles?.includes(user.role) || win.location.pathname !== '/crm') return true;
    if (app.state.view !== screen.id) app.setView?.(screen.id);
    // Ya está abierta: la pantalla no escucha la dirección, así que se le avisa para que lea el enlace nuevo.
    else screens.notify?.({ type: 'kit.link', data: { screen: screen.id } });
    return true;
  }
  function watchLink() {
    if (openLinked()) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (openLinked() || Date.now() - started > LINK_WAIT_MS) clearInterval(timer);
    }, 200);
  }

  screens.ready.then(() => {
    if (withBadge().length) {
      let frame = false;
      new win.MutationObserver(() => {
        if (frame) return;
        frame = true;
        win.requestAnimationFrame(() => {
          frame = false;
          paint();
        });
      }).observe(doc.body, { childList: true, subtree: true });
      setInterval(refresh, EVERY_MS);
      doc.addEventListener('visibilitychange', () => {
        if (!doc.hidden) refresh();
      });
      paint();
    }
    watchLink();
    win.addEventListener('hashchange', watchLink);
  });

  return { refresh, poke, paint };
}

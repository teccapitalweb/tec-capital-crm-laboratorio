/**
 * Recuadro emergente del aviso de venta caliente (docs/PLAN_AVISO_VENTA_CALIENTE.md).
 *
 * Cuando un cliente duda («está caro», «no puedo a esa hora», «lo pienso»), el servidor anuncia `hot_lead.alert` por el
 * WebSocket (server/modules/aviso-caliente/). Si el aviso es para la persona con la sesión abierta, aparece abajo a la
 * derecha, en cualquier pantalla del CRM, con un sonido corto: «Abrir chat» lleva a la conversación y «Luego» lo cierra
 * (sigue en «Qué toca ahora» y en «Mis avisos»). Sólo para el equipo; el texto llega como dato y se pinta como texto.
 */
import { html, icon, render } from './html.js';

const MAX = 3; // a la vez, como mucho; el más nuevo arriba
const LIFE_MS = 60_000; // se cierra solo al minuto

export function startHotAlert({ host = () => globalThis.TC?.host, doc = globalThis.document } = {}) {
  const shown = new Set();
  let stack = null;

  function container() {
    if (stack?.isConnected) return stack;
    stack = doc.createElement('div');
    stack.className = 'hot-pop-stack';
    stack.setAttribute('role', 'region');
    stack.setAttribute('aria-label', 'Avisos de venta');
    stack.setAttribute('aria-live', 'polite');
    doc.body.append(stack);
    return stack;
  }

  // Un «ding» corto con el propio navegador (sin archivos). Si el navegador no deja sonar sin un toque previo, no pasa nada.
  function ding() {
    try {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx(),
        gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      for (const [freq, at] of [
        [880, 0],
        [1320, 0.12],
      ]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        osc.connect(gain);
        osc.start(ctx.currentTime + at);
        osc.stop(ctx.currentTime + at + 0.35);
      }
      setTimeout(() => ctx.close?.(), 900);
    } catch {
      // sin sonido: el recuadro basta
    }
  }

  function close(box) {
    box.remove();
    if (stack && !stack.children.length) stack.remove();
  }

  function show({ notificationId, title, conversationId }) {
    const h = host();
    const parts = String(title || '').split(' · '),
      head = parts[0] || 'Un cliente está dudando',
      course = parts.slice(2).join(' · ');
    const box = doc.createElement('div');
    box.className = 'hot-pop';
    box.dataset.id = notificationId;
    render(
      box,
      html`<span class="hot-pop-icon">${icon('flame')}</span><div class="hot-pop-text"><b>${head}</b><small>${course || 'Entra a cerrar la venta'}</small></div><button type="button" class="hot-pop-x" aria-label="Cerrar aviso">${icon('x')}</button><div class="hot-pop-actions"><button type="button" class="hot-pop-open">Abrir chat</button><button type="button" class="hot-pop-later">Luego</button></div>`,
    );
    box.querySelector('.hot-pop-open').addEventListener('click', () => {
      close(box);
      host()?.openConversation?.(conversationId);
    });
    box.querySelector('.hot-pop-later').addEventListener('click', () => close(box));
    box.querySelector('.hot-pop-x').addEventListener('click', () => close(box));
    const list = container();
    list.prepend(box);
    while (list.children.length > MAX) list.lastElementChild.remove();
    h?.icons?.();
    setTimeout(() => box.isConnected && close(box), LIFE_MS);
    ding();
  }

  return {
    handle(event) {
      if (event?.type !== 'hot_lead.alert') return;
      const h = host(),
        me = h?.state?.user;
      const data = event.data || {};
      if (!me || me.role === 'customer' || data.userId !== me.id) return;
      if (!data.notificationId || shown.has(data.notificationId)) return;
      shown.add(data.notificationId);
      show({ ...data, conversationId: event.conversationId });
    },
  };
}

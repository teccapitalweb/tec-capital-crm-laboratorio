/**
 * «Empezar en limpio» (Ajustes, sólo administración; docs/PLAN_EMPEZAR_EN_LIMPIO.md).
 *
 * Antes de abrir una marca a clientes reales: se elige a quién conservar, se ve exactamente qué se borra (el servidor
 * ejecuta la limpieza y la deshace para contarlo) y se confirma escribiendo el nombre de la marca. El catálogo, el
 * conocimiento, los recorridos, las plantillas y el equipo no se tocan. Todo lo valida el servidor (/api/limpieza).
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { isAbort } from '../../kit/api.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

const num = n => new Intl.NumberFormat('es-MX').format(n || 0);
const day = t =>
  t ? new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(t)) : '';
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const flat = value =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const initials = name =>
  String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0].toUpperCase())
    .join('') || '·';
const KINDS = {
  whatsapp: ['WhatsApp real', 'k-chip--wa'],
  demo: ['Simulador', 'k-chip--lilac'],
  team: ['Equipo probando', 'k-chip--sky'],
  manual: ['Sin chat', 'k-chip--draft'],
  lab: ['Chat de prueba', 'k-chip--draft'],
};
// Lo que se borra, en palabras. El resto de las tablas se suma en «otros registros ligados».
const PARTS = [
  ['contacts', 'Contactos', 'peach'],
  ['conversations', 'Conversaciones', 'sky'],
  ['messages', 'Mensajes', 'lilac'],
  ['files', 'Archivos', 'butter'],
  ['orders', 'Pedidos', 'mint'],
  ['enrollments', 'Inscripciones', 'mint'],
  ['opportunities', 'Intereses', 'butter'],
  ['profiles', 'Perfiles de cliente', 'peach'],
  ['other', 'Otros registros ligados', 'sky'],
];

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let vivo = true;
    let datos = null;
    let error = null;
    let paso = 'elegir'; // elegir → revisar → listo
    let plan = null;
    let hecho = null;
    let aviso = null;
    let ocupado = false;
    let escrito = '';
    let sabe = false; // en una marca con modo real: «sé que ya atiende clientes reales»
    const keep = new Set();
    let brandId = ctx.brand && ctx.brand !== 'all' ? ctx.brand : '';
    let sembrada = ''; // marca cuya lista ya se vio
    const vistos = new Set(); // contactos de esa marca que ya se enseñaron (a cada uno se le propone una sola vez)

    async function cargar() {
      try {
        datos = await api.get('/api/limpieza' + (brandId ? '?brand=' + encodeURIComponent(brandId) : ''));
        error = null;
        brandId = datos.brand?.id ?? '';
        const ids = new Set((datos.contacts ?? []).map(c => c.id));
        for (const id of [...keep]) if (!ids.has(id)) keep.delete(id);
        // A cada contacto, la primera vez que aparece, se le propone conservarlo si escribió desde un WhatsApp de verdad;
        // lo demás lo decide la persona. Si llega alguien mientras se revisa, se avisa: nadie se borra sin haberlo visto.
        const primera = sembrada !== brandId;
        if (primera) {
          keep.clear();
          vistos.clear();
          sembrada = brandId;
        }
        let nuevos = 0;
        for (const c of datos.contacts ?? []) {
          if (vistos.has(c.id)) continue;
          vistos.add(c.id);
          nuevos++;
          if (c.kind === 'whatsapp') keep.add(c.id);
        }
        if (!primera && nuevos)
          aviso = {
            kind: 'warn',
            text: `${nuevos === 1 ? 'Llegó un contacto nuevo' : 'Llegaron ' + nuevos + ' contactos nuevos'} mientras revisabas. Revisa la lista antes de seguir.`,
          };
      } catch (e) {
        if (isAbort(e)) return;
        error = e;
      }
      if (vivo) pintar();
    }

    // ---- Piezas --------------------------------------------------------------------------------------------------------
    function cabecera() {
      return html`<header class="k-head">
        <div>
          <p class="k-eyebrow">Ajustes · Antes de abrir</p>
          <h1>Empezar en limpio</h1>
          <p class="k-lead">Borra los contactos de prueba de una marca con todo lo suyo. El catálogo y los ajustes no se tocan.</p>
        </div>
      </header>`;
    }
    function marcas() {
      if ((datos.brands ?? []).length < 2) return '';
      return html`<div class="lz-brands" role="group" aria-label="Marca">
        ${datos.brands.map(
          b =>
            html`<button type="button" class="k-chip ${b.id === brandId ? 'on' : ''}" data-do="lz-brand" data-id="${b.id}" aria-pressed="${b.id === brandId}" ${attrs({ disabled: ocupado })}>${b.name}${b.realMode ? ' · clientes reales' : ''}</button>`,
        )}
      </div>`;
    }
    function hero() {
      const t = datos.totals;
      const cifra = (n, label) => html`<div class="lz-fig"><b>${num(n)}</b><span>${label}</span></div>`;
      return html`<div class="lz-hero">
        <div class="lz-hero-title"><span class="lz-cap">Hoy hay en</span><strong>${datos.brand.name}</strong></div>
        <div class="lz-figs">
          ${cifra(t.contacts, t.contacts === 1 ? 'contacto' : 'contactos')}
          ${cifra(t.conversations, t.conversations === 1 ? 'conversación' : 'conversaciones')}
          ${cifra(t.messages, t.messages === 1 ? 'mensaje' : 'mensajes')}
          ${cifra(t.orders, t.orders === 1 ? 'pedido' : 'pedidos')}
          ${cifra(t.enrollments, t.enrollments === 1 ? 'inscripción' : 'inscripciones')}
        </div>
      </div>`;
    }
    function fila(c) {
      const [label, tone] = KINDS[c.kind] ?? KINDS.lab;
      const on = keep.has(c.id);
      const detalle = [
        c.phoneEnd ? 'termina en ' + c.phoneEnd : '',
        c.optedOut ? 'pidió no recibir promociones' : '',
        plural(c.conversations, 'chat', 'chats'),
        plural(c.messages, 'mensaje', 'mensajes'),
        c.orders ? plural(c.orders, 'pedido', 'pedidos') : '',
        c.enrollments ? plural(c.enrollments, 'inscripción', 'inscripciones') : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return html`<button type="button" class="lz-row ${on ? 'on' : ''}" data-do="lz-pick" data-id="${c.id}" role="checkbox" aria-checked="${on}">
        <span class="lz-ck" aria-hidden="true"></span>
        <span class="lz-av" aria-hidden="true">${initials(c.name)}</span>
        <span class="lz-who"><b>${c.name}</b><small>${detalle}</small></span>
        <span class="lz-tags"><span class="k-chip ${tone}">${label}</span><small>${on ? 'Se conserva' : 'Se borra'}</small></span>
      </button>`;
    }
    function elegir() {
      const total = datos.contacts.length;
      const reales = datos.contacts.filter(c => c.kind === 'whatsapp').length;
      const fuera = total - keep.size;
      return html`<div class="k-card lz-block">
        <h2>¿A quién conservas?</h2>
        <p class="lz-note">Lo que marques se queda tal cual, con sus chats y sus pedidos. Todo lo demás se borra.</p>
        ${when(
          datos.brand.realMode,
          () =>
            html`<div class="k-notice k-notice--warn lz-real" role="note"><b>Esta marca ya puede tener clientes de verdad</b> (modo real o WhatsApp real conectado). Revisa uno por uno: ya vienen marcados los que escribieron desde un WhatsApp real; desmarca sólo los que sean pruebas.</div>`,
        )}
        <div class="lz-quick">
          ${when(
            reales,
            () => html`<button type="button" class="k-btn" data-do="lz-reales">Sólo WhatsApp real (${reales})</button>`,
          )}
          <button type="button" class="k-btn" data-do="lz-nadie">A nadie</button>
          <button type="button" class="k-btn" data-do="lz-todos">A todos</button>
        </div>
        <div class="lz-rows">${datos.contacts.map(fila)}</div>
        ${when(
          datos.orphanConversations,
          () =>
            html`<p class="k-hint">Además hay ${plural(datos.orphanConversations, 'conversación', 'conversaciones')} sin contacto en esta marca: también se van.</p>`,
        )}
        <div class="lz-bar">
          <span class="lz-count"><b>${plural(keep.size, 'se conserva', 'se conservan')}</b> · ${plural(fuera, 'se borra', 'se borran')}</span>
          <button type="button" class="k-btn k-btn--primary" data-do="lz-preview" ${attrs({ disabled: ocupado })}>${ocupado ? 'Contando…' : 'Ver qué se borra'}</button>
        </div>
      </div>`;
    }
    function cifras(summary) {
      return html`<div class="lz-parts">
        ${PARTS.filter(([key]) => summary[key]).map(
          ([key, label, tone]) =>
            html`<div class="lz-part lz-part--${tone}"><b>${num(summary[key])}</b><span>${label}</span></div>`,
        )}
      </div>`;
    }
    function revisar() {
      const s = plan.summary;
      const nada = !s.total;
      const coincide = flat(escrito) === flat(plan.brandName);
      const puede = coincide && (!plan.realMode || sabe);
      const campo = ctx.uid('confirmar');
      return html`<div class="k-card lz-block">
        <button type="button" class="k-btn k-back" data-do="lz-volver" ${attrs({ disabled: ocupado })}>Elegir de nuevo</button>
        <h2>Esto es lo que se borra de ${plan.brandName}</h2>
        ${when(
          nada,
          () => html`<p class="lz-note">Nada: con lo que elegiste conservar no queda nada que borrar.</p>`,
          () => html`
            <p class="lz-note">Es la cuenta exacta: el CRM hizo la limpieza en un ensayo y la deshizo. Todavía no se ha borrado nada.</p>
            ${cifras(s)}
            ${quienes()}
            <ul class="lz-keeps">
              <li><b>Se ${plan.kept === 1 ? 'conserva' : 'conservan'}:</b> ${plural(plan.kept, 'contacto', 'contactos')} con todo lo suyo.</li>
              <li><b>No se toca:</b> cursos, aperturas y horarios, conocimiento, recorridos, plantillas, secuencias, ajustes y el equipo.</li>
              ${when(
                plan.seats.length,
                () =>
                  html`<li><b>Vuelven lugares:</b> ${plan.seats.map(x => `${x.name} pasa de ${x.from} a ${x.to}`).join(' · ')}.</li>`,
              )}
            </ul>
            <details class="lz-detail">
              <summary>Ver el detalle técnico (${Object.keys(plan.tables).length} tablas)</summary>
              <ul>${Object.entries(plan.tables).map(([table, n]) => html`<li><code>${table}</code><span>${num(n)}</span></li>`)}</ul>
            </details>
            <div class="k-notice k-notice--bad" role="note">
              <b>No se puede deshacer desde el CRM.</b> Antes de borrar se guarda una copia completa de la base en el servidor, por si hubiera que recuperar algo.
            </div>
            <div class="k-field lz-confirm">
              <label class="k-label" for="${campo}">Para confirmar, escribe el nombre de la marca: <b>${plan.brandName}</b></label>
              <input class="k-input" id="${campo}" data-do="lz-escribir" autocomplete="off" spellcheck="false" value="${escrito}" placeholder="${plan.brandName}" />
            </div>
            ${when(
              plan.realMode,
              () =>
                html`<button type="button" class="lz-row lz-ack ${sabe ? 'on' : ''}" data-do="lz-sabe" role="checkbox" aria-checked="${sabe}">
                  <span class="lz-ck" aria-hidden="true"></span>
                  <span class="lz-who"><b>Sé que ${plan.brandName} ya atiende clientes reales</b><small>Lo que no marqué para conservar se borra para siempre.</small></span>
                </button>`,
            )}
            <div class="lz-bar">
              <span class="lz-count">${listoPara(coincide, puede)}</span>
              <button type="button" class="k-btn k-btn--danger" data-do="lz-apply" ${attrs({ disabled: !puede || ocupado })}>${ocupado ? 'Borrando…' : 'Borrar definitivamente'}</button>
            </div>
          `,
        )}
      </div>`;
    }
    // Con nombre: quiénes se borran. Es lo último que se ve antes de confirmar.
    function quienes() {
      const lista = plan.removed ?? [];
      if (!lista.length) return '';
      const TOPE = 60;
      const baja = lista.filter(c => c.optedOut).length;
      return html`<div class="lz-gone">
        <b>Se ${lista.length === 1 ? 'borra' : 'borran'} (${num(lista.length)}):</b>
        <ul>
          ${lista.slice(0, TOPE).map(c => {
            const [label] = KINDS[c.kind] ?? KINDS.lab;
            return html`<li><span>${c.name}</span><small>${[label, c.phoneEnd ? 'termina en ' + c.phoneEnd : ''].filter(Boolean).join(' · ')}</small></li>`;
          })}
        </ul>
        ${when(lista.length > TOPE, () => html`<p class="k-hint">…y ${num(lista.length - TOPE)} más.</p>`)}
        ${when(
          baja,
          () =>
            html`<p class="k-hint">${plural(baja, 'de ellos pidió', 'de ellos pidieron')} no recibir promociones: al borrarlo, esa baja deja de estar anotada en el CRM.</p>`,
        )}
      </div>`;
    }
    const listoPara = (coincide, puede) =>
      puede
        ? 'Listo para borrar.'
        : coincide
          ? 'Marca la casilla para activar el botón.'
          : 'Escribe el nombre para activar el botón.';
    function listo() {
      return html`<div class="k-card lz-block">
        <h2>${hecho.brandName} quedó en limpio</h2>
        <p class="lz-note">Esto fue lo que se borró. ${plural(hecho.kept, 'contacto se conservó', 'contactos se conservaron')} con todo lo suyo.</p>
        ${cifras(hecho.summary)}
        <ul class="lz-keeps">
          <li><b>Copia de seguridad:</b> <code>${hecho.backup}</code> en el servidor${hecho.files ? `, con ${plural(hecho.files, 'archivo', 'archivos')} de los chats borrados` : ''}.</li>
          ${when(
            hecho.seats.length,
            () =>
              html`<li><b>Lugares devueltos:</b> ${hecho.seats.map(x => `${x.name} pasó de ${x.from} a ${x.to}`).join(' · ')}.</li>`,
          )}
          <li>Si tienes Conversaciones abierta en otra pestaña, recárgala para verla al día.</li>
        </ul>
        <div class="lz-bar">
          <span class="lz-count"></span>
          <button type="button" class="k-btn k-btn--primary" data-do="lz-fin">Ver cómo quedó</button>
        </div>
      </div>`;
    }
    function historial() {
      const items = (datos.history ?? []).filter(h => h.summary);
      if (!items.length) return '';
      return html`<div class="k-card lz-block">
        <h2>Limpiezas anteriores</h2>
        <p class="lz-note">Cada copia se guarda en el servidor al menos 14 días.</p>
        <ul class="lz-history">
          ${items.map(
            h =>
              html`<li><b>${day(h.at)}</b><span>${h.brandName} · ${plural(h.summary.contacts, 'contacto', 'contactos')}, ${plural(h.summary.conversations, 'conversación', 'conversaciones')} y ${plural(h.summary.messages, 'mensaje', 'mensajes')}</span><code>backups/${h.folder}/</code></li>`,
          )}
        </ul>
      </div>`;
    }

    function cuerpo() {
      if (!datos.brand) return empty({ title: 'No hay marcas', text: 'Crea una marca para empezar.' });
      if (paso === 'listo' && hecho) return listo();
      if (datos.blocked)
        return html`${hero()}
          <div class="k-notice k-notice--warn" role="status">${datos.blocked.message}</div>`;
      if (paso === 'revisar' && plan) return html`${hero()} ${revisar()}`;
      if (!datos.totals.contacts && !datos.totals.conversations)
        return html`${hero()}
        ${empty({
          title: 'Esta marca ya está en limpio',
          text: 'No hay contactos ni conversaciones que borrar. Cuando hagas pruebas, aquí podrás quitarlas antes de abrir.',
        })}`;
      return html`${hero()} ${elegir()}`;
    }
    function pintar() {
      if (!vivo) return;
      if (error) return render(root, failure({ text: 'No se pudo cargar la limpieza.', error, retry: cargar }));
      if (!datos) return render(root, loading('Contando lo que hay…'));
      render(
        root,
        html`<section class="lz k-page">
          ${cabecera()} ${paso === 'listo' ? '' : marcas()}
          ${when(aviso, () => html`<div class="k-notice k-notice--${aviso.kind}" role="status">${aviso.text}</div>`)}
          ${cuerpo()} ${paso === 'elegir' ? historial() : ''}
        </section>`,
      );
    }

    // ---- Acciones ------------------------------------------------------------------------------------------------------
    async function verPlan() {
      if (ocupado) return;
      ocupado = true;
      aviso = null;
      pintar();
      try {
        const cuenta = await api.post('/api/limpieza/preview', { brandId, keep: [...keep] });
        // Si se borraría a alguien que todavía no aparecía en la lista (llegó mientras tanto), primero hay que verlo.
        if ((cuenta.removed ?? []).some(c => !vistos.has(c.id))) {
          ocupado = false;
          return cargar();
        }
        plan = cuenta;
        paso = 'revisar';
        escrito = '';
        sabe = false;
      } catch (e) {
        if (!isAbort(e)) aviso = { kind: 'bad', text: e.message || 'No se pudo calcular qué se borra.' };
      }
      ocupado = false;
      pintar();
    }
    async function borrar() {
      if (ocupado || !plan || flat(escrito) !== flat(plan.brandName) || (plan.realMode && !sabe)) return;
      ocupado = true;
      aviso = null;
      pintar();
      try {
        hecho = await api.post('/api/limpieza/apply', {
          brandId,
          keep: [...keep],
          previewToken: plan.previewToken,
          confirm: escrito,
          acknowledgeReal: plan.realMode ? sabe : undefined,
        });
        paso = 'listo';
        plan = null;
        escrito = '';
        ctx.toast('Limpieza terminada.');
      } catch (e) {
        if (!isAbort(e)) {
          aviso = { kind: 'bad', text: e.message || 'No se pudo borrar. No se cambió nada.' };
          if (e.code === 'stale_preview') {
            // Entró algo nuevo mientras se revisaba: hay que volver a contar.
            paso = 'elegir';
            plan = null;
            ocupado = false;
            return cargar();
          }
        }
      }
      ocupado = false;
      pintar();
    }

    root.addEventListener('click', event => {
      const el = event.target.closest('[data-do]');
      if (!el || !root.contains(el) || el.disabled) return;
      const d = el.dataset;
      if (d.do === 'lz-brand') {
        if (d.id === brandId) return;
        brandId = d.id;
        paso = 'elegir';
        plan = null;
        aviso = null;
        datos = null;
        pintar();
        return cargar();
      }
      if (d.do === 'lz-pick') {
        keep.has(d.id) ? keep.delete(d.id) : keep.add(d.id);
        return pintar();
      }
      if (d.do === 'lz-reales' || d.do === 'lz-nadie' || d.do === 'lz-todos') {
        keep.clear();
        for (const c of datos.contacts)
          if (d.do === 'lz-todos' || (d.do === 'lz-reales' && c.kind === 'whatsapp')) keep.add(c.id);
        return pintar();
      }
      if (d.do === 'lz-sabe') {
        sabe = !sabe;
        return pintar();
      }
      if (d.do === 'lz-preview') return verPlan();
      if (d.do === 'lz-volver') {
        paso = 'elegir';
        plan = null;
        aviso = null;
        return pintar();
      }
      if (d.do === 'lz-apply') return borrar();
      if (d.do === 'lz-fin') {
        paso = 'elegir';
        hecho = null;
        datos = null;
        sembrada = '';
        pintar();
        return cargar();
      }
    });
    root.addEventListener('input', event => {
      const el = event.target.closest('[data-do="lz-escribir"]');
      if (!el) return;
      const antes = flat(escrito) === flat(plan?.brandName);
      escrito = el.value;
      // Sólo se repinta cuando cambia si el nombre coincide: así no se pierde el cursor al escribir.
      if (antes !== (flat(escrito) === flat(plan?.brandName))) {
        const boton = root.querySelector('[data-do="lz-apply"]');
        const texto = root.querySelector('.lz-confirm ~ .lz-bar .lz-count, .lz-ack ~ .lz-bar .lz-count');
        const coincide = !antes;
        const puede = coincide && (!plan?.realMode || sabe);
        if (boton) boton.disabled = !puede;
        if (texto) texto.textContent = listoPara(coincide, puede);
      }
    });

    pintar();
    cargar();
    return () => {
      vivo = false;
    };
  },
};

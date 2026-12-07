/**
 * Pantalla «Por aprobar» (docs/PLAN_POR_APROBAR.md): la bandeja única de lo que espera el visto bueno de una persona.
 *
 * Junta, de todas las marcas que la persona puede ver, lo que hasta hoy se aprobaba en lugares distintos: propuestas del
 * asistente, plantillas de WhatsApp en borrador, difusiones en borrador, respuestas del conocimiento, comprobantes por
 * revisar y nombres para la constancia. A la izquierda la lista, con filtros por tipo; a la derecha la tarjeta de lo
 * elegido: quién lo dejó, «Así le llega», lo que hay que saber antes de aprobar (en rojo lo que lo impide, en ámbar los
 * avisos) y los botones.
 *
 * Esta pantalla no decide nada por su cuenta: cada botón llama a la ruta de siempre del módulo dueño (viene en
 * `actions[].call`, la arma el servidor), con una confirmación antes. «Pedir cambio a Claude» guarda una nota que el
 * asistente conectado lee con su herramienta; no aprueba ni cambia nada. Todo texto que venga del asistente o del
 * equipo se pinta escapado por la plantilla: es un dato, nunca una instrucción.
 *
 * «Aprobar varias»: con ese botón cada fila que se puede aprobar junto con otras lleva una casilla; «Aprobar N» pide UNA
 * confirmación que enseña cada una completa (su texto, lo que pasará y sus avisos) y después llama a la ruta de aprobar
 * de cada una, EN SERIE y a nombre de quien aprueba. No hay ruta que apruebe varias a la vez: cada aprobación conserva
 * sus garantías (la revisión que la persona vio, los avisos que leyó) y, si alguna no se pudo, se dice cuál y por qué.
 * Qué entra en un lote lo decide el servidor (`actions[].batch`): respuestas, propuestas y nombres de constancia; una
 * plantilla va a Meta una por una, y difusiones y comprobantes se deciden en su pantalla.
 *
 * Cambios frecuentes: al pedir un cambio a Claude, unos botones escriben por la persona lo que más se pide de ese tipo
 * («Hazla más corta», «Sin emojis»…). Tocar uno lo añade a la nota y tocarlo otra vez lo quita; se pueden juntar varios
 * y seguir escribiendo. Sólo llenan el cuadro: la nota se guarda con el botón de siempre.
 *
 * «Probar antes de aprobar»: en una respuesta en borrador, la persona escribe una pregunta como la haría un cliente y
 * ve lado a lado qué contesta hoy el asistente y qué contestaría con esa respuesta aprobada, con el veredicto dicho en
 * una frase (la usaría, gana otra, lo contesta el catálogo…). Es una simulación del servidor: no manda nada, no guarda
 * nada y no consulta a la IA. El resultado vive en memoria y se olvida si el borrador cambia.
 *
 * «Corregir ahora con IA»: al pedir un cambio, además de guardar la nota para Claude conectado, la IA del CRM puede
 * proponer la nueva versión de una respuesta en ese momento. La propuesta NO se guarda sola: se enseña con su «Antes /
 * Ahora» y la persona elige «Usar esta versión» (el borrador se corrige y sigue esperando su aprobación), «Otra versión»
 * o «Descartar». Cada propuesta es una llamada a la IA y cuenta contra su tope mensual. Sólo aparece si la IA está activa.
 *
 * Enlace directo: /crm#por-aprobar abre la pantalla y /crm#por-aprobar/<tipo>:<id> deja elegida esa tarjeta
 * (public/kit/deep-link.js abre la vista; aquí sólo se lee qué tarjeta).
 */
import { attrs, html, icon, render, when } from '../../kit/html.js';
import { listen } from '../../kit/events.js';
import { isAbort, newClientRef } from '../../kit/api.js';
import { dialog } from '../../kit/components/dialog.js';
import { glyph } from '../../kit/glyphs.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';
import { checkRequests, countEmojis, lengthChange, pairBlocks, wordDiff } from './diff.js';

// Cada tipo lleva su color (el mismo en el filtro, en la fila y en la tarjeta) y su icono: se reconoce sin leer.
const TIPO = {
  receipt: { tono: 'butter', icono: 'receipt' },
  proposal: { tono: 'peach', icono: 'sparkles' },
  wa_template: { tono: 'mint', icono: 'file-text' },
  broadcast: { tono: 'sky', icono: 'megaphone' },
  certificate_name: { tono: 'rose', icono: 'award' },
  knowledge: { tono: 'lilac', icono: 'book-open' },
};
const tonoDe = kind => TIPO[kind]?.tono || 'soft';
// Las partes de un mensaje que se pintan distinto (el servidor las rotula así): el encabezado pesa, el pie se apaga.
const PARTE = { Encabezado: 'encabezado', Pie: 'pie' };
const NOTE_MAX = 600;
const TRY_MAX = 500;
// «Probar antes de aprobar»: lo que el servidor concluyó, dicho en una frase. El tono pinta la marca (sí, no, ojo).
const VEREDICTO = {
  uses: {
    tono: 'si',
    texto: v =>
      v.replaces
        ? `Sí la usaría: contestaría con esta respuesta en lugar de «${v.replaces}», la que usa hoy.`
        : 'Sí la usaría: a esta pregunta el asistente contestaría con esta respuesta.',
  },
  // La usaría, pero el cliente leería lo mismo: ya hay otra aprobada que dice igual.
  uses_same: {
    tono: 'ojo',
    texto: v =>
      v.replaces
        ? `Sí la usaría, pero el cliente leería lo mismo que hoy: ya contesta igual la respuesta aprobada «${v.replaces}».`
        : 'Sí la usaría, pero el cliente leería lo mismo que hoy.',
  },
  other: {
    tono: 'no',
    texto: v => `No la usaría: para esta pregunta gana otra respuesta ya aprobada, «${v.winner}».`,
  },
  engine: {
    tono: 'no',
    texto: () =>
      'No la usaría: esta pregunta el asistente la contesta con los datos del catálogo o con una regla suya, no con el conocimiento.',
  },
  ai_with: {
    tono: 'ojo',
    texto: () =>
      'Aquí el asistente consultaría a la IA, y esta respuesta sí estaría entre lo que le pasa para contestar. La prueba no llama a la IA, así que no se ve el texto final.',
  },
  ai_without: {
    tono: 'no',
    texto: () =>
      'Aquí el asistente consultaría a la IA, y esta respuesta no estaría entre lo que le pasa para contestar.',
  },
  incomplete: {
    tono: 'no',
    texto: () => 'Así no la usaría: empieza con «Por completar» y el asistente se salta las respuestas sin terminar.',
  },
};
const MARCA = { si: 'check', no: 'x', ojo: 'flat' };
// Lo que más se le pide cambiar a cada tipo: un toque lo escribe en la nota para Claude.
const CAMBIOS = {
  knowledge: [
    'Hazla más corta.',
    'Más cálida y cercana.',
    'Sin emojis.',
    'Agrega el siguiente paso al final.',
    'Quita lo que no esté confirmado.',
  ],
  wa_template: [
    'Hazla más corta.',
    'Menos vendedora, más informativa.',
    'Sin emojis.',
    'Quita el pie.',
    'Agrega un botón de respuesta.',
  ],
  broadcast: ['Hazla más corta.', 'Menos vendedora, más informativa.', 'Sin emojis.', 'Acota a quién le llega.'],
  proposal: ['Hazlo más corto.', 'Más cálido y cercano.', 'Sin emojis.', 'Agrega el siguiente paso al final.'],
};
const EVENTOS = new Set([
  'por_aprobar.changed',
  'mcp_proposals.changed',
  'templates.changed',
  'broadcasts.changed',
  'course_access.changed',
]);
let enVivo = null;

// «hace 25 min», «hace 3 h», «hace 2 días»: para una persona, sin decimales.
function hace(instante, ahora) {
  if (!instante) return '';
  const m = Math.max(1, Math.round((ahora - instante) / 60_000));
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}
// En la fila basta «Claude»; el nombre de la conexión va en la tarjeta.
const quien = item => (item.by?.assistant ? 'Claude' : item.by?.name || '');
// Lista para decidir: nada lo impide y a esta persona le toca. «Le falta algo»: tiene algo en rojo.
const estaLista = item => !item.problems.length && item.canDecide;
const falta = item => item.problems.length > 0;
// El botón con el que entra en «Aprobar varias» (lo marca el servidor) y si hoy se puede usar.
const deLote = item => item.actions.find(a => a.batch && a.call && !a.disabled) || null;
const enLote = item => Boolean(estaLista(item) && deLote(item));
// En la confirmación de un lote, un texto largo enseña su inicio y se despliega entero: nada se aprueba sin poder leerlo.
const CORTO = 320;

// La tarjeta pedida por el enlace: «#por-aprobar/wa_template:<id>» → «wa_template:<id>».
function pedidaPorEnlace() {
  const m = /^#por-aprobar\/([a-z_]{3,30}:[A-Za-z0-9-]{1,64})$/.exec(globalThis.location?.hash || '');
  return m ? m[1] : null;
}

function fila(item, { elegida, variasMarcas, kinds, ahora, varias, marcada, ocupado }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  const icono = TIPO[item.kind]?.icono;
  const cabe = enLote(item);
  return html`<li class="pa-item" data-key="${item.key}" data-varias="${varias ? 'si' : 'no'}">
    ${when(
      varias && cabe,
      () =>
        html`<label class="k-check pa-marca">
        <input
          type="checkbox"
          data-do="marcar"
          data-id="${item.key}"
          aria-label="Elegir: ${item.title}"
          ${attrs({ checked: marcada, disabled: ocupado })}
        />
      </label>`,
    )}
    ${when(varias && !cabe, () => html`<span class="pa-marca pa-marca--no" aria-hidden="true"></span>`)}
    <button
      type="button"
      class="pa-fila"
      data-do="elegir"
      data-id="${item.key}"
      data-tono="${tonoDe(item.kind)}"
      ${attrs({ 'aria-current': elegida ? 'true' : null })}
    >
      <span class="pa-sello">${when(icono, () => icon(icono))}</span>
      <span class="pa-fila__texto">
        <span class="pa-fila__arriba">
          <span class="pa-fila__tipo">${variasMarcas ? `${tipo} · ${item.brandName}` : tipo}</span>
          <span class="pa-fila__hace">${hace(item.updatedAt, ahora)}</span>
        </span>
        <span class="pa-fila__titulo">${item.title}</span>
        <span class="pa-fila__pie">
          ${when(quien(item), () => html`<span class="pa-fila__quien">${quien(item)}</span>`)}
          ${when(falta(item), () => html`<span class="k-chip k-chip--bad">Le falta algo</span>`)}
          ${when(item.note, () => html`<span class="k-chip k-chip--accent">Con nota</span>`)}
          ${when(item.note?.changedAfter, () => html`<span class="k-chip k-chip--ok">Ya cambió</span>`)}
        </span>
      </span>
    </button>
  </li>`;
}

// «Así le llega»: el mensaje como lo verá la persona, sobre el color de su tipo. No imita a ningún servicio.
function muestra(item) {
  const p = item.preview;
  if (!p && !item.image) {
    // Sin mensaje que enseñar (un comprobante, un nombre): lo que hay que decidir, en grande.
    return html`<section class="pa-muestra pa-muestra--datos" aria-label="De qué se trata">
      <p class="pa-rotulo">De qué se trata</p>
      ${when(item.summary, () => html`<p class="pa-muestra__resumen">${item.summary}</p>`)}
      ${when(item.facts.length, () => fichaDatos(item.facts, 'pa-datos pa-datos--grande'))}
    </section>`;
  }
  return html`<section class="pa-muestra" aria-label="${p?.title || 'Vista previa'}">
    <p class="pa-rotulo">${p?.title || 'Vista previa'}</p>
    <div class="pa-globo">
      ${when(item.image, () => html`<img class="pa-globo__imagen" src="${item.image.url}" alt="${item.image.alt || ''}" />`)}
      ${(p?.blocks || []).map(
        b =>
          html`<div class="pa-globo__parte" data-parte="${PARTE[b.label] || ''}">
            ${when(b.label, () => html`<span class="pa-globo__rotulo">${b.label}</span>`)}
            <p class="pa-globo__texto">${b.text}</p>
          </div>`,
      )}
      ${when(
        p?.buttons?.length,
        () =>
          html`<div class="pa-globo__botones">${p.buttons.map(t => html`<span class="pa-globo__boton">${t}</span>`)}</div>`,
      )}
    </div>
    ${when(p?.more, () => html`<p class="pa-muestra__pie">Y ${p.more} más: se ven completos en su pantalla de siempre.</p>`)}
    ${when(p?.note, () => html`<p class="pa-muestra__pie">${p.note}</p>`)}
  </section>`;
}

function fichaDatos(facts, clase = 'pa-datos') {
  return html`<dl class="${clase}">
    ${facts.map(
      f =>
        html`<div class="pa-dato">
          <dt class="pa-dato__rotulo">${f.label}</dt>
          <dd class="pa-dato__valor">${f.value}</dd>
        </div>`,
    )}
  </dl>`;
}

function avisos(item) {
  if (!item.problems.length && !item.warnings.length && !item.ok.length) return '';
  const grupo = (textos, clase, nombre) =>
    when(
      textos.length,
      () =>
        html`<div class="k-notice ${clase} pa-aviso" role="group" aria-label="${nombre}">
          <ul class="pa-lista">
            ${textos.map(t => html`<li>${t}</li>`)}
          </ul>
        </div>`,
    );
  return html`<section class="pa-bloque" aria-label="Antes de decidir">
    <p class="pa-rotulo">Antes de decidir</p>
    ${grupo(item.problems, 'k-notice--bad', 'Lo que impide aprobarlo')}
    ${grupo(item.warnings, 'k-notice--warn', 'Avisos antes de aprobar')} ${grupo(item.ok, 'k-notice--ok', 'En orden')}
  </section>`;
}

/**
 * «Antes / Ahora»: cómo estaba el mensaje cuando la persona escribió su nota y cómo quedó, con lo que se quitó tachado
 * y lo nuevo subrayado. Sólo cuando esto cambió después de la nota y el servidor guardó el «antes».
 *
 * `grande` es la misma comparación en una ventana ancha: antes y ahora lado a lado, sin el botón de abrirla.
 */
function queCambio(item, grande = false, propuesta = false) {
  const n = item.note;
  if (!n?.changedAfter || !n.before) return '';
  const ahora = { blocks: item.preview?.blocks || [], buttons: (item.preview?.buttons || []).map(String) };
  const antes = { blocks: n.before.blocks || [], buttons: n.before.buttons || [] };
  const pares = pairBlocks(antes.blocks, ahora.blocks);
  const distintos = pares.filter(p => p.before !== p.after);
  const cambiaronBotones = antes.buttons.join('\n') !== ahora.buttons.join('\n');
  if (!distintos.length && !cambiaronBotones)
    return propuesta
      ? ''
      : html`<p class="pa-nota__estado">El mensaje quedó igual que cuando se escribió la nota: lo que cambió no se ve aquí.</p>`;

  const largo = lado => pares.reduce((suma, p) => suma + (p[lado] || '').length, 0);
  const emojis = lado =>
    lado.blocks.reduce((suma, b) => suma + countEmojis(b.text), 0) + countEmojis(lado.buttons.join(' '));
  // Lo que se puede contar, dicho en corto: sólo lo que de verdad cambió.
  const datos = [
    emojis(antes) !== emojis(ahora) && `Emojis: de ${emojis(antes)} a ${emojis(ahora)}`,
    antes.buttons.length !== ahora.buttons.length && `Botones: de ${antes.buttons.length} a ${ahora.buttons.length}`,
  ].filter(Boolean);
  const pedido = checkRequests(n.text, antes, ahora);
  const trozos = (lado, marca) =>
    lado.map(c => (c.changed ? (marca === 'del' ? html`<del>${c.text}</del>` : html`<ins>${c.text}</ins>`) : c.text));
  let sinMarcar = false;
  const partes = distintos.map(p => {
    const d = wordDiff(p.before ?? '', p.after ?? '');
    if (!d.compared) sinMarcar = true;
    const rotulo = p.label ? ` · ${p.label}` : '';
    return html`<div class="pa-diff__par">
      <div class="pa-diff__lado" data-lado="antes">
        <p class="pa-rotulo">Antes${rotulo}</p>
        ${p.before === null ? html`<p class="pa-diff__vacio">No estaba.</p>` : html`<p class="pa-diff__texto">${trozos(d.before, 'del')}</p>`}
      </div>
      <div class="pa-diff__lado" data-lado="ahora">
        <p class="pa-rotulo">Ahora${rotulo}</p>
        ${p.after === null ? html`<p class="pa-diff__vacio">Se quitó.</p>` : html`<p class="pa-diff__texto">${trozos(d.after, 'ins')}</p>`}
      </div>
    </div>`;
  });
  // Un botón que sólo está de un lado va marcado; los que siguen, tal cual.
  const botones = (lista, otra, marca) =>
    lista.length
      ? lista.map((t, i) => [
          i ? ' · ' : '',
          otra.includes(t) ? t : marca === 'del' ? html`<del>${t}</del>` : html`<ins>${t}</ins>`,
        ])
      : 'Ninguno';
  return html`<div class="pa-diff ${grande ? 'pa-diff--grande' : ''}" aria-label="Qué cambió después de la nota">
    ${when(
      !grande,
      () =>
        html`<div class="pa-diff__cabeza">
          <p class="pa-rotulo">${propuesta ? 'Qué cambiaría' : 'Qué cambió'}</p>
          ${when(
            !propuesta,
            () => html`<button type="button" class="k-link pa-diff__abrir" data-do="ver-cambio">Ver en grande</button>`,
          )}
        </div>`,
    )}
    ${when(distintos.length, () => html`<p class="pa-diff__resumen">${lengthChange(largo('before'), largo('after'))}</p>`)}
    ${when(datos.length, () => html`<p class="pa-diff__datos">${datos.join(' · ')}</p>`)}
    ${when(
      pedido.length,
      () =>
        html`<div class="pa-diff__pedido">
          <p class="pa-rotulo">¿Hizo lo que pediste?</p>
          <ul class="pa-diff__lista">
            ${pedido.map(
              r =>
                html`<li class="pa-diff__punto" data-ok="${r.ok ? 'si' : 'no'}">
                  <span class="pa-diff__marca" aria-hidden="true">${glyph(r.ok ? 'check' : 'x')}</span>
                  <span>${r.text}</span>
                </li>`,
            )}
          </ul>
          <p class="pa-diff__clave">Sólo se revisa lo que se puede contar (largo, emojis, pie, botones). Lo demás léelo tú.</p>
        </div>`,
    )}
    ${partes}
    ${when(
      cambiaronBotones,
      () =>
        html`<div class="pa-diff__par">
          <div class="pa-diff__lado" data-lado="antes">
            <p class="pa-rotulo">Antes · Botones</p>
            <p class="pa-diff__texto">${botones(antes.buttons, ahora.buttons, 'del')}</p>
          </div>
          <div class="pa-diff__lado" data-lado="ahora">
            <p class="pa-rotulo">Ahora · Botones</p>
            <p class="pa-diff__texto">${botones(ahora.buttons, antes.buttons, 'ins')}</p>
          </div>
        </div>`,
    )}
    ${
      sinMarcar
        ? html`<p class="pa-diff__clave">Es muy largo para marcar palabra por palabra: compáralo completo.</p>`
        : html`<p class="pa-diff__clave"><del>Tachado</del>: lo que se quitó. <ins>Subrayado</ins>: lo nuevo.</p>`
    }
  </div>`;
}

/**
 * «Probar antes de aprobar»: una pregunta de cliente y, lado a lado, lo que el asistente contesta hoy y lo que
 * contestaría con esta respuesta aprobada. `hecho` es el último resultado de esta tarjeta (o nada).
 */
function prueba(item, { uid, pregunta, probando, hecho }) {
  const campo = uid('prueba');
  const clase = hecho?.verdict?.kind === 'uses' && hecho.same ? 'uses_same' : hecho?.verdict?.kind;
  const v = hecho ? VEREDICTO[clase] || VEREDICTO.engine : null;
  const lado = (cual, rotulo, r) =>
    html`<div class="pa-prueba__lado" data-lado="${cual}">
      <p class="pa-prueba__rotulo">${rotulo}</p>
      <div class="pa-prueba__globo">
        <p class="pa-prueba__texto">${r.reply || 'No contesta nada.'}</p>
        ${when(
          r.buttons?.length,
          () =>
            html`<div class="pa-prueba__botones">
              ${r.buttons.map(t => html`<span class="pa-prueba__boton">${t}</span>`)}
            </div>`,
        )}
      </div>
      ${when(r.handoff, () => html`<p class="pa-prueba__nota">Y pasa la conversación a una persona.</p>`)}
      ${when(
        r.ai,
        () =>
          html`<p class="pa-prueba__nota">
            Aquí consultaría a la IA. La prueba no la llama: éste es el texto que queda si la IA no ayuda.
          </p>`,
      )}
    </div>`;
  return html`<section class="pa-prueba" aria-label="Probar antes de aprobar">
    <p class="pa-rotulo">Pruébala antes de aprobar</p>
    <form class="pa-prueba__form" data-form="prueba" novalidate>
      <label class="k-label" for="${campo}">Escribe una pregunta como la haría un cliente</label>
      <div class="pa-prueba__fila">
        <input
          class="k-input pa-prueba__campo"
          id="${campo}"
          name="pregunta"
          type="text"
          maxlength="${TRY_MAX}"
          autocomplete="off"
          value="${pregunta}"
        />
        <button type="submit" class="k-btn pa-prueba__btn" ${attrs({ disabled: probando })}>
          ${probando ? 'Probando…' : 'Probar'}
        </button>
      </div>
      <p class="k-hint">Es una simulación: no manda nada, no guarda nada y no gasta IA.</p>
    </form>
    <div class="pa-prueba__resultado" aria-live="polite">
      ${when(
        hecho,
        () =>
          html`<p class="pa-prueba__veredicto" data-tono="${v.tono}">
              <span class="pa-prueba__marca" aria-hidden="true">${glyph(MARCA[v.tono])}</span>
              <span>${v.texto(hecho.verdict)}</span>
            </p>
            <p class="pa-prueba__que">
              Pregunta probada: «${hecho.question}»${hecho.course ? ` · como si preguntaran por el curso «${hecho.course}»` : ''}
            </p>
            <div class="pa-prueba__par" data-iguales="${hecho.same ? 'si' : 'no'}">
              ${
                hecho.same
                  ? lado('despues', 'Contesta lo mismo hoy y si la apruebas', hecho.after)
                  : html`${lado('hoy', 'Hoy contesta', hecho.today)} ${lado('despues', 'Si la apruebas', hecho.after)}`
              }
            </div>`,
      )}
    </div>
  </section>`;
}

/**
 * «Corregir ahora con IA»: la versión que propone la IA del CRM para una respuesta, con lo que cambiaría. Todavía no
 * se guardó nada: la persona la usa, pide otra o la descarta. `p` es {token, answer, note}.
 */
function propuestaIA(item, p, { ocupado, corrigiendo }) {
  // La misma comparación de «Antes / Ahora»: el antes es el borrador de hoy y el ahora, la propuesta.
  const comparada = {
    preview: { blocks: [{ label: '', text: p.answer }], buttons: [] },
    note: { text: p.note, changedAfter: true, before: { blocks: item.preview?.blocks || [], buttons: [] } },
  };
  return html`<section class="pa-propuesta" aria-label="Propuesta de la IA">
    <p class="pa-rotulo">Propuesta de la IA · todavía sin guardar</p>
    <p class="pa-propuesta__pedido">Pediste: «${p.note}»</p>
    <div class="pa-propuesta__globo">
      <p class="pa-propuesta__texto">${p.answer}</p>
    </div>
    <p class="pa-propuesta__nota">
      Si la usas, el borrador cambia a esta versión y sigue esperando tu aprobación. Nada se manda a los clientes.
    </p>
    <div class="k-actions">
      <button type="button" class="k-btn k-btn--primary" data-do="usar-propuesta" ${attrs({ disabled: ocupado || corrigiendo })}>
        Usar esta versión
      </button>
      <button type="button" class="k-btn" data-do="otra-propuesta" ${attrs({ disabled: ocupado || corrigiendo })}>
        ${corrigiendo ? 'Corrigiendo…' : 'Otra versión'}
      </button>
      <button type="button" class="k-btn k-btn--ghost" data-do="descartar-propuesta" ${attrs({ disabled: ocupado || corrigiendo })}>
        Descartar
      </button>
    </div>
    ${queCambio(comparada, false, true)}
  </section>`;
}

function notaDelEquipo(item, ocupado) {
  const n = item.note;
  if (!n) return '';
  return html`<section class="pa-nota" aria-label="Nota para Claude">
    <p class="pa-rotulo">Nota para Claude · ${n.mine ? 'tuya' : n.author}</p>
    <p class="pa-nota__texto">${n.text}</p>
    <p class="pa-nota__estado">
      ${
        n.changedAfter
          ? 'Esto cambió después de la nota: revísalo de nuevo.'
          : 'Claude la lee la próxima vez que trabaje en esta marca. Mientras, esto no cambia.'
      }
    </p>
    ${queCambio(item)}
    ${when(
      n.canClose,
      () =>
        html`<div class="k-actions">
          <button type="button" class="k-btn" data-do="quitar-nota" data-id="${n.id}" ${attrs({ disabled: ocupado })}>
            Quitar la nota
          </button>
        </div>`,
    )}
  </section>`;
}

function detalle(item, { kinds, ahora, ocupado, notaAbierta, borrador, uid, posicion, total, probar, ia }) {
  const tipo = kinds.find(k => k.id === item.kind)?.label || item.kind;
  const campo = uid('nota');
  // Lo que hace el botón principal, dicho antes de tocarlo: el mismo texto de su confirmación (lo arma el servidor).
  const principal = item.actions.find(a => a.tone === 'primary' && a.call && a.confirm?.text);
  const efecto = principal && !principal.disabled ? principal.confirm.text : '';
  const conMuestra = Boolean(item.preview || item.image);
  // Si lo suyo cambió después de la nota, la nota (con su «Antes / Ahora») es lo primero que se ve al volver.
  const cambioTrasNota = Boolean(item.note?.changedAfter);
  return html`<article class="pa-detalle__tarjeta" data-key="${item.key}" data-tono="${tonoDe(item.kind)}">
    <header class="pa-banda">
      <div class="pa-banda__fila">
        <button type="button" class="pa-banda__btn pa-volver" data-do="volver">${glyph('chevron-left')} Lista</button>
        <span class="k-chip k-chip--accent">${tipo}</span>
        <span class="k-chip pa-banda__marca">${item.brandName}</span>
        <span class="pa-paso">
          <button
            type="button"
            class="pa-banda__btn pa-banda__btn--icono"
            data-do="anterior"
            aria-label="Anterior"
            ${attrs({ disabled: posicion <= 1 })}
          >
            ${glyph('chevron-left')}
          </button>
          <span class="pa-paso__n" aria-live="polite">${posicion} de ${total}</span>
          <button
            type="button"
            class="pa-banda__btn pa-banda__btn--icono"
            data-do="siguiente"
            aria-label="Siguiente"
            ${attrs({ disabled: posicion >= total })}
          >
            ${glyph('chevron-right')}
          </button>
        </span>
      </div>
      <h2 class="pa-titulo">${item.title}</h2>
      <p class="pa-banda__quien">
        ${item.by?.assistant ? `Lo dejó Claude (conexión «${item.by.name}»)` : item.by?.name ? `De ${item.by.name}` : ''}
        ${item.updatedAt ? ` · ${hace(item.updatedAt, ahora)}` : ''}
      </p>
    </header>
    <div class="pa-cuerpo">
      ${
        item.tryable
          ? html`<div class="pa-columna">${muestra(item)} ${prueba(item, { uid, ...probar })}</div>`
          : muestra(item)
      }
      <div class="pa-lado">
        ${when(ia.propuesta, () => propuestaIA(item, ia.propuesta, { ocupado, corrigiendo: ia.corrigiendo }))}
        ${when(cambioTrasNota, () => notaDelEquipo(item, ocupado))}
        ${when(
          conMuestra && item.summary && item.summary !== efecto,
          () =>
            html`<section class="pa-bloque" aria-label="Qué es">
              <p class="pa-rotulo">Qué es</p>
              <p class="pa-resumen">${item.summary}</p>
            </section>`,
        )}
        ${when(conMuestra && item.facts.length, () => fichaDatos(item.facts))}
        ${when(
          item.assistantNote,
          () =>
            html`<section class="pa-bloque" aria-label="Nota escrita por el asistente">
              <p class="pa-rotulo">Nota escrita por el asistente</p>
              <p class="pa-texto">${item.assistantNote}</p>
            </section>`,
        )}
        ${avisos(item)}
        ${when(
          efecto,
          () =>
            html`<section class="pa-efecto" aria-label="Qué pasa al tocar el botón">
              <p class="pa-rotulo">Al tocar «${principal.label}»</p>
              <p class="pa-efecto__texto">${efecto}</p>
            </section>`,
        )}
        ${when(!cambioTrasNota, () => notaDelEquipo(item, ocupado))}
        ${when(!item.canDecide && item.cannotWhy, () => html`<p class="pa-porque">${item.cannotWhy}</p>`)}
        ${when(
          item.screen,
          () =>
            html`<button type="button" class="k-link pa-enlace pa-enlace--cuerpo" data-do="ir" data-target="${item.screen.view}">
              Abrir en su pantalla de siempre: ${item.screen.label}
            </button>`,
        )}
      </div>
    </div>
    <footer class="pa-pie">
      ${when(
        item.noteable && notaAbierta,
        () =>
          html`<form class="pa-form" data-form="nota" novalidate>
            <label class="k-label" for="${campo}">¿Qué quieres que Claude cambie?</label>
            ${when(
              CAMBIOS[item.kind]?.length,
              () =>
                html`<div class="pa-cambios" role="group" aria-label="Cambios frecuentes">
                  ${CAMBIOS[item.kind].map(
                    frase =>
                      html`<button
                        type="button"
                        class="pa-estado__btn pa-cambio"
                        data-do="cambio"
                        data-id="${frase}"
                        aria-pressed="${borrador.includes(frase) ? 'true' : 'false'}"
                      >
                        ${frase.replace(/\.$/, '')}
                      </button>`,
                  )}
                </div>`,
            )}
            <textarea class="k-input pa-form__texto" id="${campo}" name="nota" rows="3" maxlength="${NOTE_MAX}" placeholder="Toca un cambio frecuente o escríbelo con tus palabras.">
${borrador}</textarea
            >
            <p class="k-hint">
              ${
                item.fixable
                  ? '«Guardar la nota» la deja para Claude conectado. «Corregir ahora con IA» te enseña la nueva versión aquí mismo y tú decides si se queda (usa la IA del CRM y cuenta en su tope mensual).'
                  : 'No aprueba ni cambia nada: Claude la lee cuando le pidas seguir con esta marca.'
              }
            </p>
            <div class="k-actions">
              ${when(
                item.fixable,
                () =>
                  html`<button type="button" class="k-btn k-btn--primary pa-form__ia" data-do="corregir-ia" ${attrs({ disabled: ocupado || ia.corrigiendo })}>
                    ${ia.corrigiendo ? 'Corrigiendo…' : 'Corregir ahora con IA'}
                  </button>`,
              )}
              <button type="submit" class="k-btn ${item.fixable ? '' : 'k-btn--primary'}" ${attrs({ disabled: ocupado || ia.corrigiendo })}>Guardar la nota</button>
              <button type="button" class="k-btn k-btn--ghost" data-do="cerrar-nota">Cancelar</button>
            </div>
          </form>`,
      )}
      <div class="pa-pie__fila" ${attrs({ hidden: Boolean(item.noteable && notaAbierta) })}>
        <div class="pa-pie__botones">
          ${item.actions.map(
            a =>
              html`<button
                type="button"
                class="k-btn ${a.tone === 'primary' ? 'k-btn--primary pa-pie__principal' : a.tone === 'danger' ? 'k-btn--danger' : ''}"
                data-do="accion"
                data-id="${a.id}"
                ${attrs({ disabled: ocupado, title: a.disabled || null, 'aria-disabled': a.disabled ? 'true' : null })}
              >
                ${a.label}
              </button>`,
          )}
          ${when(
            item.noteable && !notaAbierta,
            () =>
              html`<button type="button" class="k-btn pa-pie__claude" data-do="abrir-nota" ${attrs({ disabled: ocupado })}>
                ${item.note ? 'Cambiar la nota para Claude' : 'Pedir cambio a Claude'}
              </button>`,
          )}
        </div>
        ${when(
          item.screen,
          () =>
            html`<button type="button" class="k-link pa-enlace pa-enlace--pie" data-do="ir" data-target="${item.screen.view}">
              Abrir en su pantalla de siempre: ${item.screen.label}
            </button>`,
        )}
      </div>
    </footer>
  </article>`;
}

export default {
  mount(root, ctx) {
    const api = ctx.api;
    const keep = ctx.keep;
    let montado = true;
    let datos = null;
    let ocupado = false;
    let filtro = keep.get('filtro') || 'all';
    // Además del tipo: todas, sólo las listas para decidir o sólo las que tienen algo en rojo.
    let estado = keep.get('estado') || 'all';
    let elegida = pedidaPorEnlace() || keep.get('elegida') || null;
    // En celular la tarjeta ocupa la pantalla: sólo se muestra cuando la persona tocó una fila (o llegó por un enlace).
    let abierta = Boolean(pedidaPorEnlace());
    // Quien llega por un enlace a una tarjeta la ve aunque la última vez dejara un filtro puesto.
    if (abierta) {
      filtro = 'all';
      estado = 'all';
    }
    // El enlace ya se leyó: se quita de la dirección para que recargar la página no vuelva a traer aquí.
    if ((globalThis.location?.hash || '').startsWith('#por-aprobar'))
      globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
    let notaAbierta = false;
    let refNota = null;
    // «Aprobar varias»: si las casillas están a la vista, lo elegido, por cuál va y lo que no se pudo del último lote.
    let varias = false;
    let marcadas = new Set();
    let avance = '';
    let resultado = null;
    const borradores = keep.get('borradores') || keep.set('borradores', new Map()).get('borradores');
    // «Probar antes de aprobar»: la pregunta escrita en cada tarjeta, su último resultado y cuál se está probando.
    const preguntas = new Map();
    const pruebas = new Map();
    let probando = null;
    // «Corregir ahora con IA»: la propuesta sin guardar de cada tarjeta y cuál se está pidiendo.
    const propuestas = new Map();
    let corrigiendo = null;
    const marca = ctx.brand && ctx.brand !== 'all' ? ctx.brand : '';

    render(
      root,
      html`<section class="k-page pa">
        <header class="k-head">
          <div>
            <span class="k-eyebrow">Atención</span>
            <p class="k-lead">
              Todo lo que espera tu visto bueno, en un solo lugar: lo que dejó Claude y lo que mandaron los clientes.
            </p>
          </div>
        </header>
        <div data-cuerpo>${loading('Buscando lo pendiente…')}</div>
      </section>`,
    );
    const cuerpo = root.querySelector('[data-cuerpo]');

    const deTipo = () => (filtro === 'all' ? datos.items : datos.items.filter(i => i.kind === filtro));
    const visibles = () =>
      estado === 'ready' ? deTipo().filter(estaLista) : estado === 'blocked' ? deTipo().filter(falta) : deTipo();
    const actual = () => datos?.items.find(i => i.key === elegida) || null;

    // La barra de «Aprobar varias»: cerrada es un botón; abierta dice cuántas van y lleva «Aprobar N».
    function barraVarias(lista, posibles) {
      if (!varias) {
        return when(
          posibles.length >= 2,
          () =>
            html`<button type="button" class="k-btn pa-varias__abrir" data-do="varias" ${attrs({ disabled: ocupado })}>
              ${glyph('check')} Aprobar varias
            </button>`,
        );
      }
      const deTodas = posibles.filter(i => deLote(i).batch.selectAll !== false);
      const todas = deTodas.length > 0 && deTodas.every(i => marcadas.has(i.key));
      const n = marcadas.size;
      const fuera = lista.length - posibles.length;
      return html`<section class="pa-varias" aria-label="Aprobar varias">
        <p class="pa-varias__cuenta" role="status">
          ${avance || (n === 0 ? 'Marca las que quieres aprobar de una vez.' : n === 1 ? '1 elegida' : `${n} elegidas`)}
        </p>
        <div class="pa-varias__botones">
          <button type="button" class="k-btn k-btn--primary" data-do="aprobar-varias" ${attrs({ disabled: ocupado || n === 0 })}>
            Aprobar ${n || ''}
          </button>
          ${when(
            deTodas.length,
            () =>
              html`<button type="button" class="k-btn" data-do="${todas ? 'ninguna' : 'todas'}" ${attrs({ disabled: ocupado })}>
                ${todas ? 'Quitar todas' : `Elegir todas (${deTodas.length})`}
              </button>`,
          )}
          <button type="button" class="k-btn k-btn--ghost" data-do="salir-varias" ${attrs({ disabled: ocupado })}>Salir</button>
        </div>
      </section>
        ${when(
          fuera > 0,
          () =>
            html`<p class="k-hint pa-varias__nota">
              Las que no tienen casilla se deciden una por una, en su tarjeta.
            </p>`,
        )}`;
    }

    // Lo que no se pudo del último lote, hasta que la persona lo cierre.
    function resumenLote() {
      return when(
        resultado,
        () =>
          html`<section class="pa-resultado" aria-label="Resultado de aprobar varias">
            <p class="pa-rotulo">${resultado.bien} de ${resultado.total} aprobadas</p>
            <p class="pa-resultado__texto">Éstas no se aprobaron. Si siguen en la lista, ábrelas para ver cómo quedaron:</p>
            <ul class="pa-resultado__lista">
              ${resultado.fallos.map(
                f =>
                  html`<li>
                    <strong>${f.title}</strong>
                    <span class="pa-resultado__motivo">${f.motivo}</span>
                  </li>`,
              )}
            </ul>
            <div class="k-actions">
              <button type="button" class="k-btn" data-do="cerrar-resultado">Entendido</button>
            </div>
          </section>`,
      );
    }

    function pintar() {
      const { items, counts, kinds, brands } = datos;
      if (!items.length) {
        render(
          cuerpo,
          html`<div class="k-card">
            ${empty({
              title: 'No hay nada esperando tu visto bueno',
              text: 'Aquí aparece lo que Claude deja listo (propuestas, plantillas, difusiones y respuestas) y lo que mandan los clientes (comprobantes y nombres para su constancia).',
            })}
          </div>`,
        );
        return;
      }
      if (filtro !== 'all' && !counts[filtro]) filtro = 'all';
      const listas = deTipo().filter(estaLista).length;
      const faltan = deTipo().filter(falta).length;
      // El filtro por estado sólo tiene sentido si separa algo; si se quedó sin nada, vuelve a «Todas».
      const conEstado = listas > 0 && faltan > 0;
      if (!conEstado || !visibles().length) estado = 'all';
      const lista = visibles();
      if (!lista.some(i => i.key === elegida)) elegida = lista[0]?.key || null;
      // Lo elegido sólo vale mientras siga pendiente y se pueda aprobar; sin nada que juntar, las casillas se guardan.
      marcadas = new Set(items.filter(i => enLote(i) && marcadas.has(i.key)).map(i => i.key));
      const posibles = lista.filter(enLote);
      if (varias && !items.some(enLote)) varias = false;
      keep.set('filtro', filtro);
      keep.set('estado', estado);
      keep.set('elegida', elegida);
      const item = actual();
      const variasMarcas = !marca && brands.length > 1;
      const ahora = datos.now || Date.now();
      const pestana = (id, label, n) =>
        html`<button type="button" class="k-tab" role="tab" data-do="filtrar" data-id="${id}" aria-selected="${filtro === id ? 'true' : 'false'}">
          ${when(id !== 'all', () => html`<span class="pa-punto" data-tono="${tonoDe(id)}"></span>`)} ${label}
          <span class="k-tab__count">${n}</span>
        </button>`;
      const porEstado = (id, label, n) =>
        html`<button type="button" class="pa-estado__btn" data-do="estado" data-id="${id}" aria-pressed="${estado === id ? 'true' : 'false'}">
          ${label}${when(n !== null, () => html` <span class="pa-estado__n">${n}</span>`)}
        </button>`;
      const posicion = lista.findIndex(i => i.key === elegida) + 1;
      render(
        cuerpo,
        html`<div class="k-stack pa-marco" data-abierta="${abierta && item ? 'si' : 'no'}">
          <div class="k-tabs" role="tablist" aria-label="Filtrar por tipo">
            ${pestana('all', 'Todo', counts.all)} ${kinds.filter(k => counts[k.id]).map(k => pestana(k.id, k.plural, counts[k.id]))}
          </div>
          ${when(
            datos.truncated?.length,
            () =>
              html`<p class="k-hint">Hay más de las que caben aquí: se muestran las más recientes de cada tipo.</p>`,
          )}
          <div class="pa-cols" data-abierta="${abierta && item ? 'si' : 'no'}">
            <div class="pa-izq">
              ${when(
                conEstado,
                () =>
                  html`<div class="pa-estado" role="group" aria-label="Filtrar por estado">
                    ${porEstado('all', 'Todas', null)} ${porEstado('ready', 'Listas para decidir', listas)}
                    ${porEstado('blocked', 'Les falta algo', faltan)}
                  </div>`,
              )}
              ${barraVarias(lista, posibles)} ${resumenLote()}
              <ul class="pa-lista-filas" aria-label="Pendientes">
                ${lista.map(i =>
                  fila(i, {
                    elegida: i.key === elegida,
                    variasMarcas,
                    kinds,
                    ahora,
                    varias,
                    marcada: marcadas.has(i.key),
                    ocupado,
                  }),
                )}
              </ul>
            </div>
            <div class="pa-detalle">
              ${when(item, () =>
                detalle(item, {
                  kinds,
                  ahora,
                  ocupado,
                  notaAbierta,
                  borrador: borradores.get(item.key) || '',
                  uid: ctx.uid,
                  posicion,
                  total: lista.length,
                  ia: {
                    corrigiendo: corrigiendo === item.key,
                    // Una propuesta sólo vale para el texto que se le dio a la IA: si el borrador cambió, se olvida.
                    propuesta: propuestas.get(item.key)?.stamp === item.stamp ? propuestas.get(item.key) : null,
                  },
                  probar: {
                    pregunta: preguntas.get(item.key) ?? item.title,
                    probando: probando === item.key,
                    // Un resultado sólo vale para el texto con el que se probó: si el borrador cambió, se olvida.
                    hecho: pruebas.get(item.key)?.stamp === item.stamp ? pruebas.get(item.key) : null,
                  },
                }),
              )}
            </div>
          </div>
        </div>`,
      );
    }

    // Lo mismo que ya se ve, sin contar la hora del servidor: para no repintar por un aviso que no cambió nada.
    const firma = d => JSON.stringify({ ...d, now: 0 });

    // `soloSiCambio`: la recarga la pidió un aviso en vivo; si la lista llegó igual, la pantalla no se toca (ni el
    // lugar, ni lo que la persona está escribiendo).
    async function cargar({ soloSiCambio = false } = {}) {
      let nuevos;
      try {
        nuevos = await api.get('/api/por-aprobar', marca ? { brand: marca } : undefined);
      } catch (error) {
        // Un aviso en vivo que no pudo traer la lista deja la pantalla como estaba.
        if (montado && !isAbort(error) && !(soloSiCambio && datos))
          render(cuerpo, failure({ title: 'No se pudo cargar lo pendiente', error, retry: 'reintentar' }));
        return;
      }
      if (soloSiCambio && datos && firma(nuevos) === firma(datos)) return;
      datos = nuevos;
      if (montado) pintar();
    }

    // Lo que sigue en la lista después de decidir una: la persona no vuelve arriba.
    function siguiente(key) {
      const lista = visibles();
      const i = lista.findIndex(x => x.key === key);
      return lista[i + 1]?.key || lista[i - 1]?.key || null;
    }

    // Pasar a la anterior o a la siguiente de la lista que se ve, sin volver a ella.
    function mover(paso) {
      if (!datos || ocupado) return false;
      const lista = visibles();
      const destino = lista[lista.findIndex(x => x.key === elegida) + paso];
      if (!destino) return false;
      elegida = destino.key;
      notaAbierta = false;
      pintar();
      const cuerpoTarjeta = root.querySelector('.pa-cuerpo');
      if (cuerpoTarjeta) cuerpoTarjeta.scrollTop = 0;
      return true;
    }

    async function ejecutar(accionId) {
      const item = actual();
      const a = item?.actions.find(x => x.id === accionId);
      if (!a || ocupado) return;
      if (a.open) return ctx.go(a.open);
      if (a.chat) return ctx.openConversation(a.chat);
      if (a.disabled) return ctx.toast(a.disabled);
      const eleccion = await dialog({
        title: a.confirm?.title || a.label,
        content: html`<p class="pa-confirma__que">${item.title}</p>
          <p>${a.confirm?.text || ''}</p>
          ${when(
            a.tone !== 'danger' && item.warnings.length,
            () =>
              html`<ul class="pa-lista pa-confirma__avisos">
                ${item.warnings.map(t => html`<li>${t}</li>`)}
              </ul>`,
          )}
          <p class="k-hint">Queda a tu nombre.</p>`,
        actions: [
          { id: 'no', label: 'Cancelar', autofocus: a.tone === 'danger' },
          {
            id: 'si',
            label: a.confirm?.yes || a.label,
            primary: a.tone !== 'danger',
            danger: a.tone === 'danger',
            autofocus: a.tone !== 'danger',
          },
        ],
      });
      if (eleccion !== 'si' || !montado) return;
      const despues = siguiente(item.key);
      ocupado = true;
      pintar();
      try {
        await api(a.call.path, { method: a.call.method || 'POST', body: a.call.body ?? {} });
        ctx.toast(a.done || 'Listo.');
        // Se queda en la tarjeta que sigue (también en celular): decidir varias seguidas no obliga a volver a la lista.
        elegida = despues;
        notaAbierta = false;
        if (!despues) abierta = false;
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    // Una confirmación con cada una completa; después, la ruta de aprobar de cada una, en serie y en el orden del servidor.
    async function aprobarVarias() {
      if (ocupado || !datos) return;
      const lista = datos.items
        .filter(i => marcadas.has(i.key) && enLote(i))
        .sort((a, b) => (deLote(a).batch.order ?? 1) - (deLote(b).batch.order ?? 1));
      if (!lista.length) return ctx.toast('Marca primero las que quieres aprobar.');
      const { kinds, brands } = datos;
      const variasMarcas = !marca && brands.length > 1;
      const conAvisos = lista.filter(i => i.warnings.length).length;
      const texto = t =>
        t.length <= CORTO
          ? html`<p class="pa-lote__texto">${t}</p>`
          : html`<p class="pa-lote__texto">${t.slice(0, CORTO).trimEnd()}…</p>
              <details class="pa-lote__largo">
                <summary class="pa-lote__ver">Ver completo (${t.length} caracteres)</summary>
                <p class="pa-lote__texto">${t}</p>
              </details>`;
      const eleccion = await dialog({
        title: lista.length === 1 ? 'Aprobar 1 pendiente' : `Aprobar ${lista.length} de una vez`,
        wide: true,
        content: html`<p>Se aprueban ahora, una por una y a tu nombre. Esto es lo que pasa con cada una:</p>
          ${when(
            conAvisos,
            () =>
              html`<p class="pa-lote__ojo">
                ${conAvisos === 1 ? 'Una trae un aviso' : `${conAvisos} traen avisos`}: léelos antes de aprobar.
              </p>`,
          )}
          <ol class="pa-lote">
            ${lista.map(i => {
              const tipo = kinds.find(k => k.id === i.kind)?.label || i.kind;
              const a = deLote(i);
              return html`<li class="pa-lote__fila" data-tono="${tonoDe(i.kind)}">
                <p class="pa-lote__tipo">
                  <span class="pa-punto"></span> ${variasMarcas ? `${tipo} · ${i.brandName}` : tipo}
                </p>
                <p class="pa-lote__titulo">${i.title}</p>
                ${(i.preview?.blocks || []).map(
                  b =>
                    html`${when(b.label, () => html`<p class="pa-lote__rotulo">${b.label}</p>`)}
                    ${texto(String(b.text ?? ''))}`,
                )}
                ${when(i.preview?.more, () => html`<p class="k-hint">Y ${i.preview.more} más: se ven completos en su tarjeta.</p>`)}
                ${when(a.confirm?.text, () => html`<p class="pa-lote__efecto">${a.confirm.text}</p>`)}
                ${when(
                  i.warnings.length,
                  () =>
                    html`<ul class="pa-lista pa-confirma__avisos">
                      ${i.warnings.map(w => html`<li>${w}</li>`)}
                    </ul>`,
                )}
              </li>`;
            })}
          </ol>
          <p class="k-hint">Si alguna cambió desde que la viste, no se aprueba y se te dice cuál.</p>`,
        actions: [
          { id: 'no', label: 'Cancelar' },
          { id: 'si', label: lista.length === 1 ? 'Sí, aprobar' : `Sí, aprobar las ${lista.length}`, primary: true },
        ],
      });
      if (eleccion !== 'si' || !montado) return;
      ocupado = true;
      resultado = null;
      const fallos = [];
      let bien = 0;
      for (const [n, item] of lista.entries()) {
        avance = `Aprobando ${n + 1} de ${lista.length}…`;
        if (montado) pintar();
        const a = deLote(item);
        try {
          // Con lo mismo que la tarjeta: la revisión y los avisos que la persona vio.
          await api(a.call.path, { method: a.call.method || 'POST', body: a.call.body ?? {} });
          bien += 1;
        } catch (error) {
          if (isAbort(error)) break;
          fallos.push({ title: item.title, motivo: error?.message || 'No se pudo aprobar.' });
        }
      }
      ocupado = false;
      avance = '';
      marcadas = new Set();
      varias = false;
      notaAbierta = false;
      if (!montado) return;
      if (fallos.length) resultado = { bien, total: lista.length, fallos };
      ctx.toast(
        fallos.length
          ? `${bien} de ${lista.length} aprobadas; ${fallos.length === 1 ? 'una no se pudo' : `${fallos.length} no se pudieron`}.`
          : bien === 1
            ? 'Aprobada.'
            : `Listo: ${bien} aprobadas.`,
      );
      await cargar();
    }

    async function guardarNota(form) {
      const item = actual();
      if (!item || ocupado) return;
      const texto = String(new FormData(form).get('nota') || '').trim();
      if (!texto) return ctx.toast('Escribe primero qué quieres cambiar.');
      ocupado = true;
      borradores.set(item.key, texto);
      pintar();
      try {
        await api.post('/api/por-aprobar/notes', { kind: item.kind, id: item.id, note: texto, clientRef: refNota });
        borradores.delete(item.key);
        notaAbierta = false;
        refNota = null;
        ctx.toast('Nota guardada. Claude la verá cuando le pidas seguir con esta marca.');
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    async function probar(form) {
      const item = actual();
      if (!item?.tryable || probando) return;
      const texto = String(new FormData(form).get('pregunta') || '').trim();
      if (!texto) return ctx.toast('Escribe la pregunta que haría un cliente.');
      preguntas.set(item.key, texto);
      probando = item.key;
      pintar();
      try {
        const hecho = await api.post(`/api/por-aprobar/knowledge/${item.id}/try`, { text: texto });
        pruebas.set(item.key, { ...hecho, stamp: item.stamp });
      } finally {
        probando = null;
        if (montado && datos) pintar();
      }
    }

    // Pide a la IA del CRM una versión nueva con lo que la persona escribió (o con el pedido de la propuesta que ya
    // hay, para «Otra versión»). No guarda nada: la propuesta se enseña y la persona decide.
    async function corregirConIA(pedido, otraDe = null) {
      const item = actual();
      if (!item?.fixable || corrigiendo || ocupado) return;
      const texto = String(pedido || '').trim();
      if (!texto) return ctx.toast('Escribe primero qué quieres cambiar.');
      borradores.set(item.key, texto);
      corrigiendo = item.key;
      pintar();
      try {
        const r = await api.post(`/api/por-aprobar/knowledge/${item.id}/fix`, {
          note: texto,
          expectedRevision: Number(item.stamp),
          again: otraDe,
        });
        if (!r.suggestion) return ctx.toast(r.detail || 'La IA no dejó una propuesta.');
        propuestas.set(item.key, { ...r.suggestion, stamp: item.stamp });
        if (elegida === item.key) notaAbierta = false;
      } finally {
        corrigiendo = null;
        if (montado && datos) {
          pintar();
          root.querySelector('.pa-propuesta')?.scrollIntoView({ block: 'nearest' });
          root.querySelector('[data-do="usar-propuesta"]')?.focus({ preventScroll: true });
        }
      }
    }

    async function usarPropuesta() {
      const item = actual();
      const p = item && propuestas.get(item.key);
      if (!p || ocupado) return;
      ocupado = true;
      pintar();
      try {
        await api.post(`/api/por-aprobar/knowledge/${item.id}/fix/apply`, { token: p.token });
        borradores.delete(item.key);
        ctx.toast('Listo: el borrador quedó con la versión nueva. Léelo y aprueba si te gusta.');
      } finally {
        // Se usó o ya no vale (cambió, caducó): en los dos casos la propuesta se quita.
        propuestas.delete(item.key);
        ocupado = false;
        if (montado) await cargar();
      }
    }

    async function quitarNota(id) {
      if (ocupado) return;
      ocupado = true;
      pintar();
      try {
        await api.post(`/api/por-aprobar/notes/${id}/close`, {});
        ctx.toast('Nota quitada.');
      } finally {
        ocupado = false;
        if (montado) await cargar();
      }
    }

    ctx.onUnmount(
      listen(
        root,
        {
          click: {
            reintentar: cargar,
            filtrar: (_evento, boton) => {
              filtro = boton.dataset.id;
              notaAbierta = false;
              abierta = false;
              pintar();
            },
            elegir: (_evento, boton) => {
              elegida = boton.dataset.id;
              notaAbierta = false;
              abierta = true;
              pintar();
              // En celular la tarjeta sustituye a la lista: que empiece arriba.
              root.querySelector('.pa-detalle')?.scrollIntoView({ block: 'nearest' });
            },
            volver: () => {
              abierta = false;
              pintar();
            },
            estado: (_evento, boton) => {
              estado = boton.dataset.id;
              notaAbierta = false;
              abierta = false;
              pintar();
            },
            anterior: () => {
              mover(-1);
            },
            siguiente: () => {
              mover(1);
            },
            accion: (_evento, boton) => ejecutar(boton.dataset.id),
            varias: () => {
              varias = true;
              resultado = null;
              pintar();
            },
            'salir-varias': () => {
              varias = false;
              marcadas = new Set();
              pintar();
            },
            todas: () => {
              for (const i of visibles()) if (enLote(i) && deLote(i).batch.selectAll !== false) marcadas.add(i.key);
              pintar();
            },
            ninguna: () => {
              marcadas = new Set();
              pintar();
            },
            'aprobar-varias': () => aprobarVarias(),
            'cerrar-resultado': () => {
              resultado = null;
              pintar();
            },
            'abrir-nota': () => {
              notaAbierta = true;
              refNota = newClientRef();
              pintar();
              root.querySelector('.pa-form__texto')?.focus();
              // Con los cambios frecuentes el formulario es más alto: que «Guardar la nota» quede a la vista.
              root.querySelector('.pa-form')?.scrollIntoView({ block: 'nearest' });
            },
            // Un cambio frecuente: se añade a lo escrito o, si ya estaba, se quita. No guarda nada.
            cambio: (_evento, boton) => {
              const cuadro = root.querySelector('.pa-form__texto');
              if (!cuadro || !elegida) return;
              const frase = boton.dataset.id;
              const escrito = cuadro.value;
              let texto;
              if (escrito.includes(frase)) texto = escrito.replace(frase, '').replace(/ {2,}/g, ' ').trim();
              else {
                texto = (escrito.trim() ? escrito.trim() + ' ' : '') + frase;
                if (texto.length > NOTE_MAX) return ctx.toast('La nota ya no admite más texto.');
              }
              cuadro.value = texto;
              borradores.set(elegida, texto);
              marcarCambios(texto);
            },
            'cerrar-nota': () => {
              notaAbierta = false;
              pintar();
            },
            'quitar-nota': (_evento, boton) => quitarNota(boton.dataset.id),
            'corregir-ia': () => corregirConIA(root.querySelector('.pa-form__texto')?.value),
            'otra-propuesta': () => {
              const p = propuestas.get(elegida);
              return p ? corregirConIA(p.note, p.token) : null;
            },
            'usar-propuesta': () => usarPropuesta(),
            'descartar-propuesta': () => {
              propuestas.delete(elegida);
              pintar();
            },
            // «Antes / Ahora» en una ventana ancha, lado a lado. Sólo enseña: su único botón cierra.
            'ver-cambio': () => {
              const item = actual();
              if (!item?.note?.before) return;
              dialog({
                title: 'Antes y ahora',
                content: html`<p class="pa-confirma__que">${item.title}</p>
                  ${queCambio(item, true)}`,
                actions: [{ id: 'cerrar', label: 'Cerrar', primary: true, autofocus: true }],
                wide: true,
              });
            },
            ir: (_evento, boton) => ctx.go(boton.dataset.target),
          },
          change: {
            marcar: (_evento, caja) => {
              if (caja.checked) marcadas.add(caja.dataset.id);
              else marcadas.delete(caja.dataset.id);
              pintar();
              // El repintado cambia la casilla por otra igual: el foco se queda en ella (teclado).
              root.querySelector(`[data-do="marcar"][data-id="${caja.dataset.id}"]`)?.focus();
            },
          },
        },
        { onError: error => ctx.toast(error.message) },
      ),
    );
    // El formulario de la nota: se envía con su botón o con Enter desde un control; el borrador sobrevive a un repintado.
    const alEnviar = evento => {
      const form = evento.target.closest?.('[data-form="nota"], [data-form="prueba"]');
      if (!form) return;
      evento.preventDefault();
      const hacer = form.dataset.form === 'prueba' ? probar : guardarNota;
      hacer(form).catch(error => isAbort(error) || ctx.toast(error.message));
    };
    // Cada botón de cambio frecuente queda marcado mientras su frase siga en la nota.
    const marcarCambios = texto => {
      for (const boton of root.querySelectorAll('.pa-cambio'))
        boton.setAttribute('aria-pressed', texto.includes(boton.dataset.id) ? 'true' : 'false');
    };
    const alEscribir = evento => {
      if (evento.target.matches?.('.pa-prueba__campo') && elegida) preguntas.set(elegida, evento.target.value);
      if (!evento.target.matches?.('.pa-form__texto') || !elegida) return;
      borradores.set(elegida, evento.target.value);
      marcarCambios(evento.target.value);
    };
    // Con el foco dentro de la bandeja (no al escribir), ← y → pasan a la anterior y a la siguiente.
    const alTeclear = evento => {
      if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
      if (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight') return;
      if (evento.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (mover(evento.key === 'ArrowRight' ? 1 : -1)) evento.preventDefault();
    };
    root.addEventListener('submit', alEnviar);
    root.addEventListener('input', alEscribir);
    root.addEventListener('keydown', alTeclear);
    ctx.onUnmount(() => {
      root.removeEventListener('submit', alEnviar);
      root.removeEventListener('input', alEscribir);
      root.removeEventListener('keydown', alTeclear);
    });

    // Otro enlace directo con la pantalla ya abierta (la persona tocó un segundo enlace de Claude): se elige esa tarjeta.
    const limpiarEnlace = () => {
      if ((globalThis.location?.hash || '').startsWith('#por-aprobar'))
        globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
    };
    const alCambiarEnlace = () => {
      const pedida = pedidaPorEnlace();
      limpiarEnlace();
      if (!pedida || !datos) return;
      filtro = 'all';
      estado = 'all';
      elegida = pedida;
      abierta = true;
      notaAbierta = false;
      pintar();
    };

    let espera = null;
    enVivo = {
      enlace: alCambiarEnlace,
      recargar() {
        // Varios avisos seguidos (un lote de Claude) piden la lista una sola vez; y nunca mientras se decide algo.
        clearTimeout(espera);
        espera = setTimeout(() => {
          if (montado && !ocupado && !notaAbierta) cargar({ soloSiCambio: true });
        }, 400);
      },
    };
    ctx.onUnmount(() => {
      montado = false;
      clearTimeout(espera);
      enVivo = null;
    });
    cargar();
  },
  /** Algo se propuso, se decidió o cambió en otra pestaña: se vuelve a pedir la lista. */
  onEvent(evento) {
    // El kit avisa cuando la dirección cambia a otro enlace de esta pantalla (public/kit/nav-extras.js).
    if (evento?.type === 'kit.link' && evento.data?.screen === 'por-aprobar') return enVivo?.enlace();
    if (EVENTOS.has(evento?.type) && enVivo) enVivo.recargar();
  },
};

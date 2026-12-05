/**
 * «Antes / Ahora» de «Por aprobar»: qué palabras se quitaron y cuáles son nuevas entre dos textos.
 *
 * Sin dependencias y sin tocar la página: funciones puras que la pantalla pinta (y que se prueban con node:test).
 * Compara por palabras (la secuencia común más larga); los espacios y saltos de línea se conservan tal cual. Con
 * textos muy largos no marca nada (sería lento y poco legible): los devuelve enteros, sin diferencias.
 */

/** Más palabras que esto por lado: no se comparan. */
export const MAX_WORDS = 900;

/** Una isla es, como mucho, este número de palabras cortas seguidas. */
const ISLAND = 2;
const SMALL = /^\p{L}{1,3},?$/u;

const split = text => String(text ?? '').match(/\s+|\S+/g) || [];
const isSpace = token => /^\s+$/.test(token);

/**
 * @param {string} before
 * @param {string} after
 * @returns {{before: Array<{text: string, changed: boolean}>, after: Array<{text: string, changed: boolean}>, compared: boolean}}
 *   Los trozos de cada lado, en orden; `changed` marca lo que sólo está en ese lado. `compared` es false cuando los
 *   textos eran demasiado largos y no se marcó nada.
 */
export function wordDiff(before, after) {
  const a = split(before);
  const b = split(after);
  const wa = a.filter(t => !isSpace(t));
  const wb = b.filter(t => !isSpace(t));
  const plain = tokens => (tokens.length ? [{ text: tokens.join(''), changed: false }] : []);
  if (wa.length > MAX_WORDS || wb.length > MAX_WORDS) return { before: plain(a), after: plain(b), compared: false };

  // Secuencia común más larga sobre las palabras: lens[i][j] = largo común de wa[i..] y wb[j..].
  const lens = Array.from({ length: wa.length + 1 }, () => new Uint16Array(wb.length + 1));
  for (let i = wa.length - 1; i >= 0; i -= 1)
    for (let j = wb.length - 1; j >= 0; j -= 1)
      lens[i][j] = wa[i] === wb[j] ? lens[i + 1][j + 1] + 1 : Math.max(lens[i + 1][j], lens[i][j + 1]);
  const keptA = new Set();
  const keptB = new Set();
  for (let i = 0, j = 0; i < wa.length && j < wb.length;) {
    if (wa[i] === wb[j]) {
      keptA.add(i);
      keptB.add(j);
      i += 1;
      j += 1;
    } else if (lens[i + 1][j] >= lens[i][j + 1]) i += 1;
    else j += 1;
  }

  // Islas: una o dos palabras cortas iguales («y», «de la») entre dos cambios se leen mejor como parte del cambio que
  // como retazos sueltos. Se marcan en los dos lados; lo que abre o cierra el texto nunca es isla.
  const pairs = [];
  for (let i = 0, j = 0; i < wa.length && j < wb.length;) {
    if (keptA.has(i) && keptB.has(j)) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (!keptA.has(i)) i += 1;
    else j += 1;
  }
  const small = word => SMALL.test(word);
  for (let start = 0; start < pairs.length;) {
    let end = start;
    while (end + 1 < pairs.length && pairs[end + 1][0] === pairs[end][0] + 1 && pairs[end + 1][1] === pairs[end][1] + 1)
      end += 1;
    const [i0, j0] = pairs[start];
    const [i1, j1] = pairs[end];
    const opens = i0 === 0 && j0 === 0;
    const closes = i1 === wa.length - 1 && j1 === wb.length - 1;
    if (!opens && !closes && end - start < ISLAND && pairs.slice(start, end + 1).every(([i]) => small(wa[i])))
      for (const [i, j] of pairs.slice(start, end + 1)) {
        keptA.delete(i);
        keptB.delete(j);
      }
    start = end + 1;
  }

  // De vuelta a trozos con sus espacios: un espacio se une al trozo que lleva delante.
  const chunks = (tokens, kept) => {
    const out = [];
    let word = 0;
    for (const token of tokens) {
      const space = isSpace(token);
      const changed = space ? (out.at(-1)?.changed ?? false) : !kept.has(word);
      if (!space) word += 1;
      if (out.length && out.at(-1).changed === changed) out.at(-1).text += token;
      else out.push({ text: token, changed });
    }
    return out;
  };
  return { before: chunks(a, keptA), after: chunks(b, keptB), compared: true };
}

/**
 * Cuánto cambió de largo, dicho para una persona.
 * @param {number} before Caracteres de antes.
 * @param {number} after Caracteres de ahora.
 */
export function lengthChange(before, after) {
  const detalle = `de ${before} a ${after} caracteres`;
  if (!before || !after) return `Pasó ${detalle}.`;
  const pct = Math.round((Math.abs(after - before) / before) * 100);
  if (pct < 5) return `Quedó casi del mismo largo (${detalle}).`;
  return after < before ? `Quedó ${pct} % más corta (${detalle}).` : `Quedó ${pct} % más larga (${detalle}).`;
}

/**
 * Empareja las partes de antes y de ahora por su rótulo (el cuerpo no lleva rótulo; «Encabezado», «Pie»…), en el orden
 * de ahora y con las que ya no están al final.
 * @param {Array<{label: string, text: string}>} before
 * @param {Array<{label: string, text: string}>} after
 * @returns {Array<{label: string, before: string|null, after: string|null}>}
 */
export function pairBlocks(before, after) {
  const pending = [...(before || [])];
  const pairs = (after || []).map(now => {
    const at = pending.findIndex(old => old.label === now.label);
    const old = at >= 0 ? pending.splice(at, 1)[0] : null;
    return { label: now.label, before: old ? old.text : null, after: now.text };
  });
  for (const old of pending) pairs.push({ label: old.label, before: old.text, after: null });
  return pairs;
}

const EMOJI = /\p{Extended_Pictographic}/gu;

/** Cuántos emojis trae un texto. */
export const countEmojis = text => (String(text ?? '').match(EMOJI) || []).length;

const plain = text =>
  String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * «¿Hizo lo que pediste?»: de la nota, sólo lo que se puede contar sin interpretar (largo, emojis, pie, botones).
 * Lo demás («más cálida», «menos vendedora»…) no se juzga: lo lee la persona.
 *
 * @param {string} note La nota del equipo.
 * @param {{blocks: Array<{label: string, text: string}>, buttons: string[]}} before
 * @param {{blocks: Array<{label: string, text: string}>, buttons: string[]}} after
 * @returns {Array<{ok: boolean, text: string}>}
 */
export function checkRequests(note, before, after) {
  const asked = plain(note);
  const text = side => (side?.blocks || []).map(b => b.text).join('\n');
  const buttons = side => side?.buttons || [];
  const was = text(before);
  const now = text(after);
  const out = [];
  if (/\bmas (corta|corto|breve)\b|\bacorta/.test(asked)) {
    const pct = was.length ? Math.round(((was.length - now.length) / was.length) * 100) : 0;
    if (pct >= 5) out.push({ ok: true, text: `Más corta: sí, ${pct} % menos texto.` });
    else if (now.length > was.length) out.push({ ok: false, text: 'Más corta: no, quedó más larga.' });
    else out.push({ ok: false, text: 'Más corta: casi no cambió de largo.' });
  }
  if (/\bsin emojis?\b|\bquita(r|le)? (los )?emojis?\b/.test(asked)) {
    const left = countEmojis(now) + countEmojis(buttons(after).join(' '));
    out.push(
      left
        ? { ok: false, text: `Sin emojis: todavía tiene ${left}.` }
        : { ok: true, text: 'Sin emojis: sí, ya no tiene.' },
    );
  }
  if (/\bquita(r|le)? el pie\b|\bsin (el )?pie\b/.test(asked)) {
    const has = (after?.blocks || []).some(b => b.label === 'Pie');
    out.push(
      has ? { ok: false, text: 'Sin pie: todavía lo trae.' } : { ok: true, text: 'Sin pie: sí, ya no lo trae.' },
    );
  }
  if (/\bagrega(r|le)? (un |otro )?boton\b/.test(asked)) {
    const [a, b] = [buttons(before).length, buttons(after).length];
    out.push(
      b > a
        ? { ok: true, text: `Un botón más: sí (de ${a} a ${b}).` }
        : { ok: false, text: `Un botón más: no, sigue con ${b}.` },
    );
  }
  return out;
}

import { normalizeText } from '../../lib/conditions.mjs';

// Only the options already offered by THIS flow/brand. No catalogue search, model or side effects.
const generic = new Set(
  'curso cursos taller diplomado de del la las el los un una al en por para con y o enlace otro otra quiero necesito favor porfa informacion'.split(
    ' ',
  ),
);
const words = text => [
  ...new Set(
    normalizeText(text)
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 4 && !generic.has(w)),
  ),
];
const negated = text => /\b(?:no quiero|no necesito|no me interesa|sin|excepto)\b/.test(normalizeText(text));

function oneEdit(a, b) {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + Number(i < a.length || j < b.length) <= 1;
}

export function matchOfferedText(options, text, label = item => item.label) {
  if (negated(text)) return null;
  const said = words(text);
  const bags = options.map(item => words(label(item)));
  const frequency = new Map();
  for (const bag of bags) for (const word of bag) frequency.set(word, (frequency.get(word) || 0) + 1);
  const matches = options.filter((_, i) =>
    bags[i].some(word => frequency.get(word) === 1 && said.some(token => token === word || oneEdit(token, word))),
  );
  // Two possible destinations (including two close spellings) always need clarification.
  return matches.length === 1 ? matches[0] : null;
}

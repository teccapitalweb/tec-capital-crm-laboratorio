// Tipo real de un archivo por su firma (los primeros bytes), no por su nombre ni por lo que dice el navegador.
//
// Por qué existe: una sola tabla de huellas de formato para toda subida y descarga (conciliación técnica, fila 44):
// la subida única (server/lib/upload.mjs) y, después, el adjunto del chat y la descarga de entrantes. Un archivo cuya
// extensión o tipo declarado no coincide con su contenido se rechaza.
//
//   sniff(buffer) → { mime: 'image/png', ext: 'png', kind: 'image' } o null si no es un formato conocido.

const ascii = (buffer, start, text) =>
  buffer.length >= start + text.length && buffer.toString('latin1', start, start + text.length) === text;
const bytes = (buffer, list) => buffer.length >= list.length && list.every((value, i) => buffer[i] === value);

// De la firma más específica a la más general. Cada formato dice su tipo, su extensión y su clase de medio (la clase
// decide el límite de tamaño en server/lib/media-limits.mjs).
export const FORMATS = Object.freeze([
  {
    mime: 'image/png',
    ext: 'png',
    kind: 'image',
    test: b => bytes(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  { mime: 'image/jpeg', ext: 'jpg', kind: 'image', test: b => bytes(b, [0xff, 0xd8, 0xff]) },
  { mime: 'image/webp', ext: 'webp', kind: 'image', test: b => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  { mime: 'image/gif', ext: 'gif', kind: 'image', test: b => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') },
  { mime: 'application/pdf', ext: 'pdf', kind: 'document', test: b => ascii(b, 0, '%PDF-') },
  // Notas de voz (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md): lo que manda WhatsApp (ogg/opus, y aac o mp4 desde iPhone)
  // y lo que graba un navegador (webm/opus, mp3, wav). «RIFF» va antes de webp: ya lo distingue la segunda firma.
  { mime: 'audio/ogg', ext: 'ogg', kind: 'audio', test: b => ascii(b, 0, 'OggS') },
  { mime: 'audio/wav', ext: 'wav', kind: 'audio', test: b => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE') },
  { mime: 'audio/amr', ext: 'amr', kind: 'audio', test: b => ascii(b, 0, '#!AMR') },
  { mime: 'audio/mpeg', ext: 'mp3', kind: 'audio', test: b => ascii(b, 0, 'ID3') || mpegFrame(b) },
  { mime: 'audio/mp4', ext: 'm4a', kind: 'audio', test: b => ascii(b, 4, 'ftyp') && m4a(b) },
  { mime: 'audio/aac', ext: 'aac', kind: 'audio', test: b => b.length > 1 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0 },
  { mime: 'audio/webm', ext: 'weba', kind: 'audio', test: b => bytes(b, [0x1a, 0x45, 0xdf, 0xa3]) },
]);
// Cabecera de cuadro MPEG-1/2 capa III (un mp3 sin etiqueta ID3): sincronía de 11 bits y versión/capa válidas.
const mpegFrame = b => b.length > 1 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) === 0x02;
// Un contenedor MP4 cuya marca es de audio («M4A », «M4B ») o la genérica de iPhone/WhatsApp («isom», «mp42») con
// pista de sonido: no se puede saber sin leer las cajas, así que se admite y queda como audio/mp4.
const m4a = b => ['M4A ', 'M4B ', 'isom', 'mp42', 'iso2', '3gp4', '3gp5'].some(brand => ascii(b, 8, brand));

export function sniff(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
  const found = FORMATS.find(format => format.test(buffer));
  return found ? { mime: found.mime, ext: found.ext, kind: found.kind } : null;
}

// Extensión que corresponde a un tipo conocido («image/jpeg» → «jpg»), o null.
export const extensionOf = mime => FORMATS.find(format => format.mime === mime)?.ext ?? null;

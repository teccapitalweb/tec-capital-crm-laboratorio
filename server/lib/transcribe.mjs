// Voz a texto para las notas de voz que llegan por WhatsApp (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md).
//
// La API de Claude no acepta audio (sólo imágenes y PDF), así que la transcripción usa un servicio de voz a texto aparte,
// elegido por AUDIO_PROVIDER. Apagado por omisión: sin proveedor, el audio se guarda para que el equipo lo oiga y el
// asistente pide el mensaje por escrito, como hasta ahora.
//
//   const t = createTranscriber({ env });
//   t.enabled                                  → true si hay proveedor y clave
//   await t.transcribe({ buffer, mime, filename }) → { text, model, seconds } · lanza con un motivo legible si falla
//
// Proveedores: «openai» (POST /v1/audio/transcriptions, multipart; modelo AUDIO_MODEL, gpt-4o-mini-transcribe por
// omisión, idioma español). En producción sólo se llama a su dirección oficial; AUDIO_API_URL sirve para probar sin red.
// Lo que se manda es el audio tal cual (no hay forma de quitarle datos de contacto antes de oírlo): el aviso de
// privacidad lo dice. Ninguna clave sale de aquí ni va a un mensaje de error.
const OFFICIAL = { openai: 'https://api.openai.com/v1/audio/transcriptions' };
const MAX_BYTES = 8 * 1024 * 1024; // lo que WhatsApp admite al recibir (server/lib/media-limits.mjs, audioInbound)
const EXT = {
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
};
// Frases que los modelos de voz «alucinan» con silencio o ruido: se tratan como «no se entendió».
const HALLUCINATED =
  /subt[ií]tulos (realizados|por)|amara\.org|gracias por ver|^\s*[.…\s-]*$|\[(m[uú]sica|inaudible|silencio|ruido)\]/i;

export const transcriptionEnabled = (env = process.env) =>
  env.AUDIO_PROVIDER === 'openai' && Boolean(env.OPENAI_API_KEY);

// «No se entendió»: vacío, una o dos palabras sueltas, o una frase alucinada por el silencio.
export function unclear(text) {
  const t = String(text || '').trim();
  if (!t || HALLUCINATED.test(t)) return true;
  const words = t.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w));
  return words.length < 2;
}

export function createTranscriber({ env = process.env, fetchImpl = globalThis.fetch, log = console } = {}) {
  const provider = env.AUDIO_PROVIDER === 'openai' ? 'openai' : 'none';
  const key = env.OPENAI_API_KEY || '';
  const model = env.AUDIO_MODEL || 'gpt-4o-mini-transcribe';
  const production = env.NODE_ENV === 'production';
  const enabled = provider !== 'none' && Boolean(key);
  const url = production || !env.AUDIO_API_URL ? OFFICIAL[provider] : env.AUDIO_API_URL;
  const clean = s => String(s || '').replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '[clave]');

  async function transcribe({ buffer, mime, filename }) {
    if (!enabled) throw new Error('Sin proveedor de voz a texto configurado (AUDIO_PROVIDER y su clave).');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('El audio está vacío.');
    if (buffer.length > MAX_BYTES) throw new Error('El audio supera el tamaño admitido (8 MB).');
    const type =
      String(mime || '')
        .split(';')[0]
        .trim() || 'audio/ogg';
    const form = new FormData();
    form.append('model', model);
    form.append('language', 'es');
    form.append('response_format', 'json');
    form.append('file', new Blob([buffer], { type }), String(filename || 'nota-de-voz.' + (EXT[type] || 'ogg')));
    let r;
    try {
      r = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key },
        body: form,
        signal: AbortSignal.timeout(45_000),
      });
    } catch (e) {
      throw new Error('No se pudo conectar con el servicio de voz a texto (' + clean(e?.name || 'red') + ').', {
        cause: e,
      });
    }
    let data = null;
    try {
      data = await r.json();
    } catch {
      data = null;
    }
    if (!r.ok) {
      const why = clean(data?.error?.message || '').slice(0, 160);
      if (r.status === 401) throw new Error('La clave del servicio de voz a texto no es válida (401).');
      if (r.status === 429) throw new Error('El servicio de voz a texto limitó las peticiones (429).');
      throw new Error('El servicio de voz a texto respondió ' + r.status + (why ? ': ' + why : '') + '.');
    }
    const text = String(data?.text || '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .trim()
      .slice(0, 4000);
    const seconds = Number.isFinite(Number(data?.duration)) ? Math.round(Number(data.duration)) : null;
    return { text, model, seconds };
  }
  return {
    provider,
    model: enabled ? model : null,
    enabled,
    transcribe,
    explain: e => clean(String(e?.message || e)).slice(0, 200),
    log,
  };
}

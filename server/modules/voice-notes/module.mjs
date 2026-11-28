// Notas de voz transcritas (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md). Cuando llega un audio de un cliente (WhatsApp real
// o el chat de prueba) y hay un proveedor de voz a texto (AUDIO_PROVIDER), el mensaje queda en «pending»; este módulo
// lo transcribe FUERA de cualquier transacción, deja el texto como lo que dijo la persona y, si el asistente atiende la
// conversación, le deja el trabajo para que responda igual que a un mensaje escrito. Si no se entendió, pide repetir;
// si el servicio falla, pide el mensaje por escrito, como cuando no hay proveedor. El equipo puede corregir el texto.
//
// Rutas (con sesión del equipo):
//   GET   /api/voice-notes/status                  si hay proveedor, cuál y con qué modelo (sin secretos)
//   PATCH /api/voice-notes/messages/:id {text}     corrige la transcripción de una nota de voz de una marca propia
// Reloj: cada 2 s toma hasta 2 notas pendientes (o atascadas en «working» más de 3 min) y las transcribe.
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { transaction } from '../../database.mjs';
import { createTranscriber, unclear } from '../../lib/transcribe.mjs';
import * as copy from '../../reply-copy.mjs';

const LIMIT = 2;
const STALE_MS = 3 * 60_000;
const UUID = /^\/api\/voice-notes\/messages\/([a-f0-9-]{36})$/;
export const UNCLEAR_TEXT = '[Nota de voz que no se entendió · óyela aquí]';
export const FAILED_TEXT = '[Nota de voz · no se pudo transcribir: óyela aquí]';

export default {
  name: 'voice-notes',
  create(host) {
    const { db, fail, json, clean, audit, broadcast, dataDir } = host;
    const transcriber = createTranscriber({ env: process.env });
    const ai = () => host.services.aiProvider;
    const crm = () => host.services.crm;
    let busy = false;
    const metaOf = m => {
      try {
        return JSON.parse(m.transcript_meta || '{}') || {};
      } catch {
        return {};
      }
    };
    const botOn = c => Boolean(c && c.bot_enabled && !c.assigned_to && c.status === 'open');

    // Lo que hay que transcribir: pendientes, y lo que otro proceso dejó «working» y nunca terminó.
    function pick() {
      return db
        .prepare(
          `SELECT m.id,m.conversation_id,m.text,m.transcript_meta,m.transcript_status,a.storage_name,a.mime,a.filename,a.size
           FROM messages m JOIN attachments a ON a.id=m.attachment_id
           WHERE m.transcript_status='pending' OR (m.transcript_status='working' AND COALESCE(json_extract(m.transcript_meta,'$.startedAt'),0)<?)
           ORDER BY m.seq LIMIT ?`,
        )
        .all(Date.now() - STALE_MS, LIMIT);
    }
    function claim(m) {
      const meta = { ...metaOf(m), startedAt: Date.now() };
      return (
        db
          .prepare(
            "UPDATE messages SET transcript_status='working',transcript_meta=? WHERE id=? AND transcript_status IN ('pending','working')",
          )
          .run(JSON.stringify(meta), m.id).changes > 0
      );
    }
    // Cierra una nota: texto, estado y lo que sigue (el trabajo del asistente o su aviso). Una sola transacción.
    function finish(m, outcome) {
      let conversationId = null;
      transaction(db, () => {
        const fresh = db.prepare('SELECT * FROM messages WHERE id=?').get(m.id);
        if (!fresh || fresh.transcript_status !== 'working') return;
        const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(fresh.conversation_id);
        const meta = { ...metaOf(fresh), startedAt: undefined, at: Date.now(), model: outcome.model || null };
        conversationId = c.id;
        if (outcome.status === 'done') {
          meta.seconds = outcome.seconds ?? null;
          const said = metaOf(fresh).said;
          const text = said ? said + '\n' + outcome.text : outcome.text;
          db.prepare("UPDATE messages SET text=?,transcript_status='done',transcript_meta=? WHERE id=?").run(
            text.slice(0, 4000),
            JSON.stringify(meta),
            m.id,
          );
          if (botOn(c))
            db.prepare('INSERT INTO jobs(id,conversation_id,message_id,due_at) VALUES(?,?,?,?)').run(
              randomUUID(),
              c.id,
              m.id,
              Date.now() + 200,
            );
          return;
        }
        if (outcome.status === 'unclear') {
          meta.heard = outcome.text || '';
          db.prepare("UPDATE messages SET text=?,transcript_status='unclear',transcript_meta=? WHERE id=?").run(
            UNCLEAR_TEXT,
            JSON.stringify(meta),
            m.id,
          );
          if (botOn(c)) host.insertMessage(c, null, copy.audioUnclear(null), 'automation', 'wa-unclear:' + m.id);
          return;
        }
        meta.error = String(outcome.error || 'sin motivo').slice(0, 200);
        db.prepare("UPDATE messages SET text=?,transcript_status='failed',transcript_meta=? WHERE id=?").run(
          FAILED_TEXT,
          JSON.stringify(meta),
          m.id,
        );
        if (botOn(c))
          host.insertMessage(c, null, copy.unsupportedMedia('ese audio'), 'automation', 'wa-unsupported:' + m.id);
      });
      if (conversationId) broadcast('conversation', conversationId);
    }
    async function one(m) {
      if (!claim(m)) return;
      const blocked = ai()?.budgetCheck?.();
      if (blocked) return finish(m, { status: 'failed', error: blocked });
      let outcome;
      try {
        const buffer = await readFile(resolve(dataDir, 'uploads', m.storage_name));
        const r = await transcriber.transcribe({ buffer, mime: m.mime, filename: m.filename });
        ai()?.budgetRecord?.({ kind: 'transcribe', model: r.model, input: 0, output: 0 });
        outcome = unclear(r.text)
          ? { status: 'unclear', text: r.text, model: r.model, seconds: r.seconds }
          : { status: 'done', text: r.text, model: r.model, seconds: r.seconds };
      } catch (e) {
        console.error('Voice note failed', transcriber.explain(e));
        outcome = { status: 'failed', error: transcriber.explain(e) };
      }
      finish(m, outcome);
    }
    async function tick() {
      if (busy || !transcriber.enabled) return;
      busy = true;
      try {
        for (const m of pick()) await one(m);
      } finally {
        busy = false;
      }
    }

    function edit(user, id, input) {
      host.requireStaff(user);
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(id);
      if (!m || !m.transcript_status) throw fail(404, 'Esa nota de voz no existe.');
      const c = host.accessConversation(m.conversation_id, user);
      crm().requireBrand(user, c.brand_id);
      if (!['done', 'unclear', 'failed', 'none'].includes(m.transcript_status))
        throw fail(409, 'La nota todavía se está transcribiendo. Espera un momento.');
      const text = clean(input.text, 4000);
      if (text.length < 2) throw fail(400, 'Escribe lo que dice la nota de voz.', { field: 'text' });
      const meta = metaOf(m);
      const next = {
        ...meta,
        editedBy: user.id,
        editedAt: Date.now(),
        original: meta.original ?? (m.transcript_status === 'done' ? m.text : meta.heard || null),
      };
      db.prepare("UPDATE messages SET text=?,transcript_status='done',transcript_meta=? WHERE id=?").run(
        text,
        JSON.stringify(next),
        m.id,
      );
      audit(user, 'voice_note.edit', m.id);
      broadcast('conversation', c.id);
      return { id: m.id, text, transcript_status: 'done', transcript_meta: next };
    }
    const status = () => ({
      enabled: transcriber.enabled,
      provider: transcriber.enabled ? transcriber.provider : null,
      model: transcriber.model,
      note: transcriber.enabled
        ? 'Las notas de voz se transcriben al llegar y el asistente las responde como texto.'
        : 'Sin proveedor de voz a texto: los audios se guardan para oírlos y el asistente pide el mensaje por escrito (AUDIO_PROVIDER y OPENAI_API_KEY en el entorno).',
    });
    return {
      tick,
      status,
      edit,
      transcriber,
      async handle(req, res, path, user) {
        if (path === '/api/voice-notes/status' && req.method === 'GET') {
          host.requireStaff(user);
          json(res, 200, status());
          return true;
        }
        const x = path.match(UUID);
        if (x && req.method === 'PATCH') {
          json(res, 200, { message: edit(user, x[1], await host.body(req)) });
          return true;
        }
        if (path.startsWith('/api/voice-notes')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
  timers: [{ name: 'transcripcion', everyMs: 2000, testEveryMs: 100, run: api => api.tick() }],
};

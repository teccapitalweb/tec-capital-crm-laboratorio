// Instagram y Facebook (Messenger) reales (docs/PLAN_INSTAGRAM_MESSENGER.md). Una página de Facebook o una cuenta
// profesional de Instagram se asigna a una marca; un mensaje directo que llega por el webhook de Meta (el mismo de
// WhatsApp: /api/webhooks/channel/meta) se vuelve cliente, conversación y mensaje, y el asistente contesta igual que en
// WhatsApp. Lo que sale va por la Send API de la página (POST /{page-id}/messages) con el token de la página.
//
// Reglas de Meta que se respetan aquí y en server/channel.mjs:
//   - Ventana de 24 horas desde el último mensaje de la persona (7 días si llegó por un anuncio).
//   - Después de las 24 horas sólo escribe una PERSONA del equipo y sólo hasta 7 días (etiqueta HUMAN_AGENT). Un mensaje
//     automático nunca sale con esa etiqueta.
//   - No hay plantillas: difusiones, secuencias con plantilla y «Enviar plantilla» no aplican.
//
// Rutas (con sesión del equipo; alcance por marca):
//   GET /api/social                        {canManage, configured, webhookPath, accounts[]}: las páginas y cuentas de
//                                          Instagram de las marcas propias (nunca el token)
//   PUT /api/social/accounts/:accountId    {channel, pageId, brandId, courseId?, multi?, label?, enabled?, metaAccount?,
//                                          expectedRevision?} → asigna o cambia una página o cuenta (sólo administración)
//
// Varias cuentas de Meta (server/lib/meta-accounts.mjs): cada página o cuenta de Instagram se da de alta con la cuenta de
// Meta del CRM a la que pertenece (`metaAccount`: 'principal' o una clave de META_ACCOUNTS, p. ej. 'bioterra'). Sus avisos
// sólo se atienden si los firmó la app de esa cuenta y lo que sale usa el token de esa cuenta, nunca el de otra.
// Ruta pública:
//   GET /social-media/<ficha>              la imagen de un mensaje que sale (flyer, «Datos de pago», archivo del chat),
//                                          para que Meta la baje: ficha al azar de un solo mensaje, 15 minutos, sólo
//                                          PNG o JPEG. Instagram y Messenger reciben las imágenes por dirección.
import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import { writeFile, unlink, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { explainMeta } from '../../connectors.mjs';
import { brandCourses } from '../../course-match.mjs';
import { artworkAsset } from '../../demo-catalog.mjs';
import { metaAccountSpecs, PRIMARY } from '../../lib/meta-accounts.mjs';

const derive = promisify(scrypt);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const MEDIA_PREFIX = '/social-media';
const MEDIA_PATH = /^\/social-media\/([A-Za-z0-9_-]{32})$/;
// Lo que Instagram y Messenger aceptan de imagen (las dos piden PNG o JPEG; Instagram, hasta 8 MB).
const MEDIA_MIME = new Set(['image/png', 'image/jpeg']);
const MEDIA_MAX = 8 * 1024 * 1024;
const MEDIA_TTL = 15 * 60_000;
// Fichas de imagen vivas: en memoria, nunca en la base. Una ficha abre un solo archivo durante 15 minutos.
const shared = new Map();
const ACCOUNT = /^\/api\/social\/accounts\/(\d{5,25})$/;
const DIGITS = /^\d{5,25}$/;
const KEY = { facebook: 'fb_psid', instagram: 'ig_igsid' };
const LABEL = { facebook: 'Messenger', instagram: 'Instagram' };
const IMAGE_MAX = 4 * 1024 * 1024;
// Las imágenes que manda la persona viven en los servidores de Meta; sólo se bajan de ahí.
const CDN = /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com|facebook\.com|instagram\.com)$/i;

export default {
  name: 'social',
  public: {
    prefixes: [MEDIA_PREFIX],
    handle: (api, req, res, path) => api.serveMedia(req, res, path),
  },
  create(host) {
    const { db, fail, json, body, audit, transaction, insertMessage, dataDir } = host;
    const svc = host.services;
    const env = process.env;
    const production = env.NODE_ENV === 'production';
    const now = () => Date.now();
    const text = (v, n) =>
      String(v ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, n);

    // ---- Graph API: en producción el token sólo viaja a graph.facebook.com; META_GRAPH_URL es para el Meta de mentira.
    const graph = () =>
      String((!production && env.META_GRAPH_URL) || 'https://graph.facebook.com').replace(/\/+$/, '') +
      '/' +
      (/^v\d{1,3}\.\d$/.test(String(env.META_GRAPH_VERSION || '')) ? env.META_GRAPH_VERSION : 'v25.0');
    // Las cuentas de Meta declaradas en el entorno: la principal y las de META_ACCOUNTS. Sólo se leen sus llaves aquí,
    // nunca se guardan ni salen en una respuesta.
    const metaAccounts = () => metaAccountSpecs(env).accounts;
    const metaAccount = key => metaAccounts().find(a => a.key === (key || PRIMARY)) || null;
    const ready = a =>
      Boolean(String(a?.env.META_ACCESS_TOKEN || '').trim() && String(a?.env.META_APP_SECRET || '').trim());
    const systemToken = key => {
      const a = metaAccount(key);
      if (!a) throw fail(503, 'La cuenta de Meta «' + key + '» ya no está declarada en META_ACCOUNTS.');
      const t = String(a.env.META_ACCESS_TOKEN || '').trim();
      if (!/^[A-Za-z0-9_|.\-]{20,}$/.test(t))
        throw fail(
          503,
          'Falta el token de Meta (' + (a.primary ? 'META_' : a.prefix) + 'ACCESS_TOKEN) para Instagram y Messenger.',
        );
      return t;
    };
    const configured = () => metaAccounts().some(ready);
    // El token de la página se pide una vez con el token del usuario del sistema de SU cuenta y se guarda en memoria
    // (nunca en la base).
    const pageTokens = new Map();
    async function pageToken(pageId, key = PRIMARY) {
      const slot = key + ':' + pageId;
      const hit = pageTokens.get(slot);
      if (hit && hit.until > now()) return hit.token;
      const res = await fetch(graph() + '/' + pageId + '?fields=access_token', {
        headers: { Authorization: 'Bearer ' + systemToken(key) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.access_token)
        throw fail(502, 'No se pudo obtener el permiso de la página: ' + explainMeta(data?.error, res.status));
      pageTokens.set(slot, { token: String(data.access_token), until: now() + 30 * 60_000 });
      return String(data.access_token);
    }

    const accountRow = id => db.prepare('SELECT * FROM social_accounts WHERE account_id=?').get(String(id || ''));

    // ---- Entrante: lo llama connectors.mjs con el evento ya verificado (firma de la app) y normalizado.
    async function inbound(d) {
      const account = accountRow(d?.to),
        channel = d?.channel === 'instagram' ? 'instagram' : 'facebook',
        peer = String(d?.from || '').trim(),
        ref = 'meta:' + String(d?.providerRef || '');
      if (!peer || !d?.providerRef) return 'ignorado: entrante sin remitente o sin referencia';
      if (!account)
        return (
          'ignorado: la cuenta ' +
          (d?.to || '(sin identificador)') +
          ' de ' +
          LABEL[channel] +
          ' no tiene una marca asignada'
        );
      if (account.channel !== channel) return 'ignorado: la cuenta está dada de alta en otro canal';
      if (!account.enabled) return 'ignorado: la cuenta está en pausa en el CRM';
      if (peer === account.account_id || peer === account.page_id) return 'ignorado: mensaje de la propia página';
      if (db.prepare('SELECT 1 FROM messages WHERE client_ref=?').get(ref))
        return 'duplicado: el mensaje ya estaba en la conversación';
      const kind = KEY[channel];
      // fuera de transacción: contraseña inutilizable para una persona nueva y la descarga de la imagen
      const known = db
        .prepare('SELECT user_id FROM identity_keys WHERE kind=? AND scope=? AND value=?')
        .get(kind, account.account_id, peer);
      let hash = null;
      if (!known) {
        const salt = randomBytes(16).toString('hex');
        hash = salt + ':' + (await derive(randomBytes(32).toString('hex'), salt, 64)).toString('hex');
      }
      let file = null,
        note = '';
      if (d.media?.url) {
        try {
          file = await download(d.media.url);
        } catch {
          note = '[Imagen de ' + LABEL[channel] + ' que no se pudo descargar · pídele que la envíe de nuevo]';
        }
      } else if (d.kind && !['text', 'button', 'image'].includes(d.kind))
        note = '[' + LABEL[channel] + ' mandó un archivo que todavía no se puede abrir en el CRM]';
      const said = text(d.text, 4000),
        content = [said, note].filter(Boolean).join('\n');
      if (!content && !file) return 'ignorado: mensaje vacío';
      if (file) await writeFile(resolve(dataDir, 'uploads', file.storageName), file.buffer, { flag: 'wx' });
      let out;
      try {
        out = transaction(db, () => {
          if (db.prepare('SELECT 1 FROM messages WHERE client_ref=?').get(ref)) return { duplicate: true };
          const t = now();
          // persona → cliente por su identificador de la página o de la cuenta (PSID o IGSID; nunca un teléfono)
          let userId = db
            .prepare('SELECT user_id FROM identity_keys WHERE kind=? AND scope=? AND value=?')
            .get(kind, account.account_id, peer)?.user_id;
          if (!userId) {
            userId = randomUUID();
            const n = db.prepare('SELECT COALESCE(MAX(test_number),100000)+1 n FROM users').get().n;
            db.prepare(
              'INSERT INTO users(id,username,name,password_hash,role,test_number,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?)',
            ).run(
              userId,
              (channel === 'instagram' ? 'ig-' : 'fb-') + randomBytes(8).toString('hex'),
              LABEL[channel] + ' ··' + peer.slice(-4),
              hash,
              'customer',
              n,
              t,
              t,
            );
            db.prepare(
              'INSERT INTO identity_keys(kind,scope,value,user_id,source,first_seen,last_seen) VALUES(?,?,?,?,?,?,?)',
            ).run(kind, account.account_id, peer, userId, 'social', t, t);
            db.prepare(
              "INSERT INTO identity_events(user_id,kind,action,hint,source,created_at) VALUES(?,?,'added',?,'social',?)",
            ).run(userId, kind, peer.slice(-4), t);
          } else
            db.prepare('UPDATE identity_keys SET last_seen=? WHERE kind=? AND scope=? AND value=?').run(
              t,
              kind,
              account.account_id,
              peer,
            );
          // la conversación abierta con esta cuenta, o una nueva
          let c = db
              .prepare(
                "SELECT * FROM conversations WHERE customer_id=? AND brand_id=? AND social_account=? AND status!='resolved' ORDER BY updated_at DESC LIMIT 1",
              )
              .get(userId, account.brand_id, account.account_id),
            created = false;
          const refJson = d.referral ? JSON.stringify(d.referral) : null;
          if (!c) {
            const list = brandCourses(db, svc.catalogue, account.brand_id),
              chosen = list.find(k => k.id === account.course_id) || list[0];
            if (!chosen)
              return { skip: 'ignorado: la marca no tiene un curso activo con edición para recibir conversaciones' };
            const pending = account.multi && list.length > 1 ? 1 : 0,
              id = randomUUID();
            db.prepare(
              'INSERT INTO conversations(id,customer_id,brand_id,course_id,channel,created_at,updated_at,edition_id,referral,social_account,social_peer,course_pending) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            ).run(
              id,
              userId,
              account.brand_id,
              chosen.id,
              channel,
              t,
              t,
              chosen.editionId,
              refJson,
              account.account_id,
              peer,
              pending,
            );
            created = true;
            c = db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
            svc.crm.syncConversation(c);
          } else if (c.social_peer !== peer)
            db.prepare('UPDATE conversations SET social_peer=? WHERE id=?').run(peer, c.id);
          let attachmentId = null;
          if (file) {
            attachmentId = randomUUID();
            db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?)').run(
              attachmentId,
              c.id,
              userId,
              file.filename,
              file.storageName,
              file.mime,
              file.buffer.length,
              t,
            );
          }
          if (!attachmentId) svc.replies.resumeIfPausedByMode?.(c);
          const messageId = insertMessage(
            c,
            { id: userId, role: 'customer' },
            content,
            'customer',
            ref,
            attachmentId,
            null,
            null,
            { origin: refJson ? { kind: 'ad', ref: d.referral?.adId ?? null } : null },
          );
          db.prepare('UPDATE messages SET provider_ref=? WHERE id=?').run(
            String(d.providerRef).slice(0, 200),
            messageId,
          );
          const fresh = db.prepare('SELECT * FROM conversations WHERE id=?').get(c.id),
            receiptId = attachmentId ? svc.payments.attachReceipt(fresh, messageId, attachmentId) : null,
            botOn = Boolean(fresh.bot_enabled && !fresh.assigned_to && fresh.status === 'open');
          if (!receiptId && botOn)
            db.prepare('INSERT INTO jobs(id,conversation_id,message_id,due_at) VALUES(?,?,?,?)').run(
              randomUUID(),
              c.id,
              messageId,
              t + 700,
            );
          return { c: fresh, created, userId };
        });
      } catch (e) {
        if (file) await unlink(resolve(dataDir, 'uploads', file.storageName)).catch(() => {});
        throw e;
      }
      if (out.duplicate || out.skip) {
        if (file) await unlink(resolve(dataDir, 'uploads', file.storageName)).catch(() => {});
        return out.skip || 'duplicado: el mensaje ya estaba en la conversación';
      }
      if (out.created) {
        audit(null, 'conversation.created.' + channel, out.c.id);
        svc.events.publish({
          type: 'conversacion.abierta',
          brandId: out.c.brand_id,
          entityKind: 'conversation',
          entityId: out.c.id,
          payload: {
            channel,
            courseId: out.c.course_id,
            editionId: out.c.edition_id,
            referral: Boolean(out.c.referral),
            customerId: out.userId,
            real: true,
          },
          actorId: out.userId,
          source: 'inbox',
        });
      }
      host.broadcast('conversation', out.c.id);
      host.broadcast('crm', null, { brandId: out.c.brand_id });
      return out.created ? 'conversación creada (' + LABEL[channel] + ')' : 'mensaje agregado (' + LABEL[channel] + ')';
    }

    // La imagen que mandó la persona: sólo de los servidores de Meta, hasta 4 MB, PNG o JPEG por su firma.
    async function download(url) {
      let u;
      try {
        u = new URL(String(url));
      } catch {
        throw fail(400, 'Dirección de imagen no válida.');
      }
      const fake = !production && env.META_GRAPH_URL ? new URL(env.META_GRAPH_URL).host : null;
      if (!(u.protocol === 'https:' && CDN.test(u.hostname)) && u.host !== fake)
        throw fail(400, 'La imagen no viene de Meta.');
      const res = await fetch(u, { redirect: 'error' });
      if (!res.ok) throw fail(502, 'No se pudo bajar la imagen.');
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length || buffer.length > IMAGE_MAX) throw fail(413, 'La imagen es demasiado grande.');
      const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
        jpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      if (!png && !jpg) throw fail(400, 'La imagen no es PNG ni JPEG.');
      const ext = png ? 'png' : 'jpg';
      return {
        filename: 'imagen.' + ext,
        mime: png ? 'image/png' : 'image/jpeg',
        buffer,
        storageName: randomUUID() + '.' + ext,
      };
    }

    // ---- Imágenes que salen. Instagram y Messenger las bajan de una dirección: se abre una ficha de 15 minutos sólo para
    // ese archivo (la misma regla de archivos que WhatsApp: adjunto del chat, archivo de la biblioteca o flyer).
    function mediaOf(m) {
      if (m.attachment_id) {
        const a = db.prepare('SELECT filename,storage_name,mime FROM attachments WHERE id=?').get(m.attachment_id);
        return a ? { path: resolve(dataDir, 'uploads', a.storage_name), mime: a.mime, own: true } : null;
      }
      let snap = null;
      try {
        snap = m.flyer_snapshot ? JSON.parse(m.flyer_snapshot) : null;
      } catch {}
      if (!snap) return null;
      if (snap.libraryFileId) {
        const f = db
          .prepare('SELECT mime,storage_name,builtin_id FROM library_files WHERE id=?')
          .get(snap.libraryFileId);
        if (f?.storage_name) return { path: resolve(dataDir, 'library', f.storage_name), mime: f.mime };
        const asset = f?.builtin_id ? artworkAsset(f.builtin_id) : null;
        return asset ? { path: resolve(ROOT, 'public', 'flyers', asset.filename), mime: asset.mime } : null;
      }
      const asset = snap.artworkId ? artworkAsset(snap.artworkId) : null;
      return asset ? { path: resolve(ROOT, 'public', 'flyers', asset.filename), mime: asset.mime } : null;
    }
    function share(media) {
      const t = now();
      for (const [k, v] of shared) if (v.until <= t) shared.delete(k);
      const token = randomBytes(24).toString('base64url');
      shared.set(token, { path: media.path, mime: media.mime, until: t + MEDIA_TTL });
      return token;
    }
    async function serveMedia(req, res, path) {
      const m = MEDIA_PATH.exec(path);
      const hit = m && shared.get(m[1]);
      if (!hit || hit.until <= now() || !['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('No encontrado');
        return true;
      }
      let buffer;
      try {
        buffer = await readFile(hit.path);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('No encontrado');
        return true;
      }
      res.writeHead(200, {
        'Content-Type': hit.mime,
        'Content-Length': buffer.length,
        'Cache-Control': 'private, max-age=900',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      });
      res.end(req.method === 'HEAD' ? undefined : buffer);
      return true;
    }

    // ---- Saliente: lo llama server/channel.mjs ya con la ventana revisada. `human` = ventana de 24 h cerrada y lo
    // escribe una persona del equipo: sale con la etiqueta HUMAN_AGENT.
    async function send(row, { human = false } = {}) {
      const m = db
        .prepare(
          'SELECT m.id,m.text,m.buttons,m.attachment_id,m.flyer_snapshot,c.social_account,c.social_peer FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?',
        )
        .get(row.id);
      const account = accountRow(m?.social_account);
      if (!m || !account || !m.social_peer)
        return {
          providerRef: null,
          state: 'failed',
          reason: 'La conversación no tiene a quién contestarle en Instagram o Messenger.',
        };
      if (!account.enabled) return { providerRef: null, state: 'failed', reason: 'La cuenta está en pausa en el CRM.' };
      let token;
      try {
        token = await pageToken(account.page_id, account.meta_account);
      } catch (e) {
        return { providerRef: null, state: 'failed', reason: e.message };
      }
      const base = {
        recipient: { id: m.social_peer },
        ...(human ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : { messaging_type: 'RESPONSE' }),
      };
      let buttons = [];
      try {
        buttons = m.buttons ? JSON.parse(m.buttons) : [];
      } catch {}
      const quick = (Array.isArray(buttons) ? buttons : [])
        .map(b => text(b, 20))
        .filter(Boolean)
        .slice(0, 13)
        .map(title => ({ content_type: 'text', title, payload: title }));
      const post = async message => {
        const res = await fetch(graph() + '/' + account.page_id + '/messages', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...base, message }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.message_id) {
          if ([190, 102].includes(Number(data?.error?.code)))
            pageTokens.delete((account.meta_account || PRIMARY) + ':' + account.page_id);
          return { providerRef: null, state: 'failed', reason: explainMeta(data?.error, res.status) };
        }
        return { providerRef: String(data.message_id), state: 'sent', reason: null };
      };
      // La imagen (flyer, «Datos de pago» o archivo del chat) sale primero, como mensaje aparte, y después el texto con sus
      // respuestas rápidas: Instagram y Messenger no llevan texto dentro de una imagen.
      let body = String(m.text || '');
      if (!body && m.flyer_snapshot)
        try {
          const title = JSON.parse(m.flyer_snapshot)?.course?.title;
          if (title && !JSON.parse(m.flyer_snapshot)?.file) body = 'Información de ' + title;
        } catch {}
      const media = mediaOf(m);
      let image = null;
      if (media) {
        const origin = String(env.APP_ORIGIN || '')
          .trim()
          .replace(/\/+$/, '');
        let problem = null;
        if (!MEDIA_MIME.has(media.mime))
          problem = 'Instagram y Messenger sólo reciben imágenes PNG o JPG desde el CRM.';
        else if (!/^https?:\/\//.test(origin) || (production && !origin.startsWith('https://')))
          problem = 'Falta la dirección pública del CRM (APP_ORIGIN) para mandar imágenes por Instagram y Messenger.';
        else {
          const size = await stat(media.path).then(
            x => x.size,
            () => 0,
          );
          if (!size) problem = 'La imagen ya no está disponible.';
          else if (size > MEDIA_MAX) problem = 'La imagen pesa más de 8 MB, el máximo de Instagram y Messenger.';
          else image = origin + MEDIA_PREFIX + '/' + share(media);
        }
        // Un archivo que la persona del equipo adjuntó no se cambia en silencio por puro texto; un flyer sí puede
        // quedarse fuera y sale la ficha en texto.
        if (problem && (media.own || !body)) return { providerRef: null, state: 'failed', reason: problem };
      }
      if (!image && !body)
        return {
          providerRef: null,
          state: 'failed',
          reason: 'Instagram y Messenger no reciben este archivo desde el CRM.',
        };
      let first = null;
      if (image) {
        first = await post({ attachment: { type: 'image', payload: { url: image } } });
        if (first.state === 'failed' || !body) return first;
      }
      const second = await post({ text: body.slice(0, 2000), ...(quick.length ? { quick_replies: quick } : {}) });
      if (second.state === 'failed' && first)
        return { ...second, reason: 'La imagen sí salió; el texto no: ' + second.reason };
      return second;
    }

    // ---- Avisos de entregado y leído (connectors.mjs: social.receipt). Messenger avisa entregado y leído; Instagram sólo
    // leído. Con los id de los mensajes se marca ese mensaje y los anteriores; con la marca de tiempo (watermark), todo lo
    // que el negocio mandó hasta ese momento. Nunca retrocede un estado (lo hace server/channel.mjs).
    function receipt(d) {
      const state = d?.state === 'read' ? 'read' : 'delivered';
      const convs = db
        .prepare('SELECT id FROM conversations WHERE social_account=? AND social_peer=?')
        .all(String(d?.to || ''), String(d?.from || ''));
      if (!convs.length) return 'ignorado: no hay conversación de esa persona en esa cuenta';
      const mids = Array.isArray(d.mids) ? d.mids.map(String).slice(0, 50) : [];
      const watermark = Number(d.watermark) || 0;
      const at = Number(d.at) || watermark || now();
      const pending = state === 'read' ? "('sent','delivered')" : "('sent')";
      let changed = 0;
      for (const c of convs) {
        let upTo = 0;
        for (const mid of mids) {
          const hit = db.prepare('SELECT seq FROM messages WHERE conversation_id=? AND provider_ref=?').get(c.id, mid);
          if (hit && hit.seq > upTo) upTo = hit.seq;
        }
        const rows = db
          .prepare(
            `SELECT provider_ref FROM messages WHERE conversation_id=? AND sender_kind IN ('agent','automation')
             AND provider_ref IS NOT NULL AND delivery_state IN ${pending} AND (seq<=? OR created_at<=?)
             ORDER BY seq LIMIT 200`,
          )
          .all(c.id, upTo, watermark);
        for (const r of rows)
          if (svc.channel.applyStatus({ providerRef: r.provider_ref, state, at }) === state) changed += 1;
      }
      const word = state === 'read' ? 'leído' : 'entregado';
      return changed
        ? 'aplicado: ' + changed + ' mensaje' + (changed === 1 ? '' : 's') + ' ' + word + (changed === 1 ? '' : 's')
        : 'sin cambio: nada pendiente de marcar como ' + word;
    }

    svc.connectors.useSocialInbound(inbound);
    // De qué cuenta de Meta es cada página o cuenta de Instagram: el webhook sólo atiende lo que firmó esa cuenta.
    svc.connectors.adapters?.channel?.meta?.useSocialOwner?.(id => accountRow(id)?.meta_account || null);
    svc.connectors.useSocialReceipt(receipt);
    svc.channel.useSocial({ send });

    // ---- Administración
    const brandsOf = user => svc.crm.brandsFor(user);
    const view = a => ({
      accountId: a.account_id,
      channel: a.channel,
      pageId: a.page_id,
      brandId: a.brand_id,
      brandName: db.prepare('SELECT name FROM brands WHERE id=?').get(a.brand_id)?.name || a.brand_id,
      courseId: a.course_id,
      courseTitle: a.course_id
        ? db.prepare('SELECT title FROM courses WHERE id=?').get(a.course_id)?.title || null
        : null,
      // Instagram: el nombre de la página a la que está ligada, si también está dada de alta
      pageLabel:
        a.channel === 'instagram'
          ? db.prepare("SELECT label FROM social_accounts WHERE account_id=? AND channel='facebook'").get(a.page_id)
              ?.label || null
          : null,
      multi: Boolean(a.multi),
      label: a.label,
      metaAccount: a.meta_account || PRIMARY,
      metaAccountLabel: (() => {
        const m = metaAccount(a.meta_account);
        return m ? (m.primary ? 'Principal' : m.label) : a.meta_account + ' (ya no está declarada)';
      })(),
      enabled: Boolean(a.enabled),
      revision: a.revision,
      updatedAt: a.updated_at,
      conversations: db.prepare('SELECT count(*) n FROM conversations WHERE social_account=?').get(a.account_id).n,
    });
    function list(user) {
      const brands = brandsOf(user),
        ids = new Set(brands.map(b => b.id));
      return {
        canManage: user?.role === 'admin',
        configured: configured(),
        // lo que falta en Railway para que funcione (sólo los nombres de las variables, nunca sus valores)
        missing: ['META_ACCESS_TOKEN', 'META_APP_SECRET', 'META_VERIFY_TOKEN'].filter(
          k => !String(env[k] || '').trim(),
        ),
        brands: brands.map(b => ({ id: b.id, name: b.name })),
        courses: db
          .prepare('SELECT id,title,brand_id FROM courses WHERE active=1 ORDER BY title')
          .all()
          .filter(k => ids.has(k.brand_id))
          .map(k => ({ id: k.id, title: k.title, brandId: k.brand_id })),
        webhookPath: '/api/webhooks/channel/meta',
        // las cuentas de Meta con las que se puede dar de alta una página (sólo clave, nombre y si tiene sus llaves)
        metaAccounts: metaAccounts().map(a => ({
          key: a.key,
          label: a.primary ? 'Principal' : a.label,
          ready: ready(a),
        })),
        accounts: db
          .prepare('SELECT * FROM social_accounts ORDER BY created_at')
          .all()
          .filter(a => ids.has(a.brand_id))
          .map(view),
      };
    }
    function save(user, accountId, input) {
      host.requireAdmin(user);
      const channel = input.channel === 'instagram' ? 'instagram' : input.channel === 'facebook' ? 'facebook' : null;
      if (!channel) throw fail(400, 'Elige Instagram o Facebook.');
      const pageId = String(input.pageId || (channel === 'facebook' ? accountId : '')).trim();
      if (!DIGITS.test(pageId)) throw fail(400, 'El identificador de la página son sólo dígitos.');
      if (channel === 'facebook' && pageId !== accountId)
        throw fail(400, 'En Messenger la cuenta es la propia página: usa el mismo identificador.');
      const brand = brandsOf(user).find(b => b.id === input.brandId);
      if (!brand) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      const courseId = input.courseId ? String(input.courseId) : null;
      const wanted = input.metaAccount === undefined ? undefined : String(input.metaAccount || PRIMARY);
      if (wanted !== undefined && !metaAccount(wanted))
        throw fail(400, 'Esa cuenta de Meta no está declarada en el CRM.');
      if (courseId && !db.prepare('SELECT 1 FROM courses WHERE id=? AND brand_id=?').get(courseId, brand.id))
        throw fail(400, 'Ese curso no es de la marca.');
      const t = now(),
        current = accountRow(accountId);
      return transaction(db, () => {
        if (current) {
          if (input.expectedRevision !== undefined && Number(input.expectedRevision) !== current.revision)
            throw fail(409, 'Alguien más cambió esta cuenta. Vuelve a cargar.', { code: 'stale' });
          if (current.channel !== channel) throw fail(409, 'Esta cuenta ya está dada de alta en otro canal.');
          db.prepare(
            'UPDATE social_accounts SET page_id=?,brand_id=?,course_id=?,multi=?,label=?,enabled=?,meta_account=?,revision=revision+1,updated_by=?,updated_at=? WHERE account_id=?',
          ).run(
            pageId,
            brand.id,
            courseId,
            input.multi === undefined ? current.multi : input.multi ? 1 : 0,
            input.label === undefined ? current.label : text(input.label, 80),
            input.enabled === undefined ? current.enabled : input.enabled ? 1 : 0,
            wanted ?? current.meta_account,
            user.id,
            t,
            accountId,
          );
        } else
          db.prepare(
            'INSERT INTO social_accounts(account_id,channel,page_id,brand_id,course_id,multi,label,enabled,meta_account,revision,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?)',
          ).run(
            accountId,
            channel,
            pageId,
            brand.id,
            courseId,
            input.multi ? 1 : 0,
            text(input.label, 80),
            input.enabled === false ? 0 : 1,
            wanted ?? PRIMARY,
            user.id,
            t,
            t,
          );
        audit(user, 'social.account.saved', accountId);
        return view(accountRow(accountId));
      });
    }

    async function handle(req, res, path, user) {
      if (req.method === 'GET' && path === '/api/social') return (json(res, 200, list(user)), true);
      const m = ACCOUNT.exec(path);
      if (m && req.method === 'PUT') return (json(res, 200, save(user, m[1], await body(req))), true);
      return false;
    }
    return { handle, inbound, send, list, receipt, serveMedia };
  },
};

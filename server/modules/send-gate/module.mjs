// Puerta única de envíos (docs/PLAN_PUERTA_DE_ENVIOS.md; rumbo «IA primero», bloque 2).
//
// TODO lo que sale por Meta pasa por un solo punto (connectors.mjs envuelve meta.send). Este módulo cuelga ahí las
// reglas que debe cumplir cualquier mensaje que INICIA EL NEGOCIO —toda plantilla, venga de una difusión, una
// secuencia, la reactivación, la plantilla de aviso, «Enviar plantilla» del chat o el resumen diario—:
//   1. baja: a quien pidió dejar de recibir promociones no le sale ninguna (consentimiento del contacto y, nuevo, lo
//      que la persona fija en su propio WhatsApp: el aviso `user.preference` de Meta, que hasta hoy nadie atendía);
//   2. salud: lo que diga server/modules/channel-health del número y de la cuenta;
//   3. tope por persona, sumando todas las vías y todas las marcas.
// Las reglas son de server/lib/send-policy.mjs (puras). Lo que se contesta dentro de la ventana de 24 horas no pasa
// por aquí. Sin WhatsApp real no hay nada que frenar: el laboratorio simulado no usa meta.send.
//
// Para otros módulos (host.module('send-gate')):
//   check({from, to, recipient, template:{name, language}, conversationId}) → {ok:true} | {ok:false, code, message}
//       la misma decisión SIN anotar nada, para avisar antes de guardar un mensaje que no va a salir.
// Rutas (con sesión; permiso de conectar WhatsApp en la marca):
//   GET /api/send-gate?brand=<id>   reglas vigentes y lo que la puerta dejó pasar y frenó (24 h y 7 días). Sólo
//                                   cifras: nunca un teléfono ni la huella de una persona.
import { phoneKey } from '../../lib/identity-keys.mjs';
import { parseAllow } from '../../lib/wa-listen.mjs';
import { capsFrom, decide, describeRules, gateEnabled, MESSAGES } from '../../lib/send-policy.mjs';
import { createRepo } from './repo.mjs';

const PERM = 'channels.whatsapp.connect';
const DAY = 24 * 3600_000;
const KEEP_MS = 35 * DAY;
const TEAM_CACHE_MS = 30_000;
const LABELS = Object.freeze({
  passed: 'Salió',
  rejected: 'Pasó la puerta y Meta lo rechazó',
  opted_out: 'La persona pidió la baja',
  number_banned: 'Número bloqueado por Meta',
  number_restricted: 'Número restringido por Meta',
  account_banned: 'Cuenta bloqueada por Meta',
  account_restricted: 'Cuenta restringida por Meta',
  account_review: 'Cuenta en revisión de Meta',
  payment_missing: 'Problema con el método de pago',
  quality_low: 'Calidad del número en rojo',
  person_marketing_day: 'Tope de promociones por persona (24 h)',
  person_marketing_week: 'Tope de promociones por persona (7 días)',
  person_templates_day: 'Tope de plantillas por persona (24 h)',
});

export default {
  name: 'send-gate',
  create(host) {
    const { db } = host;
    const { connectors, contacts } = host.services;
    const repo = createRepo(db);
    const env = process.env;
    const enabled = gateEnabled(env);
    const caps = capsFrom(env);
    const now = () => Date.now();
    const log = console;
    const atomic = fn => (db.isTransaction ? fn() : host.transaction(db, fn));

    // Quién es la persona para la puerta: su teléfono canónico o, si no lo comparte, su identificador de WhatsApp.
    const keyOf = to => (to ? phoneKey(String(to), { international: true }) : null);
    const hashOfPhone = key => connectors.peerHash('p:' + key);
    const hashOfUser = id => connectors.peerHash('u:' + id);
    // Los teléfonos que el CRM ya conoce de quien sólo se identifica por su identificador de usuario de WhatsApp.
    const phonesOfUser = id => {
      try {
        return [...new Set(repo.phonesOfUser(id).map(keyOf).filter(Boolean))];
      } catch {
        return []; // sin la tabla de identidades no hay cómo saberlo
      }
    };
    // `also`: las otras huellas de la misma persona (su teléfono, si escribe por identificador): la baja vale por todas.
    const peerOf = ({ to, recipient }) => {
      const key = keyOf(to);
      if (key) return { key, hash: hashOfPhone(key), also: [] };
      const id = String(recipient ?? '').trim();
      if (!id) return null;
      const phones = phonesOfUser(id);
      return { key: phones[0] ?? null, hash: hashOfUser(id), also: phones.map(hashOfPhone), phones };
    };

    // Teléfonos del propio equipo: los del resumen diario, los de la lista de prueba de un número y, si hace falta,
    // los de SEND_GATE_EXEMPT_PHONES (separados por coma). No cuentan para el tope por persona.
    let team = null;
    function teamPhones() {
      const t = now();
      if (team && t - team.at < TEAM_CACHE_MS) return team.set;
      const set = new Set();
      const add = raw => {
        const key = keyOf(raw);
        if (key) set.add(key);
      };
      try {
        for (const phone of repo.teamPhones()) add(phone);
        for (const list of repo.listenAllow()) for (const key of parseAllow(list)) set.add(key);
      } catch (error) {
        log.error('Puerta de envíos: no se pudo leer los teléfonos del equipo:', String(error?.message || error));
      }
      for (const raw of String(env.SEND_GATE_EXEMPT_PHONES ?? '').split(',')) add(raw.trim());
      team = { at: t, set };
      return set;
    }

    function healthOf(numberId, category) {
      try {
        return host.module('channel-health').canSend('wa:' + numberId, category) ?? null;
      } catch {
        return null; // sin el módulo de salud no se inventa un freno
      }
    }

    // La decisión, sin anotar nada. `null` = no es asunto de la puerta (no es una plantilla o no hay destinatario).
    function evaluate(facts) {
      if (!enabled || !facts?.template?.name) return null;
      const peer = peerOf(facts);
      if (!peer) return null;
      const name = String(facts.template.name);
      const category = repo.template(name, facts.template.language)?.category === 'utility' ? 'utility' : 'marketing';
      const numberId = String(facts.from ?? '').trim();
      const number = numberId ? repo.number(numberId) : null;
      const optedOut =
        category === 'marketing' &&
        ([peer.hash, ...peer.also].some(repo.stopped) ||
          (peer.phones ?? (peer.key ? [peer.key] : [])).some(repo.optedOutByPhone) ||
          (facts.conversationId ? repo.optedOutByConversation(String(facts.conversationId)) : false));
      const exempt = Boolean(peer.key && teamPhones().has(peer.key));
      const key = facts.sendKey ? String(facts.sendKey).slice(0, 200) : null;
      const verdict = decide({
        category,
        optedOut,
        health: numberId ? healthOf(numberId, category) : null,
        counts: exempt ? {} : repo.counts(peer.hash, now(), key),
        caps,
        exempt,
      });
      return {
        verdict,
        key,
        peer: peer.hash,
        numberId,
        brandId: facts.brandId ?? number?.brand_id ?? null,
        category,
        template: name.slice(0, 120),
        exempt,
      };
    }

    // Si la propia puerta falla (una consulta, la base ocupada) NO frena el envío: lo deja pasar como antes de que
    // existiera y lo dice en el registro. Los cuidados de cada vía (consentimiento, salud de las difusiones) siguen.
    const safely = (what, fn, fallback) => {
      try {
        return fn();
      } catch (error) {
        log.error(`Puerta de envíos: ${what} falló y el envío siguió sin revisar:`, String(error?.message || error));
        return fallback;
      }
    };

    function check(facts) {
      const e = safely('la revisión previa', () => evaluate(facts), null);
      return e ? e.verdict : { ok: true };
    }

    // ¿Meta dijo «no» con claridad? Entonces esa plantilla no llegó y no cuenta para el tope. Un fallo de red o un
    // tiempo de espera es un envío en duda: cuenta (lo prudente).
    const definite = e =>
      Boolean(e) && !e.network && !e.timeout && !e.transient && (e.metaCode > 0 || (e.status >= 400 && e.status < 500));

    // La regla que se cuelga en connectors: corre justo antes de cada meta.send.
    function gate(facts) {
      const e = safely('la revisión', () => evaluate(facts), null);
      if (!e) return undefined;
      const t = now();
      const note = outcome =>
        repo.log(t, e.peer, e.numberId, e.brandId, e.category, e.template, outcome, e.exempt, e.key);
      if (!e.verdict.ok) {
        safely('anotar el freno', () => note(e.verdict.code), null);
        throw Object.assign(new Error(e.verdict.message), {
          status: 409,
          code: 'send_gate_' + e.verdict.code,
          sendGate: e.verdict.code,
        });
      }
      // Un reintento del MISMO envío (el mensaje del chat, el destinatario de una difusión) reutiliza su fila: cuenta
      // una sola vez para el tope por persona.
      const seq = safely(
        'anotar el envío',
        () => {
          const before = e.key ? repo.attempt(e.key) : null;
          if (before === null) return note('passed');
          repo.again(before, t);
          return before;
        },
        null,
      );
      if (seq === null) return undefined;
      return outcome => {
        const refused = outcome?.ok ? outcome.result?.state === 'failed' : definite(outcome?.error);
        if (refused) repo.reject(seq);
      };
    }
    connectors.addSendGate(gate);

    // ---- la baja que la persona fija en su propio WhatsApp (aviso `user.preference` del contrato de canal)
    function onPreference(data) {
      const value = String(data?.value ?? '');
      if (!['stop', 'resume'].includes(value)) return null;
      const category = String(data?.category || 'marketing_messages').slice(0, 60);
      const numberId = String(data?.account?.externalId ?? '').slice(0, 60);
      const at = Number(data?.at) > 0 ? Number(data.at) : now();
      const ids = Array.isArray(data?.peer?.ids) ? data.peer.ids : [];
      const phone = ids.find(i => i?.kind === 'wa_phone')?.value || null;
      const userId = ids.find(i => i?.kind === 'wa_bsuid')?.value || null;
      // Quien sólo llega con su identificador de usuario: se anota también bajo los teléfonos que el CRM le conoce,
      // porque los envíos a esa persona suelen ir por teléfono.
      const keys = [...new Set([keyOf(phone), ...(userId ? phonesOfUser(String(userId)) : [])].filter(Boolean))];
      const peers = keys.map(hashOfPhone);
      if (userId) peers.push(hashOfUser(String(userId)));
      if (!peers.length) return 'preferencia sin persona: no se anotó';
      let changed = 0;
      atomic(() => {
        const t = now();
        let fresh = 0;
        for (const peer of peers) fresh += repo.setPreference(peer, numberId, category, value, at, t);
        // un aviso más viejo que lo ya anotado no mueve el consentimiento
        if (!fresh || !/marketing/.test(category)) return;
        // «reanudar» en un número no levanta la baja mientras la persona la mantenga en otro número de la empresa
        if (value === 'resume' && peers.some(repo.stopped)) return;
        const found = new Map();
        for (const key of keys) for (const c of repo.contactsByPhone(key)) found.set(c.id, c);
        if (phone && numberId) for (const c of repo.contactsByPeer(numberId, String(phone))) found.set(c.id, c);
        // primero los contactos de la marca del número: de ahí sale el origen de la baja
        const brandId = numberId ? repo.number(numberId)?.brand_id : null;
        const order = [...found.values()].sort((a, b) => (b.brand_id === brandId) - (a.brand_id === brandId));
        changed = contacts.recordPreference(
          order.map(c => c.id),
          value,
        );
      });
      return value === 'stop'
        ? `puerta: baja desde WhatsApp anotada (${changed} contacto${changed === 1 ? '' : 's'})`
        : `puerta: la persona reanudó las promociones en WhatsApp (${changed} contacto${changed === 1 ? '' : 's'})`;
    }
    connectors.on('user.preference', onPreference, { order: 100, name: 'puerta' });

    // ---- lectura
    function summary(brandId) {
      const t = now();
      const windowOf = since => {
        const rows = repo.byOutcome(brandId, since);
        const passed = rows.filter(r => r.outcome === 'passed').reduce((n, r) => n + r.n, 0);
        const blocked = rows
          .filter(r => !['passed', 'rejected'].includes(r.outcome))
          .map(r => ({
            code: r.outcome,
            label: LABELS[r.outcome] ?? r.outcome,
            category: r.category,
            count: r.n,
            people: r.people,
          }))
          .sort((a, b) => b.count - a.count);
        return { passed, blocked, blockedTotal: blocked.reduce((n, r) => n + r.count, 0) };
      };
      return {
        brandId,
        enabled,
        caps,
        rules: describeRules(caps, enabled),
        day: windowOf(t - DAY),
        week: windowOf(t - 7 * DAY),
        stoppedInWhatsApp: repo.stops(brandId),
        recent: repo.recentBlocks(brandId, t - 7 * DAY, 20).map(r => ({
          at: r.at,
          category: r.category,
          template: r.template,
          code: r.outcome,
          label: LABELS[r.outcome] ?? r.outcome,
          message: MESSAGES[r.outcome] ?? '',
        })),
      };
    }

    function handle(req, res, path, user, url) {
      if (path !== '/api/send-gate' || req.method !== 'GET') throw host.fail(404, 'Ruta no encontrada.');
      host.requireStaff(user);
      const brandId = String(url.searchParams.get('brand') || '');
      if (!brandId) throw host.fail(400, 'Indica la marca.', { field: 'brand' });
      host.access.require(user, PERM, brandId);
      host.json(res, 200, { gate: summary(brandId) });
      return true;
    }

    function tick() {
      repo.prune(now() - KEEP_MS);
    }

    return { handle, check, summary, tick, onPreference };
  },
  timers: [{ name: 'limpieza', everyMs: 6 * 3600_000, testEveryMs: 60_000, run: api => api.tick() }],
};

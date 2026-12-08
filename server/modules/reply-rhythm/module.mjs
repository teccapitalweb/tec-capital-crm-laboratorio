import { createRhythmRepo } from './repo.mjs';
import { settleMilliseconds, settleForNumber, rhythmNumberAllowed } from '../../lib/reply-rhythm.mjs';

export function installRhythm(host, { env = process.env, defer = queueMicrotask } = {}) {
  const repo = createRhythmRepo(host.db);
  const settleMs = settleMilliseconds(env);
  if (!host.dispatch) return { settleMs }; // Registro de datos en pruebas, sin motor de mensajes.
  host.dispatch.register('reply-rhythm-input', {
    order: 0,
    inbound: (c, m) => repo.prepare(c, m, { settleMs: settleForNumber(env, c.wa_number) }),
  });
  host.dispatch.register('reply-rhythm-typing', {
    order: 1000,
    inbound(c, m) {
      return {
        decorate(plan) {
          if (
            env.REPLY_TYPING_ENABLED !== '1' ||
            !rhythmNumberAllowed(env, c.wa_number) ||
            !(plan.needsProvider || plan.needsReader) || // la IA va a redactar o a leer el mensaje: tarda un momento
            plan.mode !== 'autonomous' ||
            !c.wa_number ||
            !m.provider_ref
          )
            return plan;
          // La microtarea corre fuera de la transacción; una caída del indicador no afecta la respuesta.
          defer(() => {
            try {
              const fresh = repo.current(c.brand_id, c.id);
              if (!rhythmNumberAllowed(env, fresh?.wa_number)) return;
              if (!fresh?.bot_enabled || fresh.assigned_to || fresh.status !== 'open' || repo.newer(c.id, m.seq))
                return;
              const connectors = host.services.connectors;
              if (connectors.selected.channel.provider !== 'meta') return;
              const adapter = connectors.adapters.channel.meta;
              if (!adapter.configured) return;
              void adapter
                .typing({ from: fresh.wa_number, to: fresh.wa_peer, messageId: m.provider_ref })
                .catch(() => {});
            } catch {
              // Un cierre del servidor o un fallo accesorio nunca bloquea la respuesta.
            }
          });
          return plan;
        },
      };
    },
  });
  return { settleMs };
}

export default { name: 'reply-rhythm', create: host => installRhythm(host) };

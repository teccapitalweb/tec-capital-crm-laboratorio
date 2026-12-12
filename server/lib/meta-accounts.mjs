// Varias cuentas de Meta a la vez (docs/PLAN_VARIAS_CUENTAS_META.md).
//
// Hasta ahora el CRM hablaba con UNA app de Meta: un token, un secreto y una cuenta de WhatsApp Business. Una empresa con
// varias consultoras tiene varias (cada portafolio verificado crea la suya), y cambiar las variables para probar una
// desconectaba a la otra. Aquí se declaran cuentas ADICIONALES sin tocar la de siempre:
//
//   META_ACCOUNTS=bioterra                       claves separadas por coma (minúsculas, letras y dígitos)
//   META_BIOTERRA_ACCESS_TOKEN=…                  token de ESA app (secreto)
//   META_BIOTERRA_APP_SECRET=…                    clave secreta de ESA app (secreto)
//   META_BIOTERRA_VERIFY_TOKEN=…                  palabra de verificación del webhook de ESA app
//   META_BIOTERRA_PHONE_NUMBER_ID=111,222         los números de esa cuenta (identificadores, uno o varios)
//   META_BIOTERRA_WABA_ID=…  META_BIOTERRA_APP_ID=…  META_BIOTERRA_LABEL=Bioterra   (opcionales)
//
// La cuenta de las variables META_* de siempre es la «principal» y se comporta EXACTAMENTE como antes: atiende todo
// número que ninguna cuenta adicional declare. Reglas que no se negocian:
//   · Una cuenta adicional jamás hereda el token, el secreto ni la palabra de la principal: lo que le falte, le falta.
//   · Cada número pertenece a una sola cuenta; uno repetido se descarta de la segunda y se avisa.
//   · Un webhook sólo puede traer novedades de los números de la cuenta que lo firmó. De una cuenta adicional sólo se
//     atiende lo que nombra uno de SUS números (mensajes, estados, preferencias); sus avisos de cuenta y de plantillas
//     se descartan, porque la salud y las plantillas del CRM son todavía las de la cuenta principal.
//   · Los secretos viven en el entorno: aquí no se guardan, no se registran y no salen en ningún estado.
// `composeMeta` devuelve un adaptador con la MISMA interfaz que `metaChannel` (server/connectors.mjs), así el resto del
// CRM no sabe cuántas cuentas hay: enviar, indicar «escribiendo», probar un número o bajar un archivo eligen la cuenta
// por el identificador del número. Plantillas, salud de la cuenta y suscripción siguen siendo de la principal salvo que
// se pidan con `forNumber(id)` o `forAccount(clave)`.

const fail = (status, message) => Object.assign(new Error(message), { status });
const KEY = /^[a-z][a-z0-9]{1,23}$/;
// Claves que chocarían con los nombres de las variables de siempre (META_APP_SECRET, META_ACCESS_TOKEN…).
const RESERVED = new Set(['access', 'app', 'verify', 'phone', 'waba', 'graph', 'accounts', 'principal']);
const isId = v => /^\d{5,25}$/.test(v);
const list = v =>
  String(v ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
export const PRIMARY = 'principal';
const REQUIRED = ['ACCESS_TOKEN', 'APP_SECRET', 'VERIFY_TOKEN', 'PHONE_NUMBER_ID'];

// Lee el entorno y devuelve las cuentas declaradas, la principal primero. No toca la red ni valida contra Meta.
export function metaAccountSpecs(env) {
  const accounts = [
    { key: PRIMARY, label: 'Principal', primary: true, prefix: 'META_', env, numberIds: [], problems: [] },
  ];
  const invalid = [];
  const seen = new Set([PRIMARY]);
  const owner = new Map(); // identificador de número → clave de la cuenta adicional que lo declaró
  const wabaOwner = new Map(); // identificador de la cuenta de WhatsApp Business → clave de la cuenta adicional
  const primaryNumber = String(env.META_PHONE_NUMBER_ID || '').trim();
  for (const raw of list(env.META_ACCOUNTS)) {
    const key = raw.toLowerCase();
    if (!KEY.test(key) || RESERVED.has(key)) {
      invalid.push({
        key: raw.slice(0, 40),
        reason: 'la clave sólo lleva minúsculas y dígitos, empieza con letra y no puede ser una palabra reservada',
      });
      continue;
    }
    if (seen.has(key)) {
      invalid.push({ key, reason: 'la clave está repetida en META_ACCOUNTS' });
      continue;
    }
    seen.add(key);
    const prefix = 'META_' + key.toUpperCase() + '_';
    const problems = [];
    const numberIds = [];
    for (const id of list(env[prefix + 'PHONE_NUMBER_ID'])) {
      if (!isId(id)) problems.push('el identificador «' + id.slice(0, 30) + '» no es válido (sólo dígitos)');
      else if (id === primaryNumber) problems.push('el número ' + id + ' ya es el de la cuenta principal');
      else if (owner.has(id)) problems.push('el número ' + id + ' ya lo declara la cuenta «' + owner.get(id) + '»');
      else if (numberIds.includes(id)) problems.push('el número ' + id + ' está repetido');
      else {
        owner.set(id, key);
        numberIds.push(id);
      }
    }
    // El entorno de la cuenta: el de siempre con SUS llaves encima. Lo que no declare queda vacío, nunca heredado.
    const own = name => String(env[prefix + name] ?? '').trim();
    const waba = own('WABA_ID');
    if (waba && !isId(waba)) problems.push('el identificador de la cuenta de WhatsApp Business no es válido');
    else if (waba && waba === String(env.META_WABA_ID || '').trim())
      problems.push('la cuenta de WhatsApp Business es la misma de la cuenta principal');
    else if (waba && !wabaOwner.has(waba)) wabaOwner.set(waba, key);
    accounts.push({
      key,
      label: own('LABEL').slice(0, 40) || key,
      primary: false,
      prefix,
      numberIds,
      problems,
      env: {
        ...env,
        META_ACCESS_TOKEN: own('ACCESS_TOKEN'),
        META_APP_SECRET: own('APP_SECRET'),
        META_VERIFY_TOKEN: own('VERIFY_TOKEN'),
        META_PHONE_NUMBER_ID: numberIds[0] || '',
        META_WABA_ID: own('WABA_ID'),
        META_APP_ID: own('APP_ID'),
      },
    });
  }
  return { accounts, invalid, owner, wabaOwner };
}

// make(env) construye el adaptador de UNA cuenta (metaChannel). Devuelve uno con la misma interfaz que reparte.
export function composeMeta({ env, make }) {
  const { accounts, invalid, owner, wabaOwner } = metaAccountSpecs(env);
  const all = accounts.map(a => ({ ...a, adapter: make(a.env) }));
  const primary = all[0];
  const byKey = new Map(all.map(a => [a.key, a]));
  // Una cuenta adicional sirve si tiene sus cuatro datos y al menos un número propio válido.
  const usable = a => a.primary || (a.adapter.configured && a.numberIds.length > 0);
  const missingOf = a =>
    a.primary
      ? a.adapter.missing
      : REQUIRED.filter(n => !String(a.env['META_' + n] || '').trim()).map(n => a.prefix + n);
  const accountOfNumber = id => byKey.get(owner.get(String(id ?? '').trim())) || primary;
  // El adaptador de la cuenta dueña de ese número; si es una adicional incompleta, falla diciendo qué le falta en vez
  // de salir por la principal (un mensaje de Bioterra nunca debe salir con las llaves de otra consultora).
  const guard = a => {
    if (usable(a)) return a.adapter;
    const lacking = missingOf(a);
    throw fail(
      503,
      'La cuenta de Meta «' +
        a.label +
        '» está incompleta' +
        (lacking.length ? ': faltan ' + lacking.join(', ') : '') +
        (a.problems.length ? ' (' + a.problems.join('; ') + ')' : '') +
        '.',
    );
  };
  const pick = id => guard(accountOfNumber(id));
  // Instagram y Messenger: de qué cuenta es una página o cuenta de Instagram. Lo fija server/modules/social (la clave
  // guardada en social_accounts.meta_account); sin él, o si la página no está dada de alta, es de la principal.
  let socialOwner = null;
  const ownerOfSocial = id => {
    const key = socialOwner?.(String(id ?? '').trim());
    return key && byKey.has(key) ? key : PRIMARY;
  };
  // Quién firmó: las cuentas cuyo secreto valida la petición (dos cuentas de una misma app comparten secreto). La
  // principal se comprueba como siempre; una adicional sólo si está completa.
  const signers = (headers, raw) => all.filter(a => usable(a) && a.adapter.verifyWebhook(headers, raw));
  const view = a => ({
    key: a.key,
    label: a.label,
    primary: a.primary,
    configured: a.primary ? a.adapter.configured : usable(a),
    missing: missingOf(a),
    problems: a.problems,
    numberIds: a.primary ? [] : a.numberIds,
    webhookReady: Boolean(String(a.env.META_APP_SECRET || '').trim() && String(a.env.META_VERIFY_TOKEN || '').trim()),
    wabaSet: isId(String(a.env.META_WABA_ID || '').trim()),
  });
  return {
    ...primary.adapter, // plantillas, salud de la cuenta, suscripción…: de la principal, como siempre
    webhooksEnabled: () => all.some(a => usable(a) && a.adapter.webhooksEnabled()),
    send: m => pick(m?.from).send(m),
    typing: m => pick(m?.from).typing(m),
    // Un archivo entrante se baja con la cuenta que lo recibió: `from` es el identificador del número de la empresa.
    fetchMedia: (id, options = {}) => pick(options.from).fetchMedia(id, options),
    ping: id => pick(id).ping(id),
    numberInfo: id => pick(id).numberInfo(id),
    register: (id, pin) => pick(id).register(id, pin),
    verifyWebhook: (headers, raw) => signers(headers, raw).length > 0,
    challenge(params) {
      for (const a of all) {
        if (!usable(a)) continue;
        const answer = a.adapter.challenge(params);
        if (answer !== null && answer !== undefined) return answer;
      }
      return null;
    },
    // Deja en el cuerpo del webhook sólo lo que pertenece a quien lo firmó. Un cambio que nombra un número es de la
    // cuenta dueña de ese número: si no firmó ella, se descarta (una app no habla por los números de otra). Un cambio
    // sin número (aviso de cuenta o de plantilla) sólo se atiende si firmó la principal y no es de la cuenta de
    // WhatsApp Business de una adicional. Con una sola cuenta no cambia nada. Devuelve el cuerpo y lo descartado.
    scopeWebhook(headers, raw, body) {
      if (all.length === 1) return { body, dropped: 0, accounts: [PRIMARY] };
      const keys = new Set(signers(headers, raw).map(a => a.key));
      let dropped = 0;
      const mine = (entry, change) => {
        const id = String(change?.value?.metadata?.phone_number_id ?? '').trim();
        if (id) return keys.has(accountOfNumber(id).key);
        return keys.has(PRIMARY) && !wabaOwner.has(String(entry?.id ?? '').trim());
      };
      const entry = (Array.isArray(body?.entry) ? body.entry : []).map(e => {
        // Instagram y Messenger (entry[].messaging[]): la entrada es de una página o cuenta de Instagram (entry.id), que
        // es de UNA cuenta de Meta (la principal salvo que se haya dado de alta con otra): sólo si firmó ella.
        const messaging = Array.isArray(e?.messaging) ? e.messaging : [];
        const socialOk = keys.has(ownerOfSocial(e?.id));
        if (messaging.length && !socialOk) dropped += messaging.length;
        return {
          ...e,
          ...(messaging.length ? { messaging: socialOk ? messaging : [] } : {}),
          changes: (Array.isArray(e?.changes) ? e.changes : []).filter(change => {
            if (mine(e, change)) return true;
            dropped += 1;
            return false;
          }),
        };
      });
      return { body: { ...body, entry }, dropped, accounts: [...keys] };
    },
    // Para lo que es de UNA cuenta (suscribir la app, plantillas, salud): el adaptador de la cuenta de ese número.
    forNumber: id => pick(id),
    forAccount(key) {
      const a = byKey.get(String(key ?? ''));
      if (!a) throw fail(404, 'Esa cuenta de Meta no está declarada.');
      return guard(a);
    },
    accountOf: id => accountOfNumber(id).key,
    useSocialOwner(fn) {
      socialOwner = typeof fn === 'function' ? fn : null;
    },
    // Cada adaptador con el número por omisión de su cuenta: la puerta de salida se pone en todos (connectors.mjs).
    each: () => all.map(a => ({ adapter: a.adapter, defaultNumber: String(a.env.META_PHONE_NUMBER_ID || '').trim() })),
    accounts: () => all.map(view),
    invalidAccounts: () => invalid,
  };
}

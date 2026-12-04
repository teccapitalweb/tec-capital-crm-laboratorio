# Varias cuentas de Meta a la vez

**Estado:** **publicado en `main` el 4 dic 2026** (commit `aa9be2d`; sin esquema nuevo). Probado con un Meta de mentira de dos apps (`test/meta-varias-apps.test.mjs`) y, con Meta de verdad, en una copia aislada del CRM: una app real declarada como cuenta adicional (la principal de relleno) recibió un mensaje y respondió con sus propias llaves. En producción no hay ninguna cuenta adicional declarada todavía.

## Para qué

El CRM hablaba con **una sola app de Meta**: un token, una clave secreta y una cuenta de WhatsApp Business, en las variables `META_*`. La empresa tiene varias consultoras y **cada portafolio comercial verificado crea su propia app**. Con una sola app había que elegir: o el número de una consultora o el de otra; cambiar las variables para probar una desconectaba a la otra.

Ahora el CRM acepta **cuentas adicionales** que conviven con la de siempre. Cada número entra y sale con las llaves de **su** cuenta.

## Cómo se declara una cuenta adicional

En Railway → Variables del servicio del CRM. La clave es un nombre corto en minúsculas (letras y dígitos, empieza con letra), por ejemplo `bioterra`:

| Variable | Qué es | ¿Secreto? |
| --- | --- | --- |
| `META_ACCOUNTS` | Las claves de las cuentas adicionales, separadas por coma: `bioterra` o `bioterra,otra` | No |
| `META_BIOTERRA_ACCESS_TOKEN` | El token de **esa** app | **Sí** |
| `META_BIOTERRA_APP_SECRET` | La clave secreta de **esa** app | **Sí** |
| `META_BIOTERRA_VERIFY_TOKEN` | La palabra de verificación del webhook de esa app (la inventas tú) | Sí |
| `META_BIOTERRA_PHONE_NUMBER_ID` | El identificador del número de esa cuenta; varios separados por coma | No |
| `META_BIOTERRA_WABA_ID` | Identificador de su cuenta de WhatsApp Business (opcional: para «Recibir mensajes») | No |
| `META_BIOTERRA_APP_ID` | Identificador de la app (opcional) | No |
| `META_BIOTERRA_LABEL` | Nombre que se ve en Conectores (opcional), por ejemplo `Bioterra` | No |

Las variables `META_*` de siempre siguen siendo la **cuenta principal** y no cambian. La dirección del webhook es **la misma para todas las apps**: `…/api/webhooks/channel/meta`; cada app la registra con su propia palabra de verificación.

Después, en **Operación → Sistema → Conectores**, el bloque «Otras cuentas de Meta» muestra cada cuenta (lista o qué le falta), con **Probar** y **Recibir mensajes**; y el número se asigna a su marca en el formulario de siempre.

## Reglas (lo que no se negocia)

- **Una cuenta adicional jamás usa las llaves de la principal.** Lo que no declare, le falta: si no tiene token, sus envíos fallan con el motivo; nunca salen por otra app.
- **Cada número pertenece a una sola cuenta.** Un número repetido en dos cuentas se descarta de la segunda y Conectores lo dice.
- **Todo número que ninguna cuenta adicional declare es de la principal**, como hasta hoy.
- **Un webhook sólo trae novedades de los números de la app que lo firmó.** Si la app A manda algo que nombra un número de la app B, ese cambio se descarta (y se anota en el registro del servidor).
- **Los secretos sólo viven en Railway.** El estado que ve Conectores lleva nombres de variables y qué falta, nunca valores.
- La puerta única de salida (modo escucha del cambio de número) se aplica a todas las cuentas.

## Cómo está hecho

- `server/lib/meta-accounts.mjs`: `metaAccountSpecs(env)` lee las cuentas del entorno y `composeMeta({ env, make })` devuelve un adaptador con la **misma interfaz** que `metaChannel`, que reparte por el identificador del número: `send`, `typing`, `fetchMedia`, `ping`, `numberInfo`, `register`. `verifyWebhook` y `challenge` aceptan los de cualquier cuenta completa; `scopeWebhook` deja en la petición sólo lo de quien firmó. `forNumber(id)`, `forAccount(clave)`, `accountOf(id)`, `accounts()`.
- `server/connectors.mjs`: construye Meta con `composeMeta`; la puerta de salida se pone en el adaptador de cada cuenta; el archivo de un entrante se baja con la cuenta del número que lo recibió; el webhook pasa por `scopeWebhook` antes de leerse.
- `server/whatsapp.mjs`: el estado trae `accounts` y la cuenta de cada número; «Probar» pregunta la suscripción a la cuenta dueña del número; `POST /api/whatsapp/subscribe` acepta `account`.
- `public/connectors.js`: bloque «Otras cuentas de Meta» (sólo estado y dos botones).
- Con una sola cuenta el camino es el mismo de antes: sin `META_ACCOUNTS` nada cambia.

## Límites de esta primera versión

- **La cuenta principal es obligatoria**: «WhatsApp real activo» sigue dependiendo de las cuatro variables `META_*` de siempre.
- **Plantillas, salud de la cuenta y costos son todavía los de la cuenta principal.** Un número de una cuenta adicional conversa dentro de las 24 horas (texto, botones, archivos), pero aún no se administran sus plantillas desde el CRM, y los avisos de plantilla o de cuenta de una adicional se descartan. Es lo siguiente a construir cuando una consultora de otra cuenta necesite escribir fuera de las 24 horas.
- El CRM no comprueba contra Meta que un número sea de la cuenta que lo declara: si se declara mal, Meta rechaza el envío con su motivo.
- Falta probarlo con **dos apps reales de Meta a la vez en un mismo servidor** (se probó con un Meta de mentira de dos apps, que rechaza el token de una app en el número de la otra, y con una app real como cuenta adicional junto a una principal de relleno).

## Cuidados con Meta

Lo técnico no cambia las reglas de Meta: el nombre para mostrar de cada número debe corresponder a la empresa verificada del portafolio donde vive, cada app sólo usa los números de su propio portafolio, y los números de prueba sólo escriben a los teléfonos registrados. Nada de esto se usa para saltarse una restricción.

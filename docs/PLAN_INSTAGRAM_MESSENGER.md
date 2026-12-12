# Plan: Instagram y Facebook (Messenger) reales

Estado: **propuesta, sin construir** (11 dic 2026). El dueño lo pidió («Sí, ármalo») tras preguntar cómo se conecta el CRM con Instagram o Facebook. Hoy esos dos canales sólo existen simulados; el único real es WhatsApp ([PLAN_WHATSAPP_REAL.md](PLAN_WHATSAPP_REAL.md)). Este plan no autoriza conectar nada: cada paso con Meta lo decide el dueño.

## Qué se busca

Que un mensaje que alguien manda por **Instagram Direct** o al **Messenger de la página de Facebook** de una consultora entre a Conversaciones igual que uno de WhatsApp: con su cliente, su conversación, el distintivo de su canal y el mismo asistente (reglas, conocimiento aprobado, catálogo, «La IA siempre vende»). Y que lo que conteste el asistente o el equipo salga por ese mismo canal.

Fuera de este plan: publicaciones, comentarios, historias o anuncios (sólo mensajes directos); cobros dentro de Instagram o Messenger; difusiones y secuencias por esos canales (Meta no tiene plantillas ahí, ver «Reglas de Meta»).

## Reglas de Meta que mandan el diseño

Leídas en la documentación oficial de Meta el 11 dic 2026; antes de construir se vuelven a revisar, porque Meta las cambia.

- **Ventana de 24 horas.** La página o la cuenta de Instagram sólo puede escribirle a una persona dentro de las 24 horas siguientes a su último mensaje. Si la persona llegó por un anuncio «clic a Messenger» o «clic a Direct», la ventana puede durar hasta 7 días.
- **No hay plantillas** como en WhatsApp. Pasada la ventana, lo único que se permite es la etiqueta **Human Agent**: una **persona** del equipo contesta hasta 7 días después del último mensaje del cliente, para atender su duda. Nunca un mensaje automático ni una promoción. Messenger tiene otras etiquetas (por ejemplo, avisos de una compra), pero casi ninguna existe en Instagram; no se usan en este plan.
- **Permisos de la app.** La app de Meta del CRM necesita los permisos de mensajes de la página (`pages_messaging` y los de leer y administrar la página) y de Instagram (`instagram_manage_messages` y `instagram_basic`), más la función **Human Agent**. Para que escriba cualquier persona, Meta tiene que **aprobarlos en su revisión de la app** (App Review: se explica el uso y se manda un video del CRM contestando). Mientras no los apruebe, la app está en **modo desarrollo** y sólo funcionan las cuentas que tienen un rol en la app: sirve para probar con teléfonos propios.
- **Lo que pide cada consultora:** su **página de Facebook** y su cuenta de **Instagram profesional ligada a esa página**, con «Permitir acceso a mensajes» encendido en la app de Instagram, las dos dentro del portafolio de Meta donde vive la app del CRM. La verificación del negocio en ese portafolio hace falta para los permisos avanzados.
- **Costo:** Meta no cobra por los mensajes de Instagram ni de Messenger dentro de la ventana (a diferencia de WhatsApp).
- **Si otra herramienta ya contesta** el Instagram o el Messenger de la marca (por ejemplo, un chatbot de otra empresa), hay que decidir quién contesta: dos herramientas contestando a la vez confunden al cliente.

## Lo que ya existe y se reutiliza

Revisado en el código el 11 dic 2026:

- El canal ya es un dato de cada conversación: `conversations.channel` acepta `whatsapp`, `instagram` y `facebook`, y la bandeja, las cifras, las campañas y el simulador ya los distinguen, con su distintivo.
- La dirección de avisos de Meta (`/api/webhooks/channel/meta`), su firma, la bandeja duradera de avisos (`webhook_inbox`, con reintentos) y la cola de envíos son genéricas: sirven para los tres.
- `identity_keys.kind` se dejó abierto «para que otros canales añadan sus tipos»: una persona de Instagram o de Messenger cabe como una llave nueva, sin teléfono (como ya pasa con el identificador de usuario de WhatsApp).
- Un contacto no necesita teléfono.
- El asistente no depende del canal: arma la respuesta igual para los tres.
- Conectores ya lista lo que la consultora debe entregar (ID de la página y de la cuenta de Instagram), aunque nada lo usa todavía.

## Lo que hay que construir

1. **Recibir.** Hoy el CRM sólo lee los avisos con la forma de WhatsApp (`entry[].changes[]`); los de Messenger e Instagram llegan como `entry[].messaging[]` y se perderían sin decir nada. Se añade su lectura en `server/connectors.mjs` (`parseWebhook`), y el filtro por cuenta (`scopeWebhook`, `server/lib/meta-accounts.mjs`) aprende a reconocer páginas y cuentas de Instagram además de números. Cada mensaje entra a la misma bandeja duradera.
2. **Páginas y cuentas por marca.** Una tabla nueva, como la de números de WhatsApp: qué página de Facebook o cuenta de Instagram es de qué marca, si atiende un curso o toda la marca, y si está encendida (migración con nombre `meta-pages/0001-pages`). En **Operación → Conectores**, un panel «Facebook e Instagram» junto al de WhatsApp para asignarlas, pausarlas y ver su estado.
3. **Quién escribe.** La persona se reconoce por el identificador que da Meta para esa página o esa cuenta de Instagram (llaves `fb_psid` e `ig_igsid` en `identity_keys`). Se guarda su nombre o usuario de Instagram si Meta lo da; nunca se inventa un teléfono. La conversación se marca con su canal real (`instagram` o `facebook`) y con la página o cuenta que la atiende, igual que una de WhatsApp lleva su número.
4. **Contestar.** La salida a Messenger e Instagram (`POST /{id}/messages` de la API de Meta) junto a la de WhatsApp, con su propia forma: los botones del asistente salen como **respuestas rápidas**, el carrusel de cursos como **plantilla de tarjetas**, el flyer como imagen y la cita de un mensaje como respuesta a ese mensaje. Lo que un canal no acepta (por ejemplo, un PDF donde no se pueda) cae a texto con su enlace. La puerta única de envíos ([PLAN_PUERTA_DE_ENVIOS.md](PLAN_PUERTA_DE_ENVIOS.md)) también los revisa (la baja de promociones vale igual).
5. **La ventana, por canal.** Hoy la ventana de 24 horas sólo mira WhatsApp (`server/channel.mjs`, `windowOf`). Se vuelve consciente del canal: 24 horas, hasta 7 días si llegó por anuncio, y **sólo para una persona del equipo** la extensión de Human Agent (el chat lo dice: «Puedes contestarle hasta el …, sólo tú, no el asistente»). El asistente, los mensajes programados y los recordatorios nunca escriben fuera de la ventana.
6. **Lo que no aplica, apagado con su motivo.** Difusiones, secuencias, reactivación y «Enviar plantilla» no se ofrecen en conversaciones de Instagram o Messenger; el chat y esas pantallas dicen por qué («Instagram no permite escribir después de 24 horas»), para que nadie lo intente.

Sin cambios: el asistente, el conocimiento, el catálogo, «Qué toca ahora», los avisos de venta caliente y el cierre de venta. Lo que el cliente pague sigue pasando por la imagen «Datos de pago» y el comprobante.

## Orden de trabajo

1. **Construir y probar con un Meta de mentira** (como se hizo con WhatsApp): recibir, contestar, ventana por canal, panel en Conectores. Pruebas automáticas y en el navegador. Sin tocar nada de Meta.
2. **Conectar una marca en modo desarrollo:** la página y el Instagram de GlobalVet, con la app sin aprobar todavía, y probar escribiendo desde cuentas que tengan rol en la app (teléfonos propios). Se publica en `main` sólo con el «Sí, publícalo» del dueño, apagado por omisión.
3. **Revisión de Meta (App Review):** con eso funcionando, se piden los permisos y Human Agent, con un video del CRM contestando. Meta tarda unos días y puede pedir cambios.
4. **Abrirlo a todos** en GlobalVet al aprobarse, y después marca por marca.

## Paso 1 construido con un Meta de mentira (11 dic 2026)

**Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `b927245`, esquema `41+59.ec7ea84d`; Railway en SUCCESS, la migración aplicada, `/api/health` ok, `/api/social` 401 y el paquete servido trae el bloque). Antes se construyó en la rama `feat/instagram-messenger` (el dueño dijo «Sí, empieza»). Nada habla con Meta de verdad
todavía y nada cambia para WhatsApp.

- **Migración con nombre `social/0001-accounts`** (después de `lifecycle/0001`): tabla `social_accounts` (la página de
  Facebook o la cuenta de Instagram, su canal, la página que la respalda, la marca, el curso o «toda la marca», si está
  encendida) y dos columnas de `conversations`: `social_account` y `social_peer` (el PSID o IGSID de la persona; nunca un
  teléfono). No se reutilizan `wa_numbers` ni `wa_number`, que usan muchos módulos sólo de WhatsApp.
- **Entrada:** `metaSocialEvents` en `server/connectors.mjs` traduce `object: 'page' | 'instagram'` con
  `entry[].messaging[]` al entrante de siempre (sin ecos, entregas, lecturas ni mensajes borrados; con anuncio, botón y
  mensaje citado). Llega por el mismo webhook firmado de WhatsApp y su bandeja duradera; `processInboxRow` lo pasa al
  módulo nuevo `server/modules/social/`. Con varias cuentas de Meta, sólo se atiende si firmó la cuenta principal
  (`scopeWebhook`).
- **Cliente y conversación:** la persona se reconoce por la llave `fb_psid` o `ig_igsid` (ámbito: la cuenta) en
  `identity_keys`; nace como «Messenger ··1234» o «Instagram ··1234». La conversación lleva el canal real (`facebook` o
  `instagram`), entra al CRM y a «Qué toca ahora» como cualquier otra, y el asistente contesta con el mismo motor. Una
  cuenta de «toda la marca» pregunta el curso igual que un número de WhatsApp. Una imagen (posible comprobante) se baja
  sólo de los servidores de Meta, hasta 4 MB, PNG o JPEG, y entra a la cola de comprobantes.
- **Salida:** `POST /{page-id}/messages` con el token de la página (se pide con el del usuario del sistema y vive sólo en
  memoria), texto y hasta 13 respuestas rápidas en lugar de botones. Las listas y el carrusel salen como su texto
  numerado. Una **imagen** (flyer, «Datos de pago» o archivo del chat) sale primero como mensaje aparte
  (`attachment.type: image` con `payload.url`) y después el texto con sus respuestas rápidas: Instagram y Messenger
  bajan la imagen de una dirección, así que el CRM abre `GET /social-media/<ficha>` (ruta pública del módulo): ficha al
  azar de 32 caracteres, en memoria, de un solo archivo y 15 minutos, sólo PNG o JPEG de hasta 8 MB, con la dirección de
  `APP_ORIGIN` (https en producción). Un archivo del chat que no cabe (PDF, WEBP, sin `APP_ORIGIN`) queda «no
  entregado» con su motivo, sin mandar el texto solo; un flyer que no cabe se omite y sale la ficha en texto. Si la
  imagen salió y el texto no, el motivo lo dice (reintentar vuelve a mandar la imagen).
- **Entregado y leído:** `metaSocialEvents` traduce `delivery` (Messenger: `mids` y `watermark`) y `read` (Messenger:
  `watermark`; Instagram, aviso `messaging_seen`: `mid`) a `social.receipt`; el módulo marca, en la conversación de esa
  persona y esa cuenta, el mensaje con ese id y los anteriores, o todo lo enviado hasta la marca de tiempo, con
  `channel.applyStatus` (nunca retrocede). Instagram no tiene aviso de entregado. En la bitácora de conectores el
  identificador de la persona queda enmascarado y el id del aviso es una huella. Hay que suscribir la página a
  `message_deliveries` y `message_reads`, y la cuenta de Instagram a `messaging_seen`.
- **Ventana** (`server/channel.mjs`): 24 horas desde el último mensaje de la persona (7 días si llegó por un anuncio).
  Pasadas las 24 horas, sólo una **persona del equipo** puede escribir, hasta 7 días, y sale con la etiqueta
  `HUMAN_AGENT`; un mensaje automático fuera de la ventana queda «no entregado» con su motivo, y pasados 7 días el chat
  ya no deja escribir. Una plantilla de WhatsApp no se puede mandar por aquí.
- **Rutas:** `GET /api/social` (cuentas de las marcas propias; nunca el token) y `PUT /api/social/accounts/:id` (sólo
  administración, con revisión).
- **Prueba:** `test/social.test.mjs` con un Meta de mentira (traducción del aviso, alta de cuentas, Messenger e
  Instagram de punta a punta, duplicados, eco, imagen, `HUMAN_AGENT` y el cierre a los 7 días). Batería completa
  979 de 979.

**Pantalla (11 dic 2026, maqueta aprobada por el dueño):** Operación → Sistema → Conectores, bloque «Facebook e
Instagram · Meta» debajo de WhatsApp real (`socPanel` en `public/connectors.js`, estilos `.soc-*` en
`public/operations.css`): estado y lo que falta en Railway (sólo nombres de variables), el webhook y sus campos, la
lista de páginas y cuentas con su distintivo de canal, «Editar» y «Pausar/Reanudar», y el formulario con el canal en
dos tarjetas (Instagram pide además su identificador). Guardar una edición conserva la pausa. Probado en
`test/ui/social.spec.mjs` (computadora y celular, con la revisión de diseño) y a mano en un CRM local, también en modo
noche. No hay «Probar conexión»: no existe todavía para Facebook e Instagram.

**Imágenes y avisos (11 dic 2026):** **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `1d5405e`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/api/social` 401, el webhook sin firma 401 y `/social-media/<ficha inventada>` 404 desde el módulo; ninguna página dada de alta en producción, así que nada cambia todavía). lo de «Salida» y «Entregado y
leído» de arriba, con las reglas tomadas de la documentación de Meta (envío de mensajes de Messenger e Instagram,
`message_deliveries`, `message_reads` y `messaging_seen`). Probado con el Meta de mentira en `test/social.test.mjs`: el
Meta de mentira baja la imagen de la dirección antes de aceptarla, la ficha alterada no abre nada, un PDF no sale,
entregado por id, leído por marca de tiempo, leído de Instagram por id y un aviso repetido no se aplica dos veces.
Batería completa 979 de 979. Sin pantalla nueva: las palomitas del chat ya existían.

**Falta, en este orden:** (1) ~~imágenes y avisos de entregado y leído~~ (hecho, arriba); (2) el primer mensaje real con la página de GlobalVet en modo de desarrollo (sólo personas con rol en la app), cuando
la empresa entregue lo de la lista; (3) la revisión de la app (App Review) para abrirlo a todos.

## Páginas de una cuenta de Meta adicional (12 dic 2026)

La página de Facebook y el Instagram de Bioterra viven en el portafolio verificado de Bioterra, con su propia app de
Meta («CRM TECCAPITAL GROUP»), que el CRM ya conoce como **cuenta adicional** `bioterra` (`META_ACCOUNTS`,
[PLAN_VARIAS_CUENTAS_META.md](PLAN_VARIAS_CUENTAS_META.md)). Hasta hoy Facebook e Instagram sólo funcionaban con la
cuenta principal: un aviso de una página firmado por otra app se descartaba y el token de la página se pedía siempre con
`META_ACCESS_TOKEN`.

Ahora cada página o cuenta de Instagram se da de alta con **su cuenta de Meta** (columna
`social_accounts.meta_account`, migración con nombre `social/0002-meta-account`, esquema `41+60.ad3ba097`; las que ya
existían quedan en `principal`, como antes):

- **Entra** sólo lo que firmó la app de esa cuenta: `scopeWebhook` (`server/lib/meta-accounts.mjs`) pregunta al módulo
  de quién es la página (`useSocialOwner`) y descarta lo demás. Una página sin dar de alta sigue siendo de la principal.
- **Sale** con el token de esa cuenta: el permiso de la página se pide con `META_<CLAVE>_ACCESS_TOKEN` y se guarda en
  memoria por cuenta y página. Nunca se usa el token de otra cuenta.
- **Pantalla:** en Conectores → «Facebook e Instagram · Meta», con más de una cuenta declarada aparece «Cuenta de Meta
  (la app que tiene esta página)»; cada fila dice su cuenta cuando no es la principal. Con una sola cuenta la pantalla
  no cambia. `GET /api/social` trae `metaAccounts` (clave, nombre y si tiene sus llaves; nunca las llaves).

Probado con un Meta de mentira de dos apps (`test/social-cuenta-adicional.test.mjs`): la página de Bioterra firmada por
la principal no entra, firmada por Bioterra entra y contesta con el token de Bioterra, su Instagram igual, la página de
la principal no la firma Bioterra, y al pasar una página de cuenta cambia quién puede firmarla. Servidor 998 de 998 y
la prueba de navegador de la pantalla, en computadora y celular. **Publicado en `main` el 12 dic 2026** con el «Sí, publícalo» del dueño (commit `044fa7c`). **Sin probar contra Meta de verdad.**

**Falta, del lado de Meta (lo hace el dueño):** en la app de Bioterra, los permisos de páginas e Instagram
(`pages_messaging`, `instagram_basic`, `instagram_manage_messages`…); asignar la página y el Instagram de Bioterra al
usuario del sistema y volver a generar su token (en Railway, `META_BIOTERRA_ACCESS_TOKEN`); suscribir los campos del
webhook (página: `messages`, `message_deliveries`, `message_reads`; Instagram: `messages`, `messaging_seen`). Después,
dar de alta la página en Conectores con la cuenta «Bioterra» y probar con perfiles que tengan rol en la app; para
abrirlo a todos, la revisión de la app (App Review).

## Lo que hace falta del dueño

- Confirmar que GlobalVet tiene página de Facebook e Instagram **profesional**, ligados entre sí, y en qué portafolio de Meta están.
- Que estén en el mismo portafolio que la app del CRM que está en uso, o decidir con cuál app se hace (con el máximo cuidado de siempre en Meta: nada de pruebas a ciegas).
- Decir si hoy otra herramienta contesta el Instagram o el Messenger de GlobalVet.
- Dar el «sí» para empezar a construir el paso 1.

## Fuentes

- Política de Messenger y de la API de mensajes de Instagram: <https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy>
- Enviar mensajes por Messenger (ventana y etiquetas): <https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages>
- Referencia de la API de envío: <https://developers.facebook.com/docs/messenger-platform/reference/send-api/>
- Plataforma de Instagram: <https://developers.facebook.com/documentation/instagram-platform/overview>

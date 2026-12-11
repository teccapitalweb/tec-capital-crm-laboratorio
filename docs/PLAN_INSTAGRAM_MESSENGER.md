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

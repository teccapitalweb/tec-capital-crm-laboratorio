# Activar WhatsApp real con el número de prueba de Meta (guía paso a paso)

Qué hace y sus límites: [PLAN_WHATSAPP_REAL.md](PLAN_WHATSAPP_REAL.md). Esta guía deja funcionando el **número de prueba gratuito** de Meta: sirve para escribir desde hasta cinco teléfonos tuyos y ver todo el recorrido. Para clientes reales hace falta después la empresa verificada y un número propio ([CONECTORES.md](CONECTORES.md)).

**Reglas:** el token y el secreto se escriben **sólo en Railway**. No se pegan en chats, capturas ni en Git. Si uno se expone, se genera otro en Meta.

## Qué vas a necesitar (son cinco datos)

| Dato | Dónde se obtiene | Variable en Railway |
| --- | --- | --- |
| Token de acceso | Meta → tu app → WhatsApp → Configuración de la API | `META_ACCESS_TOKEN` |
| Identificador del número de teléfono | Misma pantalla (son dígitos; **no** es el teléfono) | `META_PHONE_NUMBER_ID` |
| Clave secreta de la app | Meta → tu app → Configuración de la app → Básica | `META_APP_SECRET` |
| Token de verificación | Lo inventas tú: una palabra larga sin espacios | `META_VERIFY_TOKEN` |
| Encendido | — | `CHANNEL_CONNECTOR` = `meta` |
| Identificador de la cuenta de WhatsApp Business (para las plantillas) | Meta → tu app → WhatsApp → Configuración de la API | `META_WABA_ID` |

## Paso 1 · Crear la app en Meta

1. Entra a <https://developers.facebook.com> con tu Facebook y acepta ser desarrollador.
2. **Mis apps → Crear app.** Elige el caso de uso de **WhatsApp** (o tipo «Empresa») y asóciala a tu portafolio comercial.
3. En el panel de la app, abre **WhatsApp → Configuración de la API**. Meta crea sola una cuenta de prueba y un **número de prueba**.
4. En «Para», agrega tu teléfono (y hasta cuatro más). A cada uno le llega un código por WhatsApp para confirmarlo.

## Paso 2 · Poner las variables en Railway

En Railway → el servicio del CRM → **Variables**, crea **una variable por dato** (una por renglón, sin pegar dos juntas):

- `META_ACCESS_TOKEN`: el token que muestra «Configuración de la API».
- `META_PHONE_NUMBER_ID`: el «Identificador del número de teléfono».
- `META_APP_SECRET`: la «Clave secreta de la app» (Configuración de la app → Básica → Mostrar).
- `META_VERIFY_TOKEN`: la palabra que inventaste.
- `CHANNEL_CONNECTOR`: `meta`.

Comprueba también que `APP_ORIGIN` sea la dirección pública del CRM (`https://crm-laboratorio-production.up.railway.app`): con ella se arma el enlace de pago que recibe la persona.

Railway vuelve a desplegar solo. Espera a que termine.

## Paso 3 · Comprobar en el CRM

**Operación → Sistema → Conectores → «WhatsApp real · Meta»**:

1. Debe decir **Activo**. Si dice «Faltan datos», la pantalla lista qué variable falta.
2. Pulsa **Probar conexión con Meta**. Si responde con el número y su nombre, el token y el identificador están bien. Si no, el mensaje dice qué pasa (token vencido, identificador equivocado, permiso faltante).
3. En «Asignar un número a una marca», el identificador ya viene escrito: elige la **marca** (por ejemplo GlobalVet) y, si quieres, el curso con el que empieza la conversación. **Asignar número.**

## Paso 4 · Registrar el webhook en Meta

En Meta → tu app → **WhatsApp → Configuración → Webhook**:

1. **URL de devolución de llamada:** la que muestra el CRM en esa misma tarjeta (`https://…/api/webhooks/channel/meta`).
2. **Token de verificación:** la palabra que pusiste en `META_VERIFY_TOKEN`.
3. **Verificar y guardar.** Si falla, casi siempre es que Railway no terminó de desplegar o que la palabra no coincide.
4. En los campos del webhook, **suscríbete a `messages`**.

## Paso 4b · Publicar la app de Meta

Meta avisa en la pantalla del webhook: mientras la app esté **sin publicar**, sólo entrega los webhooks de prueba de su panel; tus mensajes reales no llegan al CRM. Para comprobar el camino antes de publicar, en la fila **messages** pulsa **Probar → Enviar al servidor**: en Conectores → «Últimos eventos recibidos» debe aparecer «ignorado: el número 123456123 no tiene una marca asignada» (es un número de ejemplo).

1. En Meta → tu app → **Publicar**. Lo único que pide es la **URL de la política de privacidad**.
2. Pulsa **Ir a la configuración de la app** y pega `https://<tu-dominio>/privacidad` (la página del CRM, [PLAN_AVISO_PRIVACIDAD.md](PLAN_AVISO_PRIVACIDAD.md)) o la del sitio de la empresa. Guarda.
3. Vuelve a **Publicar** y pulsa el botón **Publicar**.

## Paso 4c · Suscribir la app a los avisos de la cuenta

Verificar el webhook y publicar la app **no basta**: Meta sólo entrega los mensajes reales de una cuenta de WhatsApp Business a las apps suscritas a ella. Sin ese paso los mensajes aparecen en el panel de Meta («Revisa los webhooks de prueba») pero nunca llegan al CRM.

1. Hace falta `META_WABA_ID` en Railway.
2. En el CRM → Conectores → «WhatsApp real · Meta», pulsa **Recibir mensajes reales**. El CRM suscribe la app con el token del entorno.
3. **Probar conexión con Meta** debe decir «Meta entrega los mensajes reales a: (nombre de tu app)».

## Paso 5 · Probar

1. Desde un teléfono de la lista «Para», escribe por WhatsApp al número de prueba: «Hola, ¿cuánto cuesta?».
2. En el CRM, **Conversaciones**: aparece la conversación con tu número y la etiqueta «número real».
3. En tu WhatsApp llega la respuesta del asistente. Prueba «¿Qué temas incluye?» y «Quiero inscribirme».
4. Con la venta de prueba encendida en la marca, te llega el enlace de pago: se abre sin pedir perfil, eliges la tarjeta de prueba que aprueba y la confirmación te llega por WhatsApp.
5. Contesta desde el CRM como asesor: el mensaje te llega al teléfono y sus marcas pasan a entregado y leído.

## Paso 6 · Plantillas (para escribir después de 24 horas)

Detalle: [PLAN_PLANTILLAS_WHATSAPP.md](PLAN_PLANTILLAS_WHATSAPP.md). Hace falta `META_WABA_ID` en Railway.

1. En **Conectores → Plantillas de WhatsApp**, pulsa **Sincronizar con Meta**. Aparece `hello_world`, la plantilla de ejemplo del número de prueba: elige la marca y **Usar en el CRM**. Sirve para probar de inmediato.
2. Escribe la tuya en **Nueva plantilla**, por ejemplo un aviso: «Hola {{nombre}}, tenemos una novedad sobre tu inscripción en {{curso}}. Responde a este mensaje para verla.». Elige «El CRM, como aviso automático» y **Guardar borrador**.
3. **Enviar a aprobación.** Meta suele responder en minutos; vuelve a **Sincronizar con Meta** para ver si quedó «Aprobada» o el motivo del rechazo.
4. Para probarla hay que tener una conversación con más de 24 horas sin mensaje de la persona: en el chat aparece **Enviar plantilla**.

## Paso 7 · Un número para toda la consultora (opcional)

Detalle: [PLAN_NUMERO_POR_CONSULTORA.md](PLAN_NUMERO_POR_CONSULTORA.md).

1. En **Conectores → WhatsApp real · Meta**, pulsa **Editar** en el número y elige **Qué cursos atiende: Todos los cursos de la marca**. Guarda.
2. Desde un teléfono de la lista «Para», escribe «Hola»: el asistente pregunta sobre qué curso y manda la lista. Responde con el número o el nombre.
3. Prueba «¿y el de (otro curso) cuánto cuesta?»: contesta de ese curso y la conversación pasa a él.
4. Cuando haya anuncios reales, cada anuncio por el que llegue alguien aparece en **Anuncios por los que han llegado personas**: asígnale su curso una vez.

## Si algo falla

| Lo que ves | Qué significa | Qué hacer |
| --- | --- | --- |
| «El token de Meta venció o no es válido» | El token temporal dura 24 horas | Genera otro en «Configuración de la API» y cámbialo en Railway; para dejarlo fijo, crea un token permanente (abajo) |
| «Meta no encuentra ese número» | `META_PHONE_NUMBER_ID` no es el identificador | Copia el «Identificador del número de teléfono», no el teléfono |
| «No parece un token de Meta» | La variable tiene espacios u otra variable pegada | Deja sólo el token en `META_ACCESS_TOKEN` |
| «No está en la lista de destinatarios permitidos» | El número de prueba sólo escribe a teléfonos confirmados | Agrégalo en «Para» |
| Escribes y no aparece nada en el CRM, ni en «Últimos eventos recibidos» | La app no está publicada o no está suscrita a los avisos de la cuenta | Pasos 4b y 4c: publicar la app y pulsar «Recibir mensajes reales» |
| Aparece en «Últimos eventos recibidos» como «ignorado» | El número no tiene marca asignada o está en pausa | Paso 3 |
| En el chat aparece «[Mensaje de WhatsApp que llegó sin contenido…]» (o, en una versión anterior al 8 dic 2026, el evento dice «ignorado: tipo de mensaje «unsupported»» y no aparece nada) | Meta recibió el mensaje de la persona pero no pasó su contenido al CRM (un tipo que su API no admite); el motivo que dio Meta queda en «Últimos eventos recibidos» | Pídele que lo escriba como texto normal; el asistente ya se lo pide solo. Si pasa con un simple «Hola», anota el código que aparece en el evento: es el dato para preguntarle a Meta |
| «Pasaron más de 24 horas…» | Regla de WhatsApp | Usa «Enviar plantilla» en el chat (hace falta una plantilla aprobada), o espera a que la persona escriba |
| «Al token de Meta le falta permiso…» seguido de «Meta dice (código …)» | Es un error de permiso; el final de la frase es lo que respondió Meta | Si dice `API access blocked`, el bloqueo es de Meta sobre la app o la cuenta y un token nuevo no lo arregla: revisa los avisos del panel de la app y el estado de la cuenta del negocio. En otro caso, revisa los permisos y los activos del usuario del sistema |
| Mensaje «No entregado» en el chat | Meta lo rechazó; el motivo queda en el historial de entrega del mensaje | Corrige y pulsa reintentar |
| «Meta bloqueó la cuenta de WhatsApp Business» (código 131031) en un mensaje «No entregado», aunque los entrantes sí llegan | Desde finales de 2026 Meta restringe toda cuenta de WhatsApp **nueva** hasta que el negocio esté **verificado**: en WhatsApp Manager la cuenta dice «Cuenta restringida · Antes de poder enviar mensajes, tendrás que verificar tu negocio» | Centro de seguridad del portafolio → «Verificación de la empresa» → Iniciar. Persona física: tipo «No registrada aún», nombre y domicilio fiscal exactos de la constancia del SAT, comprobación por dominio verificado (metaetiqueta en el `<head>` de la página de inicio) o por teléfono con un recibo que traiga nombre y número; Meta responde en unos dos días hábiles. Mientras tanto el CRM recibe pero no puede contestar |
| «Probar conexión» dice que todo funciona y Meta muestra el evento en «Revisa los webhooks de prueba», pero el mensaje no aparece en el CRM | El CRM rechazó el webhook con 401 «Firma del webhook no válida»: `META_APP_SECRET` no es la clave secreta de **esa** app (pasa al cambiar de app y copiar mal) | Configuración de la app → Básica → «Clave secreta de la app» → Mostrar, y pégala de nuevo en Railway; tras el despliegue, otro «Hola» de prueba |
| «Otra empresa ya ha verificado el dominio» al verificar el dominio | Un dominio sólo puede estar verificado en un portafolio | Quitarlo del portafolio que lo tenga (Dominios → Suprimir) y volver a verificar; si el primer intento devolvió ese error y poco después la ficha muestra «Socios / Activos conectados» sin el botón «Verificar dominio», ya quedó verificado |
| El Centro de seguridad del portafolio sugiere «quitar usuarios sin passkey» o «con correo público» | Son recomendaciones genéricas; los botones **quitan administradores** | No tocarlos: quitarían a las personas reales del portafolio y no tienen que ver con la restricción de WhatsApp |

## Token permanente (para que no venza cada día)

En <https://business.facebook.com> → **Configuración del negocio → Usuarios → Usuarios del sistema**: crea un usuario del sistema (administrador), asígnale la app y la cuenta de WhatsApp, y **genera un token** con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`, sin caducidad. Sustituye `META_ACCESS_TOKEN` en Railway.

## Otra app de Meta a la vez (una segunda cuenta)

Si otra consultora tiene su propia app de Meta (otro portafolio verificado), no hace falta desconectar la de siempre: se declara como **cuenta adicional**. Detalle y reglas: [PLAN_VARIAS_CUENTAS_META.md](PLAN_VARIAS_CUENTAS_META.md).

1. En Railway → Variables, añade (con `bioterra` como ejemplo de clave): `META_ACCOUNTS` = `bioterra`, y **sus** datos en `META_BIOTERRA_ACCESS_TOKEN`, `META_BIOTERRA_APP_SECRET`, `META_BIOTERRA_VERIFY_TOKEN` y `META_BIOTERRA_PHONE_NUMBER_ID`. Opcionales: `META_BIOTERRA_WABA_ID` y `META_BIOTERRA_LABEL`. Las variables `META_*` de siempre no se tocan.
2. En la app de Meta de esa consultora, registra el webhook con **la misma dirección** de siempre y la palabra que pusiste en `META_BIOTERRA_VERIFY_TOKEN`; suscribe el campo `messages`.
3. En Conectores aparece «Otras cuentas de Meta» con la cuenta en **Lista**. Pulsa **Probar** y, si tiene su identificador de cuenta de WhatsApp Business, **Recibir mensajes**.
4. Asigna su número a su marca en «Asignar un número a una marca».

Si la cuenta dice «Faltan datos», la pantalla lista las variables que faltan. Una cuenta adicional nunca usa el token de la principal: si le falta el suyo, sus mensajes no salen y el chat dice por qué.

## Volver atrás

Cambia `CHANNEL_CONNECTOR` a `simulated` (o bórrala) en Railway. Deja de entrar y de salir todo lo real (lo que escriban en ese tiempo no entra al CRM); las conversaciones reales quedan guardadas y sus mensajes nuevos fallan con el motivo «WhatsApp real está apagado». Para pausar un solo número: Conectores → **Pausar**.

## Pasar a clientes reales (después)

1. Verificar la empresa en el Business Manager de la consultora.
2. Agregar un número propio (que deje de usarse en la app de WhatsApp del celular) y aprobar su nombre para mostrar.
3. Poner un método de pago en la cuenta de WhatsApp Business.
4. Asignar ese número a su marca en Conectores.
5. Enviar a aprobación las plantillas de esa marca (paso 6).

# Aviso de venta caliente

**Estado:** publicado en `main` el 9 dic 2026 (commit `8966dac`) con el «Sí, publicar» del dueño; falta verlo en WhatsApp real. Sin esquema nuevo ni pantalla nueva.

## Por qué

En la prueba de GlobalVet con teléfonos propios (9 dic 2026), el dueño escribió «¿tendrá algún descuento? siento que está
caro» y el asistente contestó bien, pero cerró con «escribe «asesor» y le aviso». Su observación: es dejarle el trabajo al
cliente justo cuando duda, que es cuando más vale que entre una persona. Pidió que el CRM avise a los vendedores para que
entren a supervisar y cerrar la venta.

## Qué hace

1. Cuando el cliente **duda**, el asistente sigue contestando como siempre y, además, a la persona del equipo le llega un
   **aviso** (la campanita de Operación → Avisos y, si tiene la app instalada, el aviso en el celular por el mismo camino de
   siempre, `server/push.mjs`). Los tres momentos:
   - «está caro», «¿hay descuento?» (intención `objection`): «Rosa dice que está caro · entra a cerrar la venta · curso»;
   - «no puedo a esa hora» (`objection` de horario): «… no puede en ese horario · entra a ayudarle»;
   - «lo pienso», «lo consulto» (`later` con `THINKING`): «… lo está pensando · entra a cerrar la venta».
2. **A quién:** primero a quien ya atiende el chat; si nadie, a las personas de reparto de la marca (Operación →
   Configuración); si no hay, a quienes tienen la marca asignada; si tampoco, a administración. Sólo personas activas y
   «disponibles».
3. **Cuándo no:** fuera del horario de la marca, sin nadie disponible, en «Probar respuesta» y por clientes de la jornada
   simulada. Con `HOT_LEAD_ALERTS=0` en Railway se apaga todo sin publicar.
4. **Un aviso por conversación, motivo y día** (`event_key` `hot:<chat>:<motivo>:<día>`): repetir «está caro» no llena de
   avisos.
5. **Lo que lee el cliente:** cuando sí hay a quién avisar, «está caro» ya no pide escribir «asesor»: dice «ya le avisé a
   una persona del equipo para que revise las opciones contigo; te escribe por aquí en cuanto pueda». Lo mismo en «no puedo
   a esa hora». En «lo pienso» el texto no cambia (sin presión). Sin nadie a quien avisar, el texto es el de antes.
6. **El chat no pasa a la cola:** el asistente sigue atendiendo; la persona decide si lo toma.

En modo «Sugerir» o con las respuestas apagadas no se promete el aviso (la persona ya está viendo el chat).

## Segunda parte: a la vista del vendedor (9 dic 2026)

**Publicada en `main` el 9 dic 2026** (commit `9bab593`, esquema `41+55.3c82e131`); falta verla con un cliente real.

Al verlo en producción, el dueño preguntó si era ideal que el aviso estuviera en Operación → Atención → Mis avisos: no lo
es (escondido y revuelto con los resúmenes diarios). Con la maqueta aprobada («Sí, constrúyelo»), ahora además:

1. **«Qué toca ahora» (Conversaciones):** motivo nuevo `hot`, chip **«Dudando»**, hasta arriba después de comprobantes y
   accesos: «Dice que está caro» / «No puede en ese horario» / «Lo está pensando», con borde naranja y «Entrar a cerrar la
   venta»; la misma razón como franja en el chat. Se quita sola cuando alguien del equipo le escribe, cuando hay un pedido
   vivo o a las 24 horas. Se lee del último aviso `hot` de la conversación (índice nuevo
   `notifications_by_conversation`, migración con nombre `que-toca/0001-hot-index`).
2. **Recuadro emergente:** en cualquier pantalla del CRM, abajo a la derecha, con un sonido corto: «Rosa dice que está
   caro · curso», con «Abrir chat» y «Luego» (se cierra solo al minuto; como mucho tres a la vez). El reloj del módulo
   `server/modules/aviso-caliente/` anuncia cada aviso nuevo como `hot_lead.alert` por el WebSocket (sólo al equipo que
   puede ver la conversación; el navegador sólo lo muestra a la persona a quien va) y lo pinta `public/kit/hot-alert.js`.

La flamita de «Mis avisos» salió como campanita en producción sólo porque esa pestaña estaba abierta desde antes de
publicar; al recargar sale bien.

## Dónde vive

- `server/operations.mjs`: `hotRecipients(c)` (a quién, con horario y disponibilidad) y `alertHot(c, motivo, nombre)` (crea
  el aviso con `notify`, tipo `hot`).
- `server/replies.mjs`: el plan marca `out.hot` en las tres ramas; `hotWill()` decide el texto; al enviar, si no pasó a
  una persona, llama `operations.alertHot`.
- `server/reply-copy.mjs`: `objection` y `timeObjection` con `ctx.alerted`.
- `public/operations.js`: icono `flame` para el aviso.
- `server/modules/que-toca/module.mjs` y `public/que-toca.js`: el motivo «Dudando».
- `server/modules/aviso-caliente/module.mjs`, `public/kit/hot-alert.js` (arranca en `public/kit/boot.js`) y la sección final de `public/tinta-atencion.css`: el recuadro emergente.

## Pruebas

`test/aviso-venta-caliente.test.mjs`: el aviso llega a administración con el texto y el chat; el cliente lee «ya le
avisé»; no se duplica el mismo día; «lo pienso» avisa sin cambiar el texto; sin nadie disponible o fuera de horario, el texto
de siempre y ningún aviso; «Probar respuesta» no avisa; el aviso llega en vivo una sola vez; «Qué toca ahora» lo pone primero como «Dudando» y lo quita cuando el equipo le escribe. Revisado a mano en un servidor local: recuadro en «Mi día», «Abrir chat», tarjeta y franja, en computadora, celular y modo noche.

## Límites y siguiente

- Falta verlo en WhatsApp real con el celular de un vendedor.
- No hay interruptor por marca en pantalla (sólo la variable de entorno). Si una marca necesita apagarlo, se añade.
- Otros momentos que podrían avisar: «quiero inscribirme» sin pagar después de un rato, o un comprobante recibido (este ya
  tiene su franja).

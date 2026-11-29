# Cobrar desde el chat: una ventana que se lee como un cobro y el pedido a la vista

**Estado:** **publicado en `main` el 28 nov 2026** (commit `8448808`; comprobado sin sesión: `/api/health` ok, `/crm` 200, el paquete servido trae la ventana y la tarjeta, `/mcp` 401). Sin esquema, rutas ni permisos nuevos: la vista previa del cobro gana datos, el envío acepta la imagen, y la tarjeta del chat lee lo que ya existía en Operación → Pagos.

## Por qué

El 26 nov 2026 una vendedora de una consultora vendió con el CRM y el dueño dijo que «lo de cobrar lo cambiamos», sin decir qué ([PLAN_ATENDER_COMO_WHATSAPP.md](PLAN_ATENDER_COMO_WHATSAPP.md)). El 28 nov el dueño eligió este bloque; al inventariar la ventana salieron tres cosas: parecía un formulario de oficina (tres casillas de datos, un párrafo largo, radios con frases largas y el cupón siempre a la vista), al enviar abría **una segunda ventana** con el enlace en crudo, y después el pedido **desaparecía del chat**: para ver si venció, reenviar, registrar un pago o cancelar había que ir a Operación → Pagos. Además, al cliente de una marca real le llegaba «Paga aquí: enlace» aunque la consultora cobra por depósito con su imagen «Datos de pago». Maqueta Antes/Después aprobada el mismo día («Sí, constrúyela»).

Reglas del dueño respetadas: **no se pierde ninguna opción** (curso y apertura, importe, promoción, vigencia del enlace, plan de pago, cupón, reenvío del pedido vivo, Registrar pago y Cancelar siguen) y lo nuevo se dijo antes de construir (la imagen adjunta y el texto de depósito).

## Qué cambia

### La ventana «Cobrar a Paola» (chat del equipo, botón Cobrar)

- **Importe grande** con el precio anterior tachado y la promoción con su vigencia, sólo cuando hay una vigente más barata (datos del catálogo: `regularPriceCents`, `promotion.ends_at`).
- **Plan** como dos tarjetas para tocar (curso completo o por sesión), sólo si la apertura tiene precio por sesión; sin él, nada.
- **Cupón plegado** en «¿Tiene cupón?»: se despliega, «Aplicar» lo comprueba con la misma vista previa y dice el total para el cliente sin cerrar la ventana.
- **«Así le llega»**: el mensaje exacto que saldría, armado por el servidor sobre un pedido de muestra con el plan y el cupón elegidos (la referencia real se asigna al crear). En una marca real con imagen «Datos de pago», la imagen aparece en el globo y una casilla «Adjuntar la imagen «Datos de pago» de la marca» (encendida) permite quitarla.
- Un solo botón **«Enviar cobro · $599.00»** con el importe. Con un pedido vivo, la ventana lo dice («Ya tiene el pedido TC-… (pendiente de pago, curso completo). Se le reenvía el mismo enlace; no se crea otro») y el botón es «Reenviar cobro», como siempre.
- **Sin segunda ventana**: al enviar, un aviso corto y el pedido aparece como tarjeta en el chat.

### El texto del cobro en una marca real

`realOrderLink` en `server/reply-copy.mjs`: «🧾 *Pedido TC-…*», curso y apertura con el importe, «💳 Deposita o transfiere con los datos de la imagen y escribe tu nombre en el concepto» (o «con los datos de pago de la marca» si no va la imagen), «📎 Mándanos aquí la foto de tu comprobante y una persona lo valida» y «👉 Detalle de tu pedido: enlace (vigente hasta el …)». Respeta el interruptor «Mensajes con emojis» de la marca. Lo usan el equipo (Cobrar) y el asistente cuando crea un pedido en una marca real; en una marca de laboratorio el texto es el de siempre («Paga aquí…», pago de prueba). Un texto propio de la marca para el evento `payment_pending` sigue mandando.

### La imagen «Datos de pago» adjunta

`POST /api/conversations/:id/orders` acepta `attachImage: true`: en una marca real que subió la imagen (Operación → Ventas y cobro → Modo real), el mensaje del cobro la lleva como archivo de la biblioteca por su id (`flyer_snapshot = {libraryFileId, file: true}`), la misma vía que el asistente usa al contestar cómo pagar. En una marca de laboratorio o sin imagen, el cobro sale sin ella aunque se pida. **Ningún dato de cuenta pasa al texto ni al código.** El pedido que crea el asistente en una marca real también la lleva.

### La tarjeta del pedido en el chat

Sobre el cuadro de texto, mientras el pedido está pendiente (o en revisión sin comprobante): «Pedido TC-… · $599.00 · Pendiente de pago», plan, promoción o cupón, hasta cuándo vence y quién lo creó (o «lo generó el asistente»). Botones:

- **Copiar enlace** (el mismo enlace del mensaje).
- **Reenviar** (pide confirmación; manda el mismo pedido otra vez, no crea otro).
- **Registrar pago** (sólo marca real y permiso `sales.payments.confirm`, es decir administración): el mismo formulario de Pagos (cómo pagó, referencia, nota) contra `POST /api/real-mode/orders/:id/paid`, con revisión y `clientRef`.
- **Cancelar** (pide el motivo, mínimo 5 letras; la persona lo recibe por el chat): `POST /api/payments/orders/:id/cancel`, como en Pagos.

Cuando llega el comprobante, la tarjeta cede su lugar a la franja «Comprobante por revisar» de siempre; al confirmarse el pago, a la de accesos; si el pedido vence o se cancela, desaparece. Operación → Pagos no cambia.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Vista previa (`preview`: `regularPriceLabel`, `promotionUntil`, `contactName`, `plan`, `paymentImage`, `message`, `messageWithoutImage`), envío con imagen (`sendLink`, `attachImage`) y texto real (`linkMessage`) | `server/payments.mjs` |
| Texto `realOrderLink` | `server/reply-copy.mjs` |
| El asistente adjunta la imagen al pedido que crea en marca real | `server/replies.mjs` |
| Datos de la tarjeta (`expiresAt`, `createdByName`, `source`, `planLabel`, `promotionName`, `couponCode`, `discountLabel`, `link`, `canCancel`, `canMarkPaid`) en `GET /api/course-access/conversations/:id` | `server/modules/course-access/module.mjs` |
| La ventana (`cobrarBody`, `cobrarRefresh`) y el envío sin segunda ventana | `public/app.js` |
| La tarjeta `pending()` y sus acciones `sale-copy`, `sale-resend`, `sale-markpaid`, `sale-cancel`; el formulario `sale-markpaid-form` | `public/sale.js` |
| Estilos: ventana (sección 17 de `tinta-vistas.css`) y tarjeta (`sale-order` en `tinta-atencion.css`) | `public/tinta-vistas.css`, `public/tinta-atencion.css` |
| Pruebas | `test/real-mode.test.mjs` (vista previa con imagen, envío con y sin imagen, la tarjeta y sus permisos, el texto real sin datos de cuenta), `test/ui/cobrar.spec.mjs` (ventana, cupón, envío, tarjeta, reenviar y cancelar; computadora y celular) |

## Límites conocidos

- «Registrar pago» desde el chat sigue siendo sólo de administración en una marca real, como en Pagos: una persona asesora ve la tarjeta sin ese botón.
- La vista previa muestra «TC-······» como referencia: la real se asigna al crear el pedido.
- La vendedora no dijo qué le costó: esto parte del inventario de la ventana; si cuenta otra cosa, se ajusta.

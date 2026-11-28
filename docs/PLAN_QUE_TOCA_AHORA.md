# «Qué toca ahora»: lo que vende primero, arriba de Conversaciones

**Estado:** **publicado en `main` el 28 nov 2026** (commits `f5bf129`, `d2005eb` y `7e83d3a`, el bloque en claro y plegable; comprobado sin sesión: `/api/health` ok, `/crm` 200, `/api/que-toca` 401, el paquete servido trae el bloque y sus estilos, `/mcp` 401). Sin esquema nuevo. Módulo `server/modules/que-toca/` y guion `public/que-toca.js`. Nace encendido para todas las marcas; nada que configurar.

## Por qué

El 28 nov 2026 el dueño preguntó qué seguía que fuera «realmente necesario» y aprobó la maqueta: la vendedora abre Conversaciones y busca entre los chats; nadie le dice a cuál ir primero. Ahora un bloque arriba de la lista le dice quién, por qué y qué hacer, en orden de urgencia y a un toque. Reglas del dueño respetadas: **no se pierde ninguna opción y no se inventa ninguna**. La lista de conversaciones, los filtros y el chat siguen igual; el bloque sólo apunta y sus botones son los de siempre (Responder, Cobrar, la franja de la venta, Respuestas).

## Qué hace

- **Bloque «Qué toca ahora»** en claro (el dueño no lo quiso en tinta), plegable desde su cabecera (se recuerda en el navegador), arriba de la lista de Conversaciones (sólo en el modo del equipo): contador «N por atender», **chips** por motivo con su cuenta (Todo · Sin respuesta · Pidió precio · Lo pensó · Pago · Accesos; sólo los que tienen algo) y **tarjetas** con quién, el curso, quién atiende (o «automática»), el motivo con su color y **un botón con el siguiente paso**. Seis a la vista; «Ver todo lo pendiente · N» despliega el resto. Sin nada pendiente, una línea en claro: «Nada urgente por ahora».
- **Tocar la tarjeta** abre el chat. **Tocar el botón** abre el chat y hace lo que dice: Responder (foco en el cuadro de texto), Mandar enlace de pago (abre «Cobrar»), Revisar (lleva a la franja del comprobante), Mandar accesos (el botón de la franja de la venta), Dar seguimiento (abre Respuestas rápidas).
- **Franja en el chat** (`#conv-next`, sobre el cuadro de texto, con el color del motivo): la misma razón con una frase de qué sigue y dos botones (por ejemplo «Respuestas rápidas» y «Cobrar» cuando lleva tiempo esperando; «Mandar precio otra vez» y «Cobrar» cuando pidió precio; «Mandar fechas» y «Respuestas rápidas» cuando lo pensó). Sin motivo, no se pinta nada.
- Se recarga con la lista (cada aviso en vivo que recarga Conversaciones) y respeta la marca elegida en la barra lateral.

## Los motivos, del más urgente al menos (una conversación sale una sola vez)

| Motivo | Regla (sobre lo que el CRM ya guarda) | Botón |
| --- | --- | --- |
| **Pago** | el último pedido de la conversación está en revisión (hay comprobante por revisar) | Revisar |
| **Accesos** | tiene inscripción activa, la apertura tiene accesos encendidos y ninguna entrega salió (`course_access_deliveries` sin `sent`) | Mandar accesos |
| **Sin respuesta** | el último mensaje es de la persona y pasó más de **1 hora** | Responder |
| **Pidió precio** | el asistente le respondió el precio (`reply_log`, intención `price`) en los últimos **3 días** y no hay pedido vivo (pendiente, en revisión o pagado) | Mandar enlace de pago |
| **Lo pensó** | dijo «lo pienso», «te aviso» o una objeción (intenciones `later` u `objection`) hace **2 días o más** (hasta 7), no volvió a escribir después y no hay pedido vivo | Dar seguimiento |

Sólo conversaciones abiertas o en espera con actividad en los últimos 14 días; cerradas no. Los tiempos se dicen en palabras («1 h 20 min», «3 días»). Pagar de más o una conversación atendida por el asistente también cuentan: la regla mira hechos, no quién atiende.

## Rutas

- `GET /api/que-toca?brand=all|<marca>&limit=` → `{items, counts, total, now}`; sólo marcas donde la persona tiene `inbox.view`; una marca ajena responde 404; la persona cliente, 403.
- `GET /api/que-toca/conversations/:id` → `{item}` (o `null`), para la franja del chat.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Reglas (`reasonOf`, pura), consulta y rutas | `server/modules/que-toca/module.mjs` |
| Bloque, chips, tarjetas, franja y acciones `qt-*` | `public/que-toca.js` |
| Enganche en Conversaciones (`#que-toca`, `#conv-next`, recarga con la lista) | `public/app.js`, `public/index.html` |
| Estilos | `public/tinta-atencion.css` (bloque «Qué toca ahora») |
| Pruebas | `test/que-toca.test.mjs` (reglas y servidor real), `test/ui/que-toca.spec.mjs` (computadora y celular) |

## Límites conocidos

- Los umbrales (1 hora, 3 días, 2 días) son fijos en código; si una marca necesita otros, es un ajuste por marca que todavía no existe.
- Una conversación atendida por el asistente que lleva más de una hora sin contestar también aparece como «sin respuesta»: es raro (el asistente contesta en segundos) y, si pasa, es justo lo que hay que ver.
- No ordena por el valor del curso ni por la promoción: sólo por urgencia y antigüedad.

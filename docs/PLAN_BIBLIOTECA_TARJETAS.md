# Biblioteca por tarjetas: «¿Qué le mandamos a …?»

**Estado:** **publicado en `main` el 28 nov 2026** (commit `2ebb9f9`; comprobado sin sesión: los paquetes servidos traen la ventana y sus estilos, `/crm` 200). Sólo interfaz: sin esquema, rutas ni permisos nuevos (usa `/materials`, `/materials/preview` y `/materials/send` de siempre, con su `previewToken`).

## Por qué

El 28 nov 2026 el dueño miró la ventana «Biblioteca para esta conversación» (una lista desplegable con doce renglones mezclados, nombres crudos como «night · Evento · fuera de horario» y un botón «Previsualizar antes de enviar» antes de ver nada) y pidió mejorar la experiencia «exponencialmente»: más intuitivo, más vistoso, más fácil. Maqueta navegable aprobada el mismo día («super, sí, eso está mejor»).

Reglas del dueño respetadas: **no se pierde ninguna opción y no se inventa ninguna**. Ficha con imagen, precio, temario, fechas, plantillas aprobadas y flyers vigentes siguen estando; «Programar» ya existía en el chat y aquí sólo se enlaza con el material elegido. Lo único que deja de verse son los eventos automáticos, que nunca se mandaban a mano.

## Qué hace

- **Título en primera persona:** «¿Qué le mandamos a Paola?» (el nombre de pila de la persona si parece un nombre), con dos píldoras: curso · apertura y fecha de inicio · precio.
- **Tarjetas en tres grupos:** *Del catálogo · siempre con los datos vigentes* (Ficha con imagen, Precio, Temario, Fechas y horario, cada una con el color de su chip del chat: mantequilla, cielo, lila, menta), *Plantillas aprobadas · escritas por la marca* (con su escenario como etiqueta) y *Flyers vigentes · imágenes de esta apertura* (con miniatura). Cada tarjeta trae un **adelanto** del texto (los del catálogo se piden a la vista previa al abrir, los cuatro a la vez; una plantilla muestra su cuerpo con `{{nombre}}` y `{{curso}}` resueltos, sin marcas de negritas).
- **«Así le llega»:** al tocar una tarjeta, a la derecha se pinta el mensaje como un globo de chat con la imagen (o «Abrir PDF adjunto») y las negritas de WhatsApp. En celular (hasta 900 px) queda debajo de las tarjetas.
- **Marcas:** «Elegido» en tinta sobre la tarjeta en lima; «Ya enviado» cuando ese material ya salió en este chat (la misma plantilla o flyer por su id, o el mismo texto con snapshot comercial); «Imagen», «Flyer vN» y el escenario de la plantilla.
- **Buscador** por nombre, adelanto o etiqueta, sin acentos.
- **Un solo «Enviar al chat · Precio»**, fijo abajo con el nombre de lo elegido, apagado hasta que la vista previa está lista; si el envío se rechaza (cambió el precio o venció la vigencia), la pieza se vuelve a preparar y se dice.
- **«Programar para después»:** cierra la ventana, abre el panel Programar del chat y deja elegido el mismo material (`#sch-what`).
- **Fuera de la lista:** los eventos automáticos (`ad_welcome`, `away_hours`, `payment_pending`, `payment_confirmed`, `session_reminder`).

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Ventana, tarjetas, vista previa, enviar y programar | `public/catalogue.js` (`materials`, `libCards`, `libGroups`, `libPaint`, `libPick`, `libPreview`; acciones `cat-lib-pick`, `cat-lib-send`, `cat-lib-schedule`) |
| Estilos (la ventana vive fuera de `.workspace`, por eso van con `#modal`) | `public/tinta-vistas.css`, sección 15 |
| Prueba | `test/ui/biblioteca.spec.mjs` (computadora y celular) |

## Qué sigue

El mismo patrón para el resto de ventanas con listas desplegables largas (el dueño lo pidió como regla: tarjetas con vista previa donde hoy hay un `select` de más de cinco opciones).

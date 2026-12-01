# Colocación de los mensajes en el chat

**Estado:** **publicado en `main` el 30 nov 2026** (commit `229c801`; sólo interfaz, sección al final de `public/tinta-atencion.css`; comprobado sin sesión: `/api/health` ok, `/crm` 200, el paquete servido `estilos.*.css` trae `760px` y `2.5ch`; `npm run check` limpio, specs del chat 11/11, medido en un servidor local). Sin esquema, rutas ni JavaScript nuevos.

## Por qué

El dueño mandó una captura de Conversaciones junto a WhatsApp Web y señaló que, en pantallas anchas, **los globos cortos del equipo (p. ej. «bb», «h») quedan pequeños y sueltos a la derecha con mucho espacio vacío** alrededor ([[pendiente-chat-mensajes-posicion]] en la memoria). Maqueta Antes/Después aprobada el 30 nov 2026.

## Revisión del 1 dic 2026: la conversación llena todo el chat y se adapta sola

El dueño vio la columna de 760 px en producción y pidió lo contrario: que **ocupe todo el chat** y se adapte a cualquier ancho, porque en su monitor los globos cortos quedaban flotando en el centro con mucho hueco a los lados. Maqueta «Adaptable» aprobada; **publicado en `main` el 1 dic 2026**.

- Se **quitó la columna de 760 px centrada** (el bloque `@media (min-width: 1280px)` de `public/tinta-atencion.css`). Ahora la conversación usa el ancho del base: los globos del cliente se pegan a la izquierda y los del equipo a la derecha (`align-self` del base), **topados en `min(72%, 640px)`** para que un mensaje largo del equipo no quede en una sola línea gigante. Así llena todo el chat de orilla a orilla y se adapta a cualquier pantalla.
- Se conserva todo lo demás: el **agrupado de globos seguidos**, el **ancho mínimo** de `2.5ch`, la **hora/✓✓ en cada globo** y los **colores**.
- Medido en el CRM local a 1440 px (globo del equipo pegado a la orilla derecha, 605 px bajo el tope de 640; globo del cliente pegado a la izquierda) y a 1100 px; celular no cambia (tiene su propia regla `max-width: 86%`). Las 11 pruebas del chat (`atencion`, `atender-whatsapp`, `que-toca`, `cobrar`; computadora y celular) pasan.

El resto de este documento describe la versión anterior (columna de 760 px), que esta revisión sustituye.

## Qué cambiaba la versión anterior (sólo colocación; los colores de los globos no cambian)

- **Columna de lectura más angosta y centrada** en pantallas anchas: el historial se centra en una banda de **760 px** (antes 1080) desde 1280 px, con relleno que se autoajusta (abajo de ese ancho no cambia nada, ni en celular). Así la conversación se siente enfocada en vez de desperdigada de orilla a orilla.
- **Globos seguidos del mismo lado agrupados** (como WhatsApp): menos hueco entre ellos (margen negativo) y las **esquinas juntas** del lado que corresponde, con `:has` para la esquina inferior del primero del grupo. Un día o un mensaje del otro lado rompe el grupo. Los eventos del sistema no se agrupan.
- **Ancho mínimo** en el globo (`2.5ch`) para que un mensaje de una o dos letras no quede como una rayita.
- **La hora se conserva en cada globo** (no se oculta en los agrupados): así nunca se pierde el ✓✓ ni la marca de un envío fallido.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Ancho de lectura (760 px centrado), agrupado de globos y min-width | `public/tinta-atencion.css`, sección «Colocación de los mensajes» |
| Pruebas | las del chat de siempre (`atencion`, `atender-whatsapp`, `que-toca`, `cobrar`), sin cambios; medido en el servidor local (relleno 139 px a cada lado a 1600 px, margen −8 px y esquina 7 px en un grupo) |

## Límites conocidos

- El agrupado de globos y el ocultar/no la hora usan `:has`; en un navegador sin `:has` se ven como hoy (sin agrupar), lo cual es un degradado aceptable.
- A propósito se conserva la hora en cada globo del grupo (a diferencia de la maqueta) para no esconder los ✓✓ ni las fallas de envío.

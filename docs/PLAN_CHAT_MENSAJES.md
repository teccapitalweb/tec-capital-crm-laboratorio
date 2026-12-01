# Colocación de los mensajes en el chat

**Estado:** **publicado en `main` el 30 nov 2026** (commit `229c801`; sólo interfaz, sección al final de `public/tinta-atencion.css`; comprobado sin sesión: `/api/health` ok, `/crm` 200, el paquete servido `estilos.*.css` trae `760px` y `2.5ch`; `npm run check` limpio, specs del chat 11/11, medido en un servidor local). Sin esquema, rutas ni JavaScript nuevos.

## Por qué

El dueño mandó una captura de Conversaciones junto a WhatsApp Web y señaló que, en pantallas anchas, **los globos cortos del equipo (p. ej. «bb», «h») quedan pequeños y sueltos a la derecha con mucho espacio vacío** alrededor ([[pendiente-chat-mensajes-posicion]] en la memoria). Maqueta Antes/Después aprobada el 30 nov 2026.

## Qué cambia (sólo colocación; los colores de los globos no cambian)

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

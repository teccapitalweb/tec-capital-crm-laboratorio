# La charla manda: Conversaciones con el historial a la vista

**Estado:** **publicado en `main` el 29 nov 2026** (commit `4bdeb4d`; comprobado sin sesión: `/api/health` ok, `/crm` 200, el paquete servido trae los chips y la franja, `/mcp` 401). Sólo interfaz: sección 18 de `public/tinta-vistas.css`, la fila de chips en `public/app.js` (`chatChips`) y el chip del resumen en `public/summary.js`. Sin esquema, rutas ni permisos nuevos. Ninguna opción se quita: cambia de lugar o se pliega.

## Por qué

El 29 nov 2026, ya con «Más aire» y «Toda la pantalla» publicados, el dueño mandó una captura de Conversaciones en producción (1916 × 900) junto a WhatsApp Web y dijo que «aun así se nota que hay poco espacio… en WhatsApp se sigue viendo más grande y amplio y cómodo». Medido en su captura: antes de la charla iban **dos franjas** arriba (migas y pestañas de canal, 96 px) y **tres tiras** de información (interés y etapa, resumen, ventana de WhatsApp, 150 px); abajo, **tres filas** (herramientas, quién atiende y un cuadro de escribir de 100 px). A la charla le quedaban unos **370 px**: tres globos. Maqueta Antes/Después aprobada el mismo día («Sí, constrúyela»).

## Qué cambia (computadora; en celular sólo los chips)

- **Una sola franja arriba.** Las migas, el selector de canal (Todos · WhatsApp · Instagram · Facebook con sus contadores) y «En tiempo real · DATOS DE PRUEBA» van en la misma línea de 52 px: el selector se pinta en un hueco de la franja superior (`#topbar-slot`) sólo en Conversaciones, y el de la página se esconde desde 681 px (en celular sigue en la página, como siempre).
- **La información del chat en una línea de chips** en vez de tres tiras: el curso y la apertura, la etapa (el mismo selector `#stage-picker` de siempre), «Resumen» (con «N nuevos» o «hace 3 d»; tocarlo despliega las tiras y abre el resumen), la ventana de WhatsApp («Ventana hasta 12:55 p.m.» o «Ventana cerrada · sólo plantillas»), el anuncio si lo hubo, y **«Ver más»**, que despliega las tres tiras tal como hoy (interés con etiquetas, resumen completo con «Generar», ventana con «Enviar plantilla»). Nace plegado y se recuerda (`tc-chat-info`). El estado (Abierta · Dejar pendiente · Resolver) va a la derecha de los chips, en la misma fila.
- **Quién atiende y «Reactivar reglas»** pasan a la derecha de la fila de herramientas desde 1500 px (a 1366 px las siete de uso diario no caben junto a ellos y la fila sigue siendo suya).
- **Cuadro de escribir de una línea** que crece al escribir (lo que ya hacía `fitComposer`): adjuntar, ampliar, Programar y Agendar cita como iconos redondos a la izquierda (con su nombre al pasar el cursor y para el lector de pantalla), Enviar a la derecha; la cita y el adjunto, en su renglón arriba. «Ampliar» sigue dejando el cuadro grande.

Medido en el servidor local a 1916 × 900: el historial pasa de unos 370 px a **522 px** en un chat sin tarjetas (y 476 con la tarjeta del pedido).

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Hueco de la franja superior, selector de canal en los dos sitios, chips (`chatChips`), clase `info-closed`, acciones `chat-info` y `chat-info-sum`, `rows="1"` | `public/app.js` |
| Chip del resumen (`chip`) y `open(id)` | `public/summary.js` |
| Estilos: franja, chips, rejilla del chat plegada, herramientas en una fila desde 1500 px, cuadro de una línea | `public/tinta-vistas.css`, sección 18 |
| Pruebas | `test/ui/atencion.spec.mjs` (chips, «Ver más», selector visible, herramientas a la vista a 1366 × 800; el selector de canal se busca en el `.sources` visible) |

## Ajuste del 29 nov 2026

Al verlo el dueño en producción con las tiras desplegadas («Ver menos»), los chips repetían lo mismo que las tiras y la fila se partía en dos. Desde el commit `1618d44` (publicado en `main` el mismo día): con las tiras desplegadas sólo quedan la etapa y «Ver menos»; el chip del curso se limita a 300 px con puntos suspensivos.

## Segundo ajuste del 29 nov 2026: la cabecera en dos filas

El dueño, en producción y en noche, pidió «mejorar el espacio» de la cabecera: con el curso, la etapa, el resumen, la ventana y el estado, los chips se partían en dos filas y el curso se recortaba. Desde 681 px el estado (Abierta · Dejar pendiente · Resolver) sube a la fila del nombre, junto a Buscar y Ver ficha, que pasan a sólo icono (su nombre sigue al pasar el cursor y para el lector de pantalla); los chips tienen la fila entera, en una sola línea, y el chip del curso crece hasta 460 px antes de recortarse. La rejilla del chat queda `'head lc' / 'chips chips'` (sección 18 de `tinta-vistas.css`). Celular sin cambios.

## Límites conocidos

- En celular las tiras también nacen plegadas tras los chips; «Ver más» las muestra.
- Hasta 1499 px quién atiende sigue en su propia fila bajo las herramientas.
- El selector de canal existe dos veces en el documento (franja y página); sólo uno se ve según el ancho, y los dos se repintan juntos.

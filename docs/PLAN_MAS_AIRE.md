# Más aire en el chat: la conversación manda

**Estado:** **publicado en `main` el 28 nov 2026** (commit `b4c7088`; comprobado sin sesión: `/api/health` con el esquema nuevo, `/crm` 200, `/api/resumen-diario` 401, la pantalla en `/screens/index.json`, el paquete servido con la barra y los estilos, `/mcp` 401). Sólo interfaz (`public/app.js`, sección «Más aire» de `public/tinta-atencion.css`); sin esquema ni rutas nuevas. Ninguna opción se quita ni se añade.

## Por qué

El 28 nov 2026 el dueño, con el chat de un cliente real abierto en producción, dijo que «todo se ve muy junto»: con la vista previa del temario desplegada, la conversación ocupaba un tercio de la pantalla. Lo que la aplastaba era lo apilado abajo: la fila «Atiende · Reactivar reglas», dos filas de herramientas, la vista previa del material, la franja de la venta y el cuadro de escribir. Maqueta aprobada el mismo día («Sí, constrúyela»), en claro.

## Qué cambia

- **Una sola barra.** Las herramientas de uso diario van en una línea: Flyer, Temario, Precio, Fechas, Biblioteca, Respuestas y Cobrar, más **«Más»**, que despliega Equipo, Etiquetas, Recordarme y Mi firma (se recuerda mientras dura la sesión). Quién atiende y «Tomar chat / Reactivar reglas» quedan en la misma barra, a la derecha (debajo cuando no caben). En pantallas angostas la línea se desliza de lado.
- **La vista previa del material flota.** Flyer, Temario, Precio y Fechas se previsualizan en una hoja sobre la conversación (misma caja `#conv-material`, ahora posicionada sobre el pie del chat), sin empujar los mensajes.
- **Más respiro.** Globos de hasta 72 % del ancho (640 px), más separación entre mensajes y línea más alta; el cuadro de escribir más bajo cuando está vacío; la lista de conversaciones con más espacio entre tarjetas; en pantallas muy anchas (≥ 1500 px) la conversación se lee en un ancho máximo centrado.
- **La franja de «Qué toca ahora»** en el chat cabe en una línea en computadora (el detalle largo sólo se ve a partir de 1500 px).

Medido en el servidor local a 1366 × 800, con una conversación que tenía la franja de «Qué toca ahora»: el historial visible pasó de 170 px a 260 px y el pie del chat de 358 px a 260 px. En un monitor de 1920 × 1080, como el del dueño, la ganancia es mayor.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Barra única y «Más» (`state.toolsOpen`, acción `tools-more`) | `public/app.js` (marcado del pie del chat) |
| Estilos | `public/tinta-atencion.css`, sección «Más aire en el chat» |
| Pruebas | `test/ui/atencion.spec.mjs` (las siete a la vista sin deslizar a 1366 × 800; las cuatro de «Más» al tocarlo; el historial de 300 px o más), y las de siempre del chat |

## Límites conocidos

- En 1366 × 800 quién atiende sigue ocupando su propia línea debajo de las herramientas: no caben juntas.
- Las herramientas que viven en «Más» no se ven hasta tocarlo; es a propósito (son las de menos uso).

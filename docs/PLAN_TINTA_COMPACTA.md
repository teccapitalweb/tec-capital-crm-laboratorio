# Tinta compacta: la misma identidad, otra distribución

**Estado:** primera tanda **publicada en `main` el 29 nov 2026** (commit `2e7d776`; comprobado sin sesión: `/api/health` ok, `/crm` 200, la hoja servida trae la sección 19 y el paquete va sin «Laboratorio ›», `/mcp` 401). Sólo interfaz: sección 19 de `public/tinta-vistas.css`, la bajada plegable en `public/app.js`, la barra de Operación en `public/operations.js`. Sin esquema, rutas ni permisos nuevos. Ninguna opción se quita: cambia de lugar, de tamaño o se pliega. **Tanda 2 (modo oscuro carbón)** **publicada en `main` el 29 nov 2026** (commit `edd9b2a`; comprobado sin sesión: `/api/health` ok, `/crm` 200, la hoja servida trae la paleta carbón y el paquete el estado `night`, `/mcp` 401); ver abajo. **Tanda 3 (fluidez)** **publicada en `main` el 29 nov 2026** (commit `01cea11`; comprobado sin sesión: `/api/health` ok, `/crm` 200, el paquete servido trae la ruta rápida y la precarga, `/mcp` 401); ver abajo. Con ella quedan publicadas las tres tandas.

## Por qué

El 29 nov 2026, ya con «La charla manda» publicada, el dueño dijo que la identidad (colores, Manrope, píldoras, lima) «nos distingue» y se queda, pero que la **distribución** sigue siendo «muy espaciosa… muy ancha», no sólo en Conversaciones; que algunas cosas «se pierden» por colores muy suaves («tal vez los bordes»); que el modo oscuro debe existir y no ser negro; y que «Laboratorio ›» arriba no lleva a nada. Mandó capturas de Operación → Sistema → API y webhooks (cuatro renglones de navegación antes del contenido), de la tarjeta «Cuenta de WhatsApp Business» (mosaicos de 132 px para una palabra) y de Asistentes conectados (título de 40 px con un párrafo). Quiere limpieza, rapidez y facilidad para que una persona venda para varias consultoras **sin perder las opciones pro**. Maqueta con interruptores Hoy/Compacta, Bordes y Claro/Oscuro aprobada el mismo día.

## Qué cambia en la primera tanda

### 1. Los tokens, sólo en computadora (desde 681 px)

Todo el espaciado del CRM sale de `public/tokens.css`. En vez de tocar pantalla por pantalla, `.workspace:not(.customer-skin)` y `#modal:not(.pay-page)` redefinen los tokens en computadora; en celular siguen los de siempre (áreas táctiles de 40 px) y la experiencia del cliente (`/`) no cambia.

| Token | Hoy | Compacta |
| --- | --- | --- |
| `--radius-card` / `--radius-dialog` | 28 px | 16 px |
| `--radius-block-lg` / `--radius-block` / `--radius-control` / `--radius-item` | 22 / 20 / 16 / 14 px | 14 / 12 / 10 / 10 px |
| `--space-5` … `--space-8` | 12 / 14 / 16 / 20 px | 10 / 11 / 12 / 14 px |
| `--pad-card` / `--gap-page` | 22 / 18 px | 14 / 12 px |
| `--control` / `--control-lg` / `--touch` | 44 / 50 / 40 px | 34 / 38 / 34 px |
| `--font-title` / `--font-lead` | 40 / 15 px | 24 / 13 px |
| `--font-section` / `--font-2xl` / `--font-display` | 19 / 24 / 56 px | 15 / 20 / 36 px |
| `--font-lg` / `--font-md` | 14 / 13 px | 13 / 12.5 px (mínimo 11) |

### 2. Bordes: que nada se pierda

Una línea fina (`--edge`, tinta al 12 %) por dentro de cada pieza (`outline` con desplazamiento −1, así no mueve nada ni pisa el foco): tarjetas, paneles, filas, mosaicos, hilos de la lista, resumen, tiras del chat, franjas de venta, chips, pestañas de canal, buscadores y selectores. Las píldoras de herramientas, filtros y botones secundarios llevan el borde en su propio `border`. El hilo seleccionado lleva el contorno en lima oscura.

### 3. Cinco arreglos de distribución

1. **Sin «Laboratorio ›».** La franja superior muestra sólo el rastro útil («Operación · Sistema · API y webhooks»); «DATOS Y PAGOS DE PRUEBA» más pequeño.
2. **Un solo selector de marca.** Los de Operación (`#ops-brand`) y CRM (`#crm-brand-picker`) mueven el mismo `state.brand` que el del menú: en computadora se esconden; en celular siguen (el menú va plegado).
3. **Operación en una barra** (`.ops-bar`): título, las áreas como selector segmentado y las pestañas del área a la derecha; la bajada y el ojal se esconden ahí. Las sub-pestañas (Llaves · Webhooks) siguen dentro del contenido, como estaban.
4. **Cabeceras que no gritan.** Título de 24 px; la bajada (`.page-heading p`, `.k-lead`) en una línea gris y **tocarla la despliega** (se repliega al tocar de nuevo).
5. **Mosaicos y menú.** Los mosaicos de cifras (`.ops-stat`) bajan de 132 a 76 px; el menú lateral pasa de 220 a 200 px y pierde el letrero «Un equipo. Un espacio.» en computadora.

Medido en el servidor local a 1916 × 900: Conversaciones con 537 px de historial (522 antes de esta tanda, 370 hace dos días); Operación muestra la cola completa sin desplazarse.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Tokens en computadora, bordes, selector de marca, barra de Operación, bajadas, mosaicos y menú | `public/tinta-vistas.css`, sección 19 |
| Sin «Laboratorio ›»; la bajada plegable (clic en `.page-heading p` / `.k-lead`) | `public/app.js` |
| `.ops-bar` | `public/operations.js` |
| Pruebas ajustadas a la escala compacta en computadora (celular igual) | `test/ui/tinta.spec.mjs`, `test/ui/atencion.spec.mjs`, `test/ui/vistas.spec.mjs` |

## Tanda 2: modo oscuro «carbón»

El mismo botón del menú (`data-menu-theme-toggle`) pasa a tener **tres estados** que se recuerdan en `tc-menu-theme`: **menú oscuro** (como siempre: `dark`), **menú claro** (`light`) y **noche** (`night`): el marco lleva `data-theme="dark"`, la ventana `#modal` la clase `night`, la raíz `data-night` (sólo para el fondo del cuerpo) y el icono pasa a una luna. Sólo para el equipo: la experiencia del cliente no cambia.

- **La paleta** vive en `public/tokens.css` (apartado 9), con el mismo nombre de cada token: fondo `#1b1d22` y tarjetas `#24272e` (gris carbón, nunca negro puro), piezas hundidas `#2c3038`, líneas `#3a3f49`, texto marfil `#eef0f4` con secundarios `#c3c8d2` / `#9aa1ad`; los pasteles son tintes oscuros del mismo color (lila `#3b3660`, menta `#1f4a3a`, cielo `#223d58`, mantequilla `#4d4320`, durazno `#5a3328`, rosa `#4d2a42`) y significan lo mismo; los textos de estado (`--ok`, `--warn`, `--bad`) suben de luz; la lima no cambia; `color-scheme: dark` para los campos del navegador.
- **Lo que en claro es tinta** (`--ink` como fondo con `--on-ink` encima) en noche se invierte solo: marfil con texto carbón. La sección 20 de `tinta-vistas.css` afina lo demás: la acción principal y lo seleccionado (botón principal, Enviar, filtros, pestañas, selector de canal, chips de «Qué toca ahora», acciones de las filas) pasan a **lima con texto carbón**; los bloques grandes (Por atender de Mi día, mosaicos activos, hoy en la Agenda, cabeceras del embudo) quedan en carbón claro con texto marfil; los globos del equipo en tinta profunda `#0f1114` con texto marfil y los del cliente en carbón con borde; el menú en `#1f2228` con la fila activa en lima; los títulos de las hojas de antes (que fijan su color) en marfil.
- **Medido:** la prueba `test/ui/tinta.spec.mjs` recorre los tres estados, comprueba el fondo carbón y el menú, que se recuerda, y corre la misma auditoría de contraste AA sobre Conversaciones y Mi día en noche (`tinta-noche-inbox`, `tinta-noche-dia`) y sobre el menú (`menu-noche`), con cero fallos.

**Ajuste del 29 nov 2026 (al verlo el dueño en producción):** el hilo seleccionado (lima) conservaba el texto marfil en noche y «se perdían las letras»; ahora todo su texto va en carbón y su avatar en tinta; los colores de canal suben un paso en noche (`--wa`, `--ig`, `--fb` en el apartado 9 de `tokens.css`) y el nombre del canal en la cabecera del chat usa el color del canal tal cual. La prueba de Tinta abre un hilo en noche y corre la auditoría también ahí (`tinta-noche-chat`).

## Tanda 3: fluidez

Medido en el servidor local antes de tocar nada: un mensaje nuevo en el chat abierto disparaba **9 peticiones** (`/api/bootstrap`, la lista, «Qué toca», la ficha, los mensajes, programados, citas, la venta y los avisos) y **rehacía todo el chat** (cabecera, chips, historial, herramientas y cuadro de escribir), con lo que un borrador escrito sin guardar se perdía y el foco saltaba.

- **Ruta rápida por conversación** (`scheduleConversationRefresh` → `refreshConversations` en `public/app.js`): un suceso `conversation` del WebSocket ya no pasa por `refresh()` (arranque entero): recarga la lista (una página, conservando las ya cargadas), repinta los contadores de canal sólo si cambiaron y, si la conversación es la abierta, pide su ficha y sus mensajes. Varios sucesos seguidos se juntan en 70 ms. Los demás sucesos (`crm`, pantallas nuevas) siguen como antes.
- **Pintar sólo el mensaje nuevo** (`messageHtml`, `patchMessages`, `afterMessages`): cada globo se recuerda por id con su html; al llegar mensajes se añade sólo el nuevo y se cambia sólo el que varió (entregado, leído, transcrito, comprobante). La cabecera, los chips y las herramientas se repintan sólo si cambió la **firma** de la conversación (`chatSignature`: estado, quién atiende, automatización, etapa, curso, nombre, canal, ventana, anuncio, etiquetas; la revisión del estado queda fuera porque sube con cada mensaje sin cambiar nada visible).
- **La lista no se repinta si no cambió** (`renderThreads` compara con lo último pintado y conserva el desplazamiento).
- **Precarga al pasar el cursor** (`prefetchConversation`): al pasar por un hilo se piden su ficha y sus mensajes (vale 15 s, hasta 30 hilos); abrirlo pinta al instante con lo precargado y después se reconcilia con el servidor.
- **Paneles después del historial** (`mountPanels`): sugerencia, resumen, programados, citas, venta, «Qué toca» y materiales se piden una vez pintado el chat; un mensaje nuevo sólo refresca los que dependen de él (venta y «Qué toca»).

Medido después, en el mismo servidor local: un mensaje nuevo con la cabecera igual dispara **6 peticiones**, no toca el elemento del historial (sólo añade el globo), conserva el foco en el cuadro y el borrador; abrir un hilo precargado pinta la ficha y los mensajes en el mismo cuadro (unos 90 ms, sin esperar la red). Si cambia quién atiende o el estado, se repinta todo como siempre.

## Lo que sigue

- Los mosaicos de texto («Aprobada», «En revisión») de Salud siguen como mosaicos (ahora de 76 px); pasarlos a chips es un cambio de marcado de esa pantalla para otra tanda.

## Límites conocidos

- La auditoría de diseño sigue midiendo contraste AA y letra mínima de 11 px en las dos escalas; en celular, áreas de 40 px.
- Las ventanas (`#modal`) también usan la escala compacta en computadora.

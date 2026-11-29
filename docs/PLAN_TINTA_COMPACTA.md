# Tinta compacta: la misma identidad, otra distribución

**Estado:** primera tanda **publicada en `main` el 29 nov 2026** (commit `2e7d776`; comprobado sin sesión: `/api/health` ok, `/crm` 200, la hoja servida trae la sección 19 y el paquete va sin «Laboratorio ›», `/mcp` 401). Sólo interfaz: sección 19 de `public/tinta-vistas.css`, la bajada plegable en `public/app.js`, la barra de Operación en `public/operations.js`. Sin esquema, rutas ni permisos nuevos. Ninguna opción se quita: cambia de lugar, de tamaño o se pliega. Tandas 2 (modo oscuro carbón) y 3 (fluidez) pendientes.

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

## Lo que sigue

- **Tanda 2, modo oscuro «carbón»:** fondo `#1b1d22`, tarjetas `#24272e`, texto marfil, pasteles como tintes oscuros del mismo color, la lima como acento y color de lo seleccionado; se elige en el interruptor del menú (hoy sólo cambia el menú) y se recuerda.
- **Tanda 3, fluidez:** pintar sólo el mensaje nuevo en vez de todo el chat, repintar sólo la fila que cambió, precargar el chat al pasar el cursor, pedir los paneles secundarios después del historial.
- Los mosaicos de texto («Aprobada», «En revisión») de Salud siguen como mosaicos (ahora de 76 px); pasarlos a chips es un cambio de marcado de esa pantalla para otra tanda.

## Límites conocidos

- La auditoría de diseño sigue midiendo contraste AA y letra mínima de 11 px en las dos escalas; en celular, áreas de 40 px.
- Las ventanas (`#modal`) también usan la escala compacta en computadora.

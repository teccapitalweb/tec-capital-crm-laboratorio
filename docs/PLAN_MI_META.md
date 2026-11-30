# Mi meta: el tablero del vendedor

**Estado:** **publicado en `main` el 30 nov 2026** (commit `59afbe1`; esquema `41+42.068c8bf3`; comprobado sin sesión: `/api/health` con el esquema nuevo, `/crm` 200, `mi-meta` en `/screens/index.json`, `/api/metas` 401, `/mcp` 401; `npm run check` limpio, `test/metas.test.mjs` y `test/ui/mi-meta.spec.mjs` en verde, comprobado a mano en un servidor local en claro y carbón). Módulo `server/modules/metas/`, pantalla `public/screens/mi-meta/`, migración con nombre `metas/0001-goals`. Nada sale a clientes.

## Por qué

El dueño quiere que **un solo vendedor atienda 5 o 6 consultoras y venda más** (ya pasó de 1 vendedor por consultora a 1 por 2–3, y subió el tope de chats por asesor). Un vendedor con varias marcas no tenía dónde ver, de un vistazo, cómo va su mes ni qué cerrar primero: Analítica es por marca y mira al pasado. «Mi meta» junta sus marcas en una sola pantalla con su objetivo del mes, su avance y lo que más cerca está de venderse. El 30 nov 2026 el dueño eligió esta funcionalidad y aprobó la maqueta («Sí, constrúyela»).

## Qué muestra (Resultados → Mi meta)

Sumando las marcas que la persona puede ver en la bandeja (`inbox.view`), el mes en curso en la zona de cada marca:

- **Hero de la meta del mes** (bloque tinta): inscripciones del mes (pedidos pagados) *N / meta* con barra, *vendido* con su meta, los días que quedan del mes y el ritmo, y un chip de estado (Meta cumplida · Vas a buen ritmo · Le falta empuje · Atención · Pon tu meta). El último día del mes dice «Último día».
- **Mis consultoras**: una fila por marca con su color, el avance *inscritos / meta* con barra, el monto y su estado. Tocar una va a Conversaciones.
- **El embudo del mes**: conversaciones nuevas → pidieron precio → pidieron inscribirse → inscritos, con el % que pasa de un paso al siguiente (las marcas juntas).
- **Para llegar a la meta**: los tres chats más cerca de volverse venta, leídos de «Qué toca ahora» (comprobante por revisar, pagó sin accesos, lleva rato esperando, pidió precio sin pedido, «lo pienso»), cada uno con su siguiente paso a un toque que abre esa conversación.
- **Ajustar mis metas** (plegable): cada quien pone, por marca, su meta de inscripciones y de monto del mes. Es mensual y permanente; nadie más la ve.

## De dónde salen las cifras

Las mismas definiciones de Analítica, del resumen de la semana y del resumen diario; aquí sólo cambia la ventana a «el mes en curso» en la zona de cada marca. No se guarda ninguna cifra: se leen al pedir el tablero.

- inscripciones y monto: `orders` con `status='paid'` y `paid_at` en el mes.
- conversaciones: `conversations.created_at` en el mes.
- pidieron precio / inscribirse: conversaciones distintas con `reply_log.intent` `price` / `enroll` en el mes.
- «Para llegar a la meta»: el módulo `que-toca` (`list`), con su mismo alcance por marca.

Lo único que se guarda es la **meta** (`sales_goals`, una fila por persona y marca).

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Cifras del mes, embudo, ritmo y la meta (GET `/api/metas`, PUT `/api/metas/:brandId`) | `server/modules/metas/module.mjs` |
| Funciones puras de mes y ritmo (`monthStart`, `monthWindow`, `paceOf`) | mismo módulo (exportadas) |
| Tabla de la meta | `server/migrations/named/metas/0001-goals.mjs` (registrada en `registry.mjs`) |
| Pantalla | `public/screens/mi-meta/{screen.json,index.js,screen.css}` |
| Pruebas | `test/metas.test.mjs` (puras y servidor), `test/ui/mi-meta.spec.mjs` (computadora y celular, con auditoría de diseño) |

## Reglas y cuidados

- **Alcance por marca** en cada consulta: `access.brandIds(user, 'inbox.view')` filtrado por `access.can`. Una asesora ve sólo sus marcas y sólo su meta.
- La meta se guarda con `revision` (bloqueo optimista): un cambio ajeno responde 409 y pide recargar.
- Estados (`paceOf`): `done` ya la alcanzó, `ok` proyecta llegar (≥95 % de la meta al cierre), `warn` a medias (≥60 %), `bad` muy atrás, `none` sin meta.
- Identidad Tinta con los tokens de siempre, así hereda el modo oscuro «carbón» sin colores propios; el embudo usa la rampa de gráfica (legible en los dos temas); los colores y anchos de barra van por clase y `data-w` (el kit no admite interpolar en `style=`).

## Límites conocidos

- La meta es un objetivo mensual único (no cambia por mes ni guarda histórico de metas); el tablero siempre mide el mes en curso contra ella.
- Tocar una consultora lleva a Conversaciones, sin preseleccionar esa marca en la barra lateral (no hay gancho del kit para eso todavía).
- Las **comisiones por persona** (pendiente de IPCIL) enganchan aquí más adelante: el tablero ya tiene la estructura por persona y marca.

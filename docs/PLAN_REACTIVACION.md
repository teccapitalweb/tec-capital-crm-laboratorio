# Reactivación: los que no compraron, retomados solos

**Estado:** **publicado en `main` el 30 nov 2026** (commit `9cc57e7`; migración con nombre `reactivacion/0001-auto`, esquema `41+43.e83ae3a0`; comprobado sin sesión: `/api/health` con el esquema nuevo, `/crm` 200, `reactivacion` en `/screens/index.json`, `/api/reactivacion` 401; `npm run check` limpio, `test/reactivacion.test.mjs` y `test/ui/reactivacion.spec.mjs` en verde, comprobado a mano en un servidor local con fríos sembrados). Módulo `server/modules/reactivacion/`, pantalla `public/screens/reactivacion/`, migración con nombre `reactivacion/0001-auto`. Nada se manda sin que el equipo lo encienda.

## Por qué

La tercera pieza del vendedor (tras «Mi meta» y «Siguiente paso»), elegida por el dueño el 30 nov 2026 con la maqueta aprobada. Sigue su meta de **un vendedor para 5–6 consultoras que venda más**: junta en una pantalla a **los que pidieron precio o informes y no compraron** y los retoma solos con una secuencia de seguimiento, midiendo cuánto se recupera. Lo que «Qué toca ahora» y «Siguiente paso» hacen por chat, aquí se hace **en lote y con reporte**.

## Qué hace (Ventas → Reactivación)

- **Por reactivar**: cuántos pidieron precio o informes hace más de N días (el ajuste de la marca, 3 por omisión), **sin pedido vivo, sin estar ya en una secuencia y con la conversación dormida y abierta**.
- **A quién retomar**: la lista por antigüedad (chips: hace 3–7 días, 7–30, +30), con su curso, canal y por qué entró. Marcas a quién (o «Marcar todos»), eliges la **secuencia** y **«Reactivar a los N»**. Reutiliza las secuencias (`host.module('sequences').enroll`), que ya respetan el **consentimiento**, las listas de exclusión, «ya pagó el curso» y «ya está en una secuencia»; los omitidos se reportan con su motivo.
- **Reactivación automática** (interruptor por marca, **apagado por omisión, sólo administración**): el reloj (cada hora) inscribe a los fríos nuevos en la secuencia elegida, desde hace `min_days`, hasta un **tope diario** (`daily_cap`), para no inundar.
- **Lo que se recupera**: de los reactivados en los últimos 30 días, cuántos **volvieron a escribir → pidieron inscribirse → pagaron**, y el **monto recuperado**. La atribución sale de las inscripciones con `source` de reactivación y los pagos posteriores a inscribir.

## Reglas y cuidados

- **Nada se manda solo sin encenderlo.** La reactivación manual la dispara una persona; la automática la enciende administración por marca. La secuencia necesita que el asistente «hable solo» (automatización encendida + modo **plantillas** o **autónomo**); si no, la pantalla lo avisa y no envía.
- **Alcance por marca** en todo (`access.brandIds`/`inbox.view`). El ajuste automático y el pool se leen por marca.
- **No duplica**: quien ya está en una secuencia viva o ya tiene pedido no sale en el pool ni se reinscribe; cada inscripción lleva su `clientRef` único.
- **Sin cifras guardadas**: a quién retomar y lo que se recupera se leen de `reply_log`, `orders` y `sequence_enrollments`. Lo único que se guarda es el ajuste automático por marca (`reactivation_settings`).
- El reloj no se pisa a sí mismo, respeta el tope diario (cuenta las inscripciones `reactivation-auto` del día) y no corre si la marca no «habla sola».

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Pool de fríos, reactivar en lote, recuperados, ajuste y reloj | `server/modules/reactivacion/module.mjs` |
| Grupo por antigüedad (puro): `ageBucket`, `BUCKETS` | mismo módulo (exportados) |
| Ajuste automático por marca | `server/migrations/named/reactivacion/0001-auto.mjs` (tabla `reactivation_settings`) |
| Pantalla | `public/screens/reactivacion/` (Tinta, claro y carbón por tokens) |
| Pruebas | `test/reactivacion.test.mjs` (puras y servidor), `test/ui/reactivacion.spec.mjs` (computadora y celular) |

## Rutas

- `GET /api/reactivacion?brand=all|<id>` → `{brand, canRun, pool, sequences, recovered, settings}` (el ajuste sólo con una marca).
- `POST /api/reactivacion/enroll` `{conversationIds[], sequenceId, clientRef}` → `{enrolled[], skipped:[{id,reason}]}`.
- `PUT /api/reactivacion/settings` `{brandId, enabled, sequenceId, minDays, dailyCap, expectedRevision}` (encender es de administración).

## Límites conocidos

- La secuencia de reactivación la crea el equipo en WhatsApp → Secuencias; la pantalla elige entre las encendidas de la marca, no las crea.
- La reactivación (manual o automática) sólo envía si la marca tiene el asistente en modo plantillas o autónomo con la automatización encendida (constraint de las secuencias).
- La atribución de «pagaron» cuenta un pago posterior a la inscripción de reactivación en la misma conversación; no distingue si la venta se habría dado igual sin reactivar.

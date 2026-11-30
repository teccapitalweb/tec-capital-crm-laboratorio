# El siguiente paso de venta, redactado por la IA

**Estado:** **publicado en `main` el 30 nov 2026** (commit `dbcfc67`; sin esquema nuevo; comprobado sin sesión: `/api/health` ok, `/crm` 200, `/api/siguiente-paso/conversations/:id` 401, el `que-toca.js` servido trae la tarjeta `sp-card`, `/mcp` 401; `npm run check` limpio, `test/siguiente-paso.test.mjs` y `test/ui/siguiente-paso.spec.mjs` en verde, comprobado a mano en un servidor local). Módulo `server/modules/siguiente-paso/`, tarjeta en el chat (`public/que-toca.js` + sección en `public/tinta-atencion.css`). **Sin esquema nuevo** (el borrador vive en memoria). Nada sale a clientes sin que una persona lo envíe. **Falta probarlo con la IA real en producción** (el motor simulado no redacta; degrada con elegancia).

## Por qué

Es el siguiente nivel de «Qué toca ahora». Hoy ese bloque te dice **a quién** seguir (pidió precio y no cerró, dijo «lo pienso», lleva rato esperando). El paso que faltaba: que la IA te deje **el mensaje exacto ya escrito** para retomar a esa persona, para que un vendedor con muchas consultoras recorra sus pendientes y mande el seguimiento correcto sin pensar qué poner. El 30 nov 2026 el dueño eligió esta funcionalidad y aprobó la maqueta («Sí, constrúyela»).

## Qué hace (en el chat, bajo la franja de «Qué toca ahora»)

Cuando la conversación es **apta** (motivo `price`, `think` o `wait` de «Qué toca ahora»; no `pay` ni `access`, que son del cobro y la entrega), aparece la tarjeta **«Siguiente paso»**:

- Nace con **«Redactar siguiente paso»** (no gasta IA hasta que lo tocas). Al tocarlo, la IA redacta el mensaje.
- **«Así le llega»**: el mensaje como globo de WhatsApp (negritas incluidas), redactado con el **precio, la promoción vigente, las fechas, la modalidad y el docente del catálogo** y lo que la persona escribió en la conversación.
- Botones: **Enviar** (lo pone en el cuadro de texto y lo manda con el compositor de siempre), **Editar y enviar** (lo pone en el cuadro para retocarlo), **Otra versión** (lo vuelve a redactar) y **Descartar**.
- Lleva el distintivo **«Automatización · IA»**. Degrada con elegancia: si la IA no está activa, no deja un mensaje o devuelve algo que no es un mensaje, lo dice y ofrece «Reintentar».

## Reglas de seguridad

- La IA usa **sólo** los datos ciertos del catálogo (ficha `templateValues`) y el historial. **Nunca inventa** precios, descuentos, fechas ni promociones; si no hay promoción vigente, no menciona ninguna.
- **Nunca confirma un pago** ni dice que algo está pagado, apartado o inscrito. No pide datos personales ni manda enlaces que no estén en los datos.
- **El envío lo hace una persona** con el compositor de siempre; la IA sólo redacta un borrador.
- **Nunca se muestra un texto que no sea un mensaje** (si el proveedor devuelve un objeto JSON u otra cosa, se rechaza: `looksLikeJson`).
- Respeta el **tono por marca** (vendedor/sereno) y **cuenta contra el tope mensual de la IA** (reutiliza `aiProvider.act`, que comprueba y registra el gasto).

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Redactar, descartar y la ficha (GET/POST `/api/siguiente-paso/conversations/:id`) | `server/modules/siguiente-paso/module.mjs` |
| Ficha, sistema y turno de la IA (puros): `factsBlock`, `buildSystem`, `buildUser`, guarda `looksLikeJson` | mismo módulo (exportados) |
| Tarjeta en el chat (`sp-card`, acciones `qt-sp-*`) | `public/que-toca.js` (extiende «Qué toca ahora»; app.js ya enruta `qt-*`) |
| Estilos de la tarjeta | `public/tinta-atencion.css`, sección «Siguiente paso de venta» |
| Pruebas | `test/siguiente-paso.test.mjs` (puras y servidor), `test/ui/siguiente-paso.spec.mjs` (computadora y celular) |

## Cómo se arma el mensaje

1. `que-toca.one(user, id)` da el motivo y el **alcance por marca** (null si no es accesible o no hay motivo).
2. `catalogue.info(courseId, editionId)` + `templateValues` dan los datos ciertos (precio, promo, vigencia, fechas…).
3. `buildSystem` arma las reglas + los datos; `buildUser` el historial + la instrucción con el nombre y el motivo.
4. `aiProvider.act({system, messages, kind:'siguiente-paso'})` redacta **fuera de toda transacción** (regla del proyecto), respeta el tope mensual y registra el gasto.
5. El borrador se guarda **en memoria** por conversación (firma = conversación + último mensaje + motivo); cambia la conversación y se vuelve a redactar. No hay tabla ni migración.

## Límites conocidos

- **Falta probarlo con la IA real.** El motor simulado no redacta (devuelve vacío o el esquema de otra herramienta), así que la tarjeta cae en «Reintentar»; en producción, con Claude activo, sale el mensaje.
- No mide todavía **cuántas ventas recupera** (atribución): queda como siguiente iteración. Al enviar, el mensaje queda como un saliente normal del equipo.
- La tarjeta sale sólo en computadora y celular dentro del chat del equipo; no hay una «cola de seguimientos» aparte (posible extensión).

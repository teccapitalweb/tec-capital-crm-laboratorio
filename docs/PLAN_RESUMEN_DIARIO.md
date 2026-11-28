# Resumen diario: cómo le fue al día a cada marca, en tu teléfono

**Estado:** **publicado en `main` el 28 nov 2026** (commits `2f716bd`, `8621f08` y `9af053e`; comprobado sin sesión: `/api/health` con el esquema nuevo, `/crm` 200, `/api/resumen-diario` 401, la pantalla en `/screens/index.json`, el paquete servido con la barra y los estilos, `/mcp` 401). Migración con nombre `resumen-diario/0001-digest`. Módulo `server/modules/resumen-diario/` y pantalla `public/screens/resumen-diario/` (Ajustes → Resumen diario). Nace apagado por persona.

## Por qué

El 28 nov 2026 el dueño eligió, de la lista de ese día, un resumen cada noche a su WhatsApp con cómo le fue al día y qué toca mañana, para no tener que entrar al CRM. Maqueta aprobada («Sí, constrúyela»). Reglas respetadas: **no se pierde ninguna opción y no se inventa ninguna** (todo lo de la maqueta está, salvo el «segundo envío a las 9:00 a.m.», que se dejó fuera a propósito y se dice aquí); nada se calcula aparte: las cifras usan las definiciones de Analítica y de «Qué toca ahora».

## Qué hace

- **Cada persona del equipo configura el suyo** en Ajustes → Resumen diario: encendido, **hora** (en la zona de cada marca, Operación → Horarios), **marcas** (una por marca, un solo mensaje con todas, o sólo una), **qué incluye** (conversaciones nuevas; pidieron precio e inscribirse; pagos confirmados y monto; cuánto contestó el asistente solo; sin respuesta ahora; «qué toca mañana»; comparar con ayer), y **cómo llega**.
- **Así te llega** (vista previa con las cifras de hoy hasta este momento) y **Mandarme uno ahora** (manda el de hoy sin esperar la hora; uno cada medio minuto). Abajo, los últimos diez envíos con su canal y, si no salió, por qué.
- **El texto**, por marca: título con la marca y el día en palabras; 💬 conversaciones nuevas (ayer N ↑/↓/=); 💲 pidieron precio · quisieron inscribirse; 💳 pagos confirmados y monto (o «Sin pagos hoy»); 🤖 el asistente contestó solo N de M; ⏱ sin respuesta ahora; y **Qué toca mañana** con los tres chats más urgentes de «Qué toca ahora» (o «Nada urgente para mañana ✅»).
- **Cómo llega:**
  - **Aviso en la app** (por omisión): una fila en los avisos del CRM (y push al teléfono si la persona activó las notificaciones) con la línea corta; el texto completo queda en la pantalla.
  - **WhatsApp real:** como el mensaje lo inicia el negocio, Meta exige una **plantilla aprobada**. La pantalla muestra el cuerpo exacto que hay que dar de alta en Conectores → Plantillas con el nombre `resumen_diario` (categoría utilidad, 8 datos sin saltos de línea) y, por marca, si ya está aprobada, si hay número real activo y si WhatsApp real está encendido. Con todo eso, sale por el número real de la marca al teléfono guardado (sólo dígitos; en pantalla se ve enmascarado). **Sólo administración** puede elegir WhatsApp: el CRM no puede comprobar de quién es ese teléfono, y por ahí saldrían nombres de clientes desde el número de la marca; una persona asesora recibe el suyo como aviso en la app. Si falta algo, ese día llega como aviso en la app y el envío dice por qué.
- **El reloj** (cada minuto) manda a cada persona encendida lo que le toque cuando la hora local de la marca pasa la elegida; **uno por persona, marca y día** (`digest_runs.run_key` único): un reinicio no lo repite.

## Definiciones (hoy = desde el inicio del día local de la marca hasta ahora; ayer = el día completo anterior)

| Cifra | De dónde sale |
| --- | --- |
| Conversaciones nuevas | `conversations.created_at` en la ventana |
| Pidieron precio / quisieron inscribirse | conversaciones distintas con `reply_log.intent` `price` / `enroll` |
| Pagos confirmados y monto | `orders` con `status='paid'` y `paid_at` en la ventana |
| El asistente contestó solo N de M | `reply_log`: respondidas (reglas e IA) sobre respondidas + escaladas, como en Analítica |
| Sin respuesta ahora | el contador «Sin respuesta» de «Qué toca ahora» |
| Qué toca mañana | los tres primeros de «Qué toca ahora» de esa marca |

## Rutas (con sesión del equipo; cada persona sólo la suya)

- `GET /api/resumen-diario` → `{settings (sin el teléfono completo), brands, template {name, body, brands[]}, runs, preview}`
- `PUT /api/resumen-diario` `{enabled, hour, minute, scope, brandId, parts, channel, phone, expectedRevision}` (409 si la revisión cambió)
- `POST /api/resumen-diario/send-now` `{clientRef}` → `{sent: [{channel, status, detail, text}]}` (429 si pidió uno hace menos de medio minuto)
- `GET /api/resumen-diario/preview?brand=` → `{text}`

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Cifras, texto (`digestText`, `templateParams`, puras), ajustes, envío y reloj | `server/modules/resumen-diario/module.mjs` |
| Tablas `digest_recipients` y `digest_runs` | `server/migrations/named/resumen-diario/0001-digest.mjs` |
| Pantalla | `public/screens/resumen-diario/` |
| Pruebas | `test/resumen-diario.test.mjs`, `test/ui/resumen-diario.spec.mjs` |

## Límites conocidos

- Un solo envío al día (el «segundo envío a las 9:00 a.m.» de la maqueta no se construyó).
- Por WhatsApp sólo con la plantilla aprobada: el CRM no la crea ni la manda a Meta por sí mismo; da el cuerpo exacto para hacerlo en Conectores.
- Con «un solo mensaje» y varias marcas, por WhatsApp sale por el número real de la primera marca de la persona.
- El envío por WhatsApp no se ha probado contra Meta: las pruebas cubren el camino sin plantilla (cae a aviso) y los datos que irían en la plantilla.

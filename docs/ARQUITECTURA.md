# Arquitectura y contratos del CRM

Referencia: código funcional v0.5.0 (esquema 6) más el bloque local 4A (esquemas 7 y 8, sin publicar; ver [PLAN_FASE_4.md](PLAN_FASE_4.md)). Complementa [CONTINUIDAD.md](CONTINUIDAD.md). Las tablas y rutas siguientes describen lo implementado; las propuestas futuras están separadas en [PLAN_FASE_4.md](PLAN_FASE_4.md).

## Sistema en una vista

```text
Cliente de laboratorio (/)          Equipo (/crm)
          └───────────────┬───────────────┘
                 HTML / CSS / JS
             HTTP JSON + /realtime (WS)
                         │
                  server/index.mjs
        ┌───────────────┼────────────────┐
        CRM/seguimiento   Catálogo       Operación
        contactos/tareas  ofertas        reparto/macros/SLA
        └───────────────┼────────────────┘
                 SQLite + archivos
                         │
                Volumen Railway /data
```

Un proceso Node.js 24 atiende HTTP, WebSocket, reglas y reconciliación operativa. No hay frontend compilado, React, Next, ORM, Redis, PostgreSQL, proveedor de IA ni SDK de Meta. Las dependencias de ejecución son `ws` y `lucide`; SQLite viene de `node:sqlite`. El repositorio se marca `private: true` en npm para evitar publicación accidental del paquete, aunque GitHub es público.

## Mapa de código

| Archivo | Responsabilidad y puntos a conservar |
| --- | --- |
| `server/index.mjs` | Arranque/migraciones, autenticación, sesiones, HTTP, adjuntos, chat, eventos WS, reglas por curso, temporizadores y rutas heredadas |
| `server/database.mjs` | SQLite, esquema inicial, ampliación de catálogo demo hasta v2 y helper síncrono `transaction()` |
| `server/demo-catalog.mjs` | Metadatos y correspondencia de los seis flyers incluidos |
| `server/crm.mjs` | Esquema v3, marcas autorizadas, invitaciones, recuperación, perfiles, contactos y creación de oportunidades/tareas; integra seguimiento |
| `server/followup.mjs` | Esquema v4, etapas, revisiones, historial comercial y edición de tareas; evita regresión automática de etapa |
| `server/conversations.mjs` | Búsqueda histórica con permisos, normalización de acentos y paginación por cursor |
| `server/catalogue-schema.mjs` | Esquema v5, ediciones heredadas, biblioteca, ofertas históricas y plantillas iniciales |
| `server/catalogue.mjs` | Validación de cursos/ediciones/promociones, aprobación, vistas previas y envío de material vigente |
| `server/operations-schema.mjs` | Esquema v6, configuración, estado de atención, transferencias, avisos, macros e idempotencia |
| `server/service-hours.mjs` | Validación del calendario IANA y cálculo de minutos hábiles sobre instantes reales |
| `server/operations.mjs` | Cola, elegibilidad, capacidad, reparto, transferencias, SLA, notas/menciones y macros atómicas |
| `server/automation-schema.mjs` | Esquema v7: ajustes por marca, pausa global, pasos durables, trazas y columnas de reintento en `jobs` |
| `server/automation.mjs` | Motor de pasos diferidos (arrendamientos, reintentos, cancelación, idempotencia, pausas) y rutas `/api/automation` |
| `server/replies-schema.mjs`, `server/replies.mjs` | Esquema v13 y motor de respuestas v2: niveles por marca, conocimiento aprobado con versiones, intenciones, bitácora con fuentes, sugerencias y simulación |
- `server/reply-copy.mjs`: los textos fijos del asistente (bienvenida, precio, temario, fechas, pedido, confirmación de pago y frases de traspaso) como funciones puras; `replies.mjs` decide qué responder y este módulo cómo se dice.
| `server/simulator-schema.mjs`, `server/simulator-personas.mjs`, `server/simulator.mjs` | Esquema v14 y simulador de clientes: guiones por perfil, ritmo, clientes demo que escriben por la API pública (loopback con su propia sesión), métricas por demo, detener/archivar y catálogo de demostración vía importación CSV; rutas `/api/simulator` (administración); `SIMULATOR_DISABLED=1` lo oculta |
| `server/channel-schema.mjs`, `server/channel.mjs` | Esquema v15 y canal simulado: estados de entrega con barrido y reintento, ventana de servicio 24/72 h aplicada en `insertMessage`, categoría por mensaje, botones de respuesta rápida, llegada por anuncio y enlace `/?ad=`; rutas `/api/channel`, `/api/messages/:id/retry|events`, `/api/ads/:id`; apagado por marca por omisión |
| `server/payments-schema.mjs`, `server/payments.mjs` | Esquema v16 y venta con pago simulado: pedidos con importe del catálogo y enlace de prueba, proveedor simulado (punto de entrada del webhook real), comprobantes en cola con pre-lectura, confirmación → inscripción, cupo, oportunidad ganada y avisos; rutas `/api/payments` y `/api/conversations/:id/orders`; apagada por marca por omisión |
| `server/readiness.mjs`, `public/readiness.js` | «Preparar marca»: `GET /api/readiness` (administración, sólo lectura) junta los interruptores y el contenido de cada marca en una lista de pasos; la pestaña de Operación los muestra con botones a cada pantalla |
| `public/payments.js` | Pestaña Pagos de Operación: configuración por marca, cifras, pedidos, detalle con comprobantes y acciones |
| `server/presentation.mjs`, `public/presentation.js` | Modo presentación (sólo lectura, sin esquema propio): tablero con % sin intervención, tiempos máquina vs humano, ventas por marca, costo estimado por categoría (`MESSAGE_RATES`) y guion de 10 pasos con comprobaciones; ruta `GET /api/presentation` (equipo, alcance por marca) |
| `server/flows-schema.mjs`, `server/flows.mjs`, `public/flows.js` | Esquema v40 y flujo de bienvenida por marca: pasos con botones que navegan o piden una respuesta al motor (`welcome_flows`, `flow_runs`); `replies.plan()` lo consulta y `commit()` guarda el paso. [PLAN_FLUJO_BIENVENIDA.md](PLAN_FLUJO_BIENVENIDA.md) |
| `server/whatsapp-schema.mjs`, `server/whatsapp.mjs` | Esquema v38 y WhatsApp real (Meta Cloud API): `wa_numbers` (número → marca), `wa_identities` (persona → cliente), `conversations.wa_number/wa_peer`; entrante → cliente, conversación y mensaje; saliente de conversaciones reales; administración en `/api/whatsapp`. Esquema v39: plantillas aprobadas por Meta (`wa_templates`, `messages.wa_template`, `messages.wa_hold`), envío desde el chat con la ventana cerrada y avisos en espera ([PLAN_PLANTILLAS_WHATSAPP.md](PLAN_PLANTILLAS_WHATSAPP.md)). El adaptador de red (`metaChannel`) vive en `connectors.mjs` y la entrega por conversación en `channel.mjs`. [PLAN_WHATSAPP_REAL.md](PLAN_WHATSAPP_REAL.md) |
| `server/connectors-schema.mjs`, `server/connectors.mjs`, `public/connectors.js` | Esquema v17 y contrato de conectores: interfaz única de canal y pago, adaptadores simulados/Meta/Stripe/Conekta, webhooks públicos firmados e idempotentes (`/api/webhooks/*`), estado y prueba firmada (`/api/connectors`), pestaña Conectores; ver [CONECTORES.md](CONECTORES.md) |
| `server/evaluation-schema.mjs`, `server/evaluation.mjs`, `public/evaluation.js` | Esquema v18 y banco de evaluación: casos esperados por marca (siembra de 17), ejecución con la simulación del motor y el nivel vigente, calificación determinista, historial de ejecuciones; rutas `/api/evaluation`; pestaña Evaluación del catálogo |
| `server/content-schema.mjs`, `server/content.mjs` | Esquema v23 y contenido: plantillas por evento (`render` con catálogo + datos del hecho, respaldo en texto fijo), funciones de diseño/aprobación (puerta del catálogo), variantes por IA validadas en código, fichas SVG con caché por versión y flyer en borrador, suscriptor `content.recording`; rutas `/api/content` |
| `public/inboxtags.js`, `server/conversations.mjs` | Etiquetas en la bandeja (v0.34.0, **sin esquema nuevo**): `conversationPage` devuelve al equipo `contact_id` y `tags` de cada hilo (una consulta por página) y acepta `tag=<id>`, que sólo coincide con etiquetas de la marca de la conversación; el cliente no recibe ninguno de los dos. La interfaz muestra chips, el filtro y el botón «Etiquetas» del chat, que usa la API de Contactos. Plan: [PLAN_ETIQUETAS_BANDEJA.md](PLAN_ETIQUETAS_BANDEJA.md) |
| `server/quickreplies-schema.mjs`, `server/quickreplies.mjs`, `public/quickreplies.js` | Esquema v28 y respuestas rápidas del chat (v0.33.0): textos personales o compartidos por marca que se insertan con `/atajo` en el compositor (insertar no envía), variables sólo de conversación (`nombre`, `nombre_completo`, `curso`, `edicion`, `marca`, `asesor`), uso contado, archivado que libera el atajo; «Recordarme» crea una tarea con la API existente. Plan: [PLAN_CHAT_RAPIDO.md](PLAN_CHAT_RAPIDO.md) |
| `server/push-schema.mjs`, `server/push.mjs`, `public/push.js`, `public/sw.js` | Esquema v27 y notificaciones push (v0.32.0): claves VAPID propias (`push_keys`), suscripciones por dispositivo, preferencias por grupo, cifrado `aes128gcm` (RFC 8291) y firma VAPID (RFC 8292) con `node:crypto`, barrido cada 5 s de los avisos no leídos (`notifications.pushed_at`) tras una espera de 15 s, lista cerrada de servicios de push permitidos, limpieza de dispositivos caídos. El service worker sólo muestra notificaciones. Plan: [PLAN_PUSH.md](PLAN_PUSH.md) |
| `server/portal.mjs` | Portal por roles (v0.30.0, **sin esquema nuevo**): `GET /api/portal/me` y `GET /api/portal/team` (sólo administración, v0.31.0) devuelven, de sólo lectura, el trabajo de una persona del equipo: ventas y comisiones del libro de Finanzas (`seller_id`, `commission_entries` de vendedor, liquidaciones), cartera (oportunidades a su nombre, tareas, chats a su cargo) y aperturas que coordina con avisos de atención. Cada persona ve lo suyo y sólo de sus marcas; administración puede ver a otra persona con `person`. Plan: [PLAN_PORTAL_ROLES.md](PLAN_PORTAL_ROLES.md) |
| `server/campaigns-schema.mjs`, `server/campaigns.mjs` | Esquema v26 y campañas segmentadas: plantilla aprobada + segmento (etapa, curso, edición, canal, etiquetas, días sin responder) + fecha; vista previa con motivos de exclusión, programación con confirmación del público, un paso durable `campaign.send` por destinatario (idempotente por `campaign:<id>:<contacto>`), escaneo cada segundo, cancelación, resultados calculados (enviados, entregados, leídos, respuestas a 7 días, bajas, omitidos) y ajustes por marca apagados por omisión. Plan: [PLAN_CAMPANAS.md](PLAN_CAMPANAS.md) |
| `server/legacy-schema.mjs`, `server/legacy.mjs` | Esquema v25 y puente con IPCIL: importación de históricos por JSON/CSV con los campos del panel actual (vista previa, lotes idempotentes, alumnos ligados a la persona única, folios que adelantan la secuencia), sólo lectura en ficha de persona y Finanzas; rutas `/api/legacy` (admin) |
| `server/core.mjs`, `nucleo/esquema-v1.sql` | Núcleo compartido (2.7, ruta 1): suscriptor `core.outbox` en todos los eventos de dominio; sobre firmado (HMAC `timestamp.cuerpo`, cabeceras `X-Nucleo-*`) con el evento y la proyección de registros en la forma del esquema del núcleo; destino simulado sin `CORE_SINK_URL`; reproducción del historial y reintento masivo; rutas `/api/core` (admin). Contrato en [NUCLEO.md](NUCLEO.md) |
| `server/academics-schema.mjs`, `server/surveys.mjs` | Esquema v24 (pagos por sesión y encuestas) y encuestas: una por sesión realizada o apertura, invitación por chat con token por inscrito, respuesta pública sin sesión (`/encuesta/<token>`, `/api/survey/<token>`, límite por IP), resultados/CSV/cierre para el equipo, suscriptor `surveys.auto`; los pagos por sesión viven en `payments.mjs` (pedidos `kind='session'`, `createSessionOrder`, `sendSessionLink`, `voidSessionOrders`) y `coordination.mjs` (`ensurePayments`, cobro, condonación, cascadas) |
| `public/content.js` | Pestaña Contenido del catálogo (mapa de eventos por marca, funciones), modal de variantes y modal de ficha |
| `server/qr.mjs` | Códigos QR sin dependencias (modo bytes, v1–10, L/M/Q/H, Reed–Solomon, máscara por penalización) y camino SVG |
| `server/certificates-schema.mjs`, `server/certificates.mjs` | Esquema v22 y certificación: elegibilidad por asistencia, folio secuencial por año dentro de la transacción, emisión manual y automática al cerrar (suscriptor), SVG con QR y logotipo, revocación, créditos por marca, verificación pública `/verificar/<folio>` con límite por IP, rutas `/api/certificates` |
| `public/certificates.js` | Pestaña Certificados (lista, ajustes y créditos por marca) y sección de certificados en la ficha de apertura (elegibilidad, emitir, revocar, enlace) |
| `server/persons-schema.mjs` | Esquema v21 y normalización (`normalizePhone` E.164 con México por omisión, `normalizeEmail`, `normalizeName`); relleno de personas por perfil, teléfono y correo |
| `server/persons.mjs` | Identidad única de persona: `attach` (unión automática por identidad, candidaturas por nombre o conflicto), consentimiento a nivel persona proyectado a los contactos, ficha con alcance por marca, fusión con vista previa y rutas `/api/persons` |
| `public/persons.js` | Personas en Contactos: lista con búsqueda, ficha (marcas, oportunidades, pedidos, inscripciones, consentimiento), edición, candidaturas y fusión |
| `server/finance-schema.mjs` | Esquema v20: libro de ventas, reglas y líneas de comisión, liquidaciones, acceso de contadora; relleno del libro con los pedidos pagados |
| `server/finance.mjs` | Finanzas: suscriptor `finance.ledger` (venta por `pago.confirmado`), reembolsos, devengo con la regla vigente, recálculo, liquidaciones, resumen por periodo/marca/curso/vendedor/método, conciliación pedido↔libro, CSV y rutas `/api/finance` |
| `public/finance.js` | Pestaña Finanzas de Operación: filtros de periodo, KPIs, tablas, libro, comisiones y liquidación, reglas, acceso de contadora, vista imprimible |
| `server/coordination-schema.mjs` | Esquema v19: eventos de dominio con entregas a suscriptores, campos de apertura en `editions`, sesiones, asistencia, recursos y ajustes de coordinación por marca |
| `server/catalogue-events.mjs` | Eventos de precio y cupo de las ediciones (`catalogo.precio_cambiado`, `edicion.cupo_*`) y la línea de tiempo `GET /api/catalogue/edition/:id/timeline`; los publican el Catálogo, Pagos y Coordinación dentro de su transacción |
| `server/knowledge-import.mjs`, `public/knowledge-import.js` | Importación de conocimiento por CSV: vista previa sin escribir, borradores por la misma validación y `createEntry` de las respuestas automáticas, sólo administración (`/api/knowledge-import/*`) |
| `server/ai-budget.mjs` | Tope mensual de llamadas y tokens de la IA: cada llamada real deja una fila `ai.call` en `audit`; al alcanzar el tope el proveedor no llama y responde una persona |
| `server/retrieval.mjs`, `server/memory.mjs` | Contexto de la IA: selección del conocimiento relevante (BM25 + sinónimos del negocio) y memoria del cliente derivada de las tablas, sólo de la marca de la conversación y sin datos de contacto; `GET /api/replies/gaps` agrupa las preguntas sin respuesta |
| `server/ads-schema.mjs`, `server/ads-engine.mjs`, `server/ads.mjs`, `public/ads.js` | Pauta (esquema 29): el panel de tráfico de IPCIL dentro del CRM. El motor de veredictos es una función pura; la API es `/api/ads/*` (captura diaria, veredictos, acciones atendidas, decisiones del gerente, reporte y la función de trafiquer) con alcance por marca |
| `server/allies-schema.mjs`, `server/allies.mjs`, `public/allies.js` | Aliados (esquema 30): postulaciones de academias al programa Aliado Certificador con plazo de 24 h, solicitudes de vinculación de WhatsApp y la función de RH; API `/api/allies/*` y `/api/channel-requests/*`, y la página pública `/aliados` (apagada por omisión, con honeypot y límite por IP) |
| `server/ai-status.mjs`, `public/ai-status.js` | Estado de la IA (sin esquema): `GET /api/ai/status` (sólo administración) junta proveedor, si hay clave (booleano), uso del mes (`ai-budget`) y, por marca, conocimiento aprobado, `reply_settings` y la última evaluación (`eval_runs`) para dar el veredicto; nunca devuelve secretos. Ver `docs/ACTIVAR_IA_PRODUCCION.md` |
| `server/integrations-schema.mjs`, `server/integrations.mjs`, `public/integrations.js` | API pública y webhooks (esquema 35): `GET /api/v1/{me,events,orders,contacts,editions}` con llave `Bearer tcw_…` (sin sesión; `handlePublic`); administración en `/api/integrations/*` (llaves, destinos, `test`, `rotate`, `deliveries`, reintento). El suscriptor `webhooks.out` encola una entrega por destino y evento (`webhook_deliveries`, UNIQUE) y `tick()` envía firmado (`TC-Signature`) fuera de transacciones, con reintento y desactivación automática; `assertPublicUrl` rechaza destinos internos. Ver `docs/PLAN_API_PUBLICA.md` |
| `server/coupons-schema.mjs`, `server/coupons.mjs` | Cupones (esquema 34): `GET/POST /api/coupons` y `PATCH /api/coupons/:id` (sólo administración); `validate()` aplica las reglas (marca, estado, vigencia, alcance, usos totales y por persona) en la vista previa (`GET /api/conversations/:id/orders/preview?coupon=`) y al crear el pedido (`payments.createOrder`, misma transacción); `orders.coupon_id/coupon_code/discount_cents/coupon_source` y `coupons.customer_entry` (esquema 36: `POST/DELETE /api/payments/orders/:id/coupon` lo usa el cliente desde su pantalla de pago, con mensaje único ante cualquier negativa y límite de intentos; evento `pedido.cupon_aplicado`); los usos se cuentan sobre pedidos pendientes, en revisión o pagados. Ver `docs/PLAN_CUPONES.md` |
| `server/appointments-schema.mjs`, `server/appointments.mjs`, `public/appointments.js` | Agenda de citas (esquema 33): `GET/POST /api/conversations/:id/appointments`, `GET /api/appointments` (las propias, para Mi día; con `from`/`to`/`scope`/`brand`, el rango de la vista semanal `public/agenda.js`), `PATCH /api/appointments/:id` y `POST /api/appointments/:id/state` (`done`, `no_show`, `cancelled`); el recordatorio al cliente es un mensaje programado (`scheduled.create`/`cancelSystem`) y se retira al mover o cancelar; el temporizador de `index.mjs` avisa 15 min antes (notificación `appointment`, grupo push «chats»). Ver `docs/PLAN_AGENDA_CITAS.md` |
| `server/scheduled-schema.mjs` (v32 y v37 `migrateScheduledMaterial`), `server/scheduled.mjs`, `public/scheduled.js` | Mensajes programados (esquema 32): `GET/POST /api/conversations/:id/scheduled`, `GET /api/scheduled` (lo propio pendiente, para Mi día), `PATCH /api/scheduled/:id`, `POST /api/scheduled/:id/cancel` y `/send-now`; el temporizador de `index.mjs` envía lo vencido con `insertMessage` y `takeOver`, y vuelve a comprobar cierre, respuesta del cliente, acceso a la marca y quién atiende. Ver `docs/PLAN_MENSAJES_PROGRAMADOS.md` |
| `server/summaries-schema.mjs`, `server/summaries.mjs`, `public/summary.js` | Resumen de conversación (esquema 31): por reglas siempre y con IA si hay proveedor (`provider.summarize`); `GET/POST /api/conversations/:id/summary`; automático al pasar a una persona; lo usa la IA que responde en chats largos |
| `server/events.mjs` | Eventos de dominio: catálogo `EVENT_TYPES`, `publish` idempotente dentro de la transacción del llamador, suscriptores en proceso con reintento (`tick`), consulta con alcance, CSV y rutas `/api/events` (admin) |
| `server/coordination.mjs` | Coordinación académica sobre la edición: apertura (mínimo, estado operativo, responsable), sesiones con conector de calendario (`useCalendar`, simulado), recordatorios `sesion.proxima`, asistencia, recursos, bajas; suscriptores `coordination.sale` y `coordination.reminder`; rutas `/api/coordination` |
| `public/coordination.js` | Pestañas Coordinación (tarjetas, ficha con inscritos/sesiones/recursos/bitácora, asistencia) y Eventos (filtros, detalle con entregas y reintento, CSV, catálogo de tipos) de Operación |
| `public/simulator.js` | Pestaña Demo de Operación: formulario de demo, tarjetas con cifras en vivo, archivo y generador de catálogo |
| `server/ai-provider.mjs` | Adaptador de IA (simulado y Claude), parecido léxico; se llama sólo fuera de transacciones |
| `server/mfa-schema.mjs`, `server/mfa.mjs` | Esquema v12 y verificación en dos pasos TOTP (secreto cifrado, códigos de recuperación, desafío de acceso, rutas `/api/mfa`) |
| `server/analytics.mjs` | Métricas comerciales agregadas por marca autorizada: embudo por cohorte, resultados, atención humana, tendencia, equipo (privacidad por asesor) |
| `server/contacts-schema.mjs`, `server/contacts.mjs` | Esquema v9 y lógica de etiquetas, duplicados, fusión con vista previa y exportación CSV; rutas bajo `/api/crm` (se atienden antes que `crm.mjs`) |
| `server/backup.mjs`, `server/verify-backup.mjs` | Respaldos automáticos verificados con manifiesto, rotación, verificación de respaldos y rutas `/api/backups` |
| `server/catalogue-import.mjs` | Importación CSV de cursos, ediciones y promociones: análisis sin escritura y aplicación por las rutas del catálogo |
| `server/recipes.mjs` | Recetas de seguimiento (4B): definición validada, versiones, barrido de disparadores, manejador `recipe.run`, simulación y rutas `/api/automation/recipes` |
| `public/knowledge.js` | Pestaña Conocimiento del catálogo y asistente de respuestas en el chat (sugerencia, bitácora en Equipo) |
| `public/security.js` | Activación/desactivación de 2 pasos en Mi configuración y estado/restablecimiento en Equipo |
| `public/analytics.js`, `public/analytics.css` | Pantalla Analítica (KPIs, embudo, gráfica SVG, tablas) |
| `public/contacts.js` | Etiquetas, filtro, duplicados, fusión y exportación dentro de Contactos |
| `public/catalogue-import.js` | Modal «Importar CSV» del catálogo: plantilla, vista previa y resultado por fila |
| `public/recipes.js`, `public/recipes.css` | Pestaña Seguimientos (administración): recetas, simulación, ejecuciones y activación por marca; la monta `operations.js` |
| `public/index.html` | Entrada compartida; carga iconos, módulos CRM/catálogo/operación y finalmente `app.js` |
| `public/app.js`, `public/styles.css` | Estado general, autenticación, navegación, bandeja, chat, WS, adjuntos y estilo Niebla |
| `public/crm.js`, `public/crm.css` | Mi día, contactos, oportunidades, tareas, equipo y preferencias |
| `public/catalogue.js`, `public/catalogue.css` | Cinco apartados del catálogo y biblioteca dentro del chat |
| `public/operations.js`, `public/operations.css` | Cola, avisos, horarios/reparto, macros y panel Equipo de la conversación |
| `public/flyers/` | Seis imágenes demo incluidas; la aplicación las sirve mediante rutas autenticadas |
| `test/*.test.mjs` | Pruebas Node con servidores y bases temporales; revisar como ejemplos ejecutables de los contratos |
| `.github/workflows/verify.yml` | CI en Node 24: instalar, comprobar sintaxis y ejecutar pruebas |
| `Dockerfile`, `railway.json` | Despliegue y volumen; existe una diferencia de builder con la configuración visible del servicio, descrita en el runbook |

Los archivos son deliberadamente sencillos, con bastante código compacto. Antes de modificar un flujo, busca sus usos en servidor y navegador. Extraer módulos gradualmente es razonable; cambiar todo el stack no es un requisito del siguiente bloque.

## Persistencia y migraciones

`DATA_DIR` contiene `laboratorio.sqlite`, `uploads/`, `library/` y `backups/`. SQLite usa WAL, claves foráneas y `busy_timeout=5000`. Los adjuntos de mensajes viven en `uploads/`; las piezas propias del catálogo, en `library/`. Los originales demo siguen en el repositorio.

En el arranque se ejecutan `openDatabase`, `migrateCRM`, `migrateFollowup`, `migrateCatalogue` y `migrateOperations`. Si hay usuarios y el esquema es menor que 28, el arranque actual crea antes una copia consistente `backups/before-crm-v28-<timestamp>.sqlite` (hasta v0.5.0 era `before-crm-v6-`) con `VACUUM INTO`. Los prefijos v3/v4/v5 citados en entregas anteriores corresponden al código de aquellas versiones. No se hace un respaldo nuevo en cada arranque de una base ya en v6.

| Versión de esquema | Incorporación |
| --- | --- |
| 1–2 | Usuarios, sesiones, marcas, cursos, conversaciones, mensajes, adjuntos, trabajos de reglas, auditoría y seis cursos/flyers demo |
| 3 | Permisos por marca, invitaciones, recuperación, preferencias, contactos, oportunidades, tareas y notas |
| 4 | Revisiones e historial comercial; importación del historial de etapas disponible |
| 5 | Ediciones, promociones, archivos de biblioteca, flyers, plantillas, versiones y snapshots de oferta |
| 23 | Contenido: `content_access`, `event_templates`, `template_variants`, `content_sheets` |
| 25 | Históricos IPCIL: `legacy_batches`, `legacy_records` (únicos por marca, tipo e id externo) |
| 26 | Campañas: `campaign_settings`, `campaigns`, `campaign_recipients` (únicos por campaña y contacto), `campaign_events` |
| 28 | Respuestas rápidas: `quick_replies` (personales o de marca, atajo único entre las no archivadas) |
| 27 | Push: `push_keys` (una fila), `push_subscriptions` (endpoint único), `push_prefs`; columna `notifications.pushed_at` (los avisos anteriores quedan como enviados) |
| 24 | Pagos por sesión y encuestas: `editions.session_price_cents`; `orders.kind/plan/session_id/enrollment_id`; `enrollments.payment_plan/covered_session_id`; `session_payments`; `coordination_settings.charge_sessions/survey_mode`; `surveys`, `survey_invites`, `survey_answers` |
| 22 | Certificación: `certificate_settings`, `certificate_sequences`, `certificates` (índice único por inscripción vigente), `certificate_credits` |
| 21 | Identidad única de persona: `persons`, `person_identities`, `person_consent_events`, `person_candidates`, `person_merges`, `contacts.persona_id` (con relleno desde los contactos) |
| 20 | Finanzas: `ledger_entries` (con relleno desde pedidos pagados), `commission_rules`, `commission_entries`, `commission_payouts`, `finance_access` |
| 19 | Eventos de dominio y coordinación académica: `domain_events`, `domain_deliveries`, columnas de apertura en `editions` (`min_students`, `run_status`, `coordinator_id`, `group_url`, `run_note`, `run_revision`), `enrollments.cancelled_at/cancel_reason`, `coordination_settings`, `edition_sessions`, `attendance`, `edition_resources` |
| 18 | Banco de evaluación: `eval_cases`, `eval_runs` (con siembra por marca) |
| 17 | Conectores: `messages.provider_ref`, `orders.checkout_url`, `connector_events` |
| 16 | Venta con pago simulado: `payment_settings`, `orders`, `receipts`, `enrollments`, `payment_events` |
| 15 | Canal simulado: columnas de entrega, categoría y botones en `messages`, `conversations.referral`, `channel_settings`, `channel_events` |
| 14 | Simulador de clientes: `simulator_runs`, `simulator_actors` |
| 13 | Respuestas v2: `reply_settings`, `knowledge_entries`, `knowledge_versions`, `reply_log` |
| 12 | Verificación en dos pasos: `user_mfa` |
| 11 | Festivos por marca: `operation_settings.holidays` |
| 10 | Consentimiento: `contact_consent`, `contact_consent_events` |
| 9 | Contactos: `contact_tags`, `contact_tag_links`, `contact_merges` |
| 8 | Recetas (4B): `automation_recipes`, `automation_recipe_versions`, `automation_runs` |
| 7 | Automatización durable (4A): `automation_settings`, `automation_global`, `automation_steps`, `automation_events`; `jobs.attempts/next_attempt_at/last_error` |
| 6 | Horarios/reparto, capacidad, objetivos de respuesta, transferencias, avisos, macros y sus ejecuciones |

Una migración publicada debe permanecer reproducible. Para el siguiente cambio estructural añade v7, con actualización desde v6, arranque repetido y persistencia tras reinicio. No borres/recrees tablas para incorporar una función. El helper de transacción usa `BEGIN IMMEDIATE`; no admite composición anidada ni espera asíncrona segura.

## Modelo de datos

### Identidad y alcance

- `users`: perfil, nombre/usuario, identificador de prueba, contraseña derivada, rol `customer`, `agent` o `admin`, y suspensión.
- `sessions`: hash de token, usuario y vencimiento. No se almacena el token de cookie en claro.
- `brand_members`: relación usuario–marca. Las consultas deben comprobar permisos actuales, incluso después de revocaciones.
- `team_invites`: hash del código, usuario exacto, marcas, vigencia, uso y revocación. Un uso y 24 horas.
- `recovery_tokens`: recuperación asistida individual, hash, vencimiento de 30 minutos y uso. No recupera administradores desde la interfaz.
- `preferences`: firma y disponibilidad `available`/`away`. Disponibilidad no equivale a presencia conectada.

### Contacto, interés y conversación

```text
marca ── contacto ── oportunidad (curso + edición)
                         │
                  conversation_opportunities
                         │
                una o varias conversaciones
                         │
                     mensajes
```

Un contacto pertenece a una marca; puede vincularse a un perfil mediante `source_user_id` o ser manual. Una persona que interesa a distintas marcas no implica acceso cruzado a sus fichas.

- `opportunities`: etapa comercial, responsable, curso/edición, motivo de pérdida, revisión y última oferta compartida. Hay como máximo un interés activo por contacto/curso/edición. Ganada/perdida son cierres de prueba.
- `conversation_opportunities`: cada conversación enlaza una oportunidad; una oportunidad puede reunir chats de varios canales.
- `conversations`: cliente, marca, curso/edición, canal, modo de atención, estado, responsable y marcas de lectura. El campo heredado `stage` no vuelve a ser la autoridad comercial.
- `messages`: secuencia para paginar, UUID, emisor, texto, adjunto, referencia idempotente y snapshots de flyer/oferta.
- `attachments`: metadatos y archivo protegido por el acceso a su conversación.
- `tasks`: oportunidad/marca, título, responsable, vencimiento, revisión y estado `open`, `done` o `cancelled`.
- `internal_notes`: contacto/marca/autor/texto. No forman parte de los mensajes del cliente.
- `crm_events`: historial por oportunidad con autor, tipo, detalles y secuencia. Conserva los eventos importables de `opportunity_events`; no inventa cambios de tareas anteriores a v0.3.

Cerrar una oportunidad cancela tareas abiertas. Cerrar un chat es una acción diferente. Cambiar el responsable de una oportunidad afecta sus chats abiertos y tareas según las reglas compartidas; no lo resuelvas modificando sólo una columna de conversación.

### Catálogo y oferta

- `courses`: contenido general del curso. Sus campos antiguos de fecha/precio se conservan por compatibilidad.
- `editions`: curso/marca, nombre, inicio/fin, zona IANA, docente, modalidad, ubicación, enlace, precio entero en centavos, moneda, cupos informativos, estado y revisión. Las ediciones heredadas usan `edition-<courseId>`.
- `promotions`: edición/marca, nombre, precio, inicio/fin, estado y revisión. No puede solaparse otra promoción publicada de esa edición ni terminar después del inicio del curso.
- `library_files`: archivo inmutable por UUID, nombre de almacenamiento o `builtin_id`, MIME, tamaño, autor y fecha.
- `flyers`: marca/curso/edición/promoción opcional, archivo, canal, vencimiento, aprobación, revisión y correspondencia comercial guardada en `binding`.
- `content_templates`: alcance por marca/curso/edición/canal, escenario, cuerpo, flyer opcional, estado y revisión.
- `catalogue_events`: versión/snapshot de cada entidad, acción, autor y secuencia.

`messages.commercial_snapshot` conserva la oferta al enviar. `flyer_snapshot` identifica los bytes históricos. `opportunities.offer_snapshot` permite consultar la última oferta del interés. Editar el catálogo nunca debe reescribir esos mensajes.

El precio válido se calcula al preparar y al enviar. Un flyer estático aprobado deja de corresponder si cambia su curso/edición/promoción; también se valida caducidad. La revisión visual del texto dentro de una imagen es humana: no hay OCR. Si no hay flyer válido para respuestas automáticas, existe una ficha SVG de respaldo con los datos actuales.

Variables de plantilla implementadas: `nombre`, `marca`, `curso`, `edicion`, `fecha`, `docente`, `modalidad`, `precio`, `precio_regular`, `promocion`, `vigencia`, `temario`, `enlace`, `cupo`, mediante `{{variable}}`. Las variables desconocidas se rechazan. Un precio escrito literalmente en una plantilla no se convierte automáticamente en variable: revisar su coherencia al aprobar.

### Operación

| Tabla | Datos centrales |
| --- | --- |
| `operation_settings` | Una política por marca: reparto/SLA habilitados, zona, semana de horarios, miembros, objetivos 30/60 minutos iniciales, revisión |
| `routing_limits` | Capacidad global por usuario, por omisión **30** chats abiertos (`DEFAULT_MAX_OPEN` en `server/operations.mjs`), configurable por persona en Operación → Equipo hasta 100; revisión |
| `service_state` | Una fila por chat: prioridad, comienzo de espera, primera respuesta humana, vencimiento, snapshot de política, revisión y último responsable |
| `operation_events` | Historial de operación/configuración con marca, conversación opcional, autor y secuencia |
| `transfers` | Origen/destino/contexto, solicitante, estado, decisión y vencimiento; sólo una pendiente por chat |
| `notifications` | Destinatario, marca/chat, tipo, título, lectura y clave de evento; deduplicación por usuario/evento |
| `macros` y `macro_versions` | Acciones manuales configuradas, activación y versiones inmutables |
| `operation_requests` | Resultado por actor y `client_ref`, tipo y destino; permite repetir una petición sin duplicar sus efectos |
| `domain_events` | Índice común de hechos: `seq`, `id`, `type`, marca, `entity_kind`/`entity_id`, `payload` (JSON breve), actor, `source`, `dedupe_key` única, fecha. Referencia al detalle de cada módulo, no copia |
| `domain_deliveries` | Entrega por evento y suscriptor: estado pendiente/entregada/fallida, intentos, próximo intento, error |
| `coordination_settings` | Por marca: automatización activa (apagada por omisión), abrir al llegar al mínimo, horas de anticipación del recordatorio, revisión |
| `edition_sessions` | Sesión de una apertura: número, título, inicio, duración, enlace y proveedor de videollamada, grabación, estado, recordatorio enviado, revisión |
| `attendance` | Una marca por sesión e inscripción: presente/ausente/retardo/justificado, nota, quién y cuándo |
| `edition_resources` | Materiales, grabaciones y enlaces de una apertura (o de una sesión), por enlace o archivo de biblioteca |
| `ledger_entries` | Libro de ventas: `sale`/`refund`, marca, pedido, inscripción, cliente, curso, edición, vendedor, importe con signo, método, referencia del proveedor, evento, fecha y día (zona de la empresa), `dedupe_key` única |
| `commission_rules` | Regla por rol (consultora/vendedor) y marca (o empresa si `brand_id` es nulo): porcentaje en centésimas, cuota fija, revisión |
| `commission_entries` | Comisión por línea y rol con la regla aplicada (base, porcentaje, cuota), beneficiario, estado devengada/pagada y liquidación |
| `commission_payouts` | Liquidación: rol, marca, vendedor, total, líneas, nota, quién y cuándo |
| `finance_access` | Personas del equipo con función de contadora y si pueden marcar comisiones pagadas |
| `persons` | Persona única: nombre, teléfono E.164, correo, perfil del laboratorio, consentimiento vigente (estado, origen, nota, actor, marca donde se registró, fecha), revisión |
| `person_identities` | Identidad única en la empresa (`profile`/`phone`/`email` + valor) → persona |
| `person_consent_events` | Historial de consentimiento de la persona con la marca donde se registró |
| `person_candidates` | Pares de personas por revisar (mismo nombre o identidad en conflicto): pendiente, descartada o fusionada |
| `person_merges` | Fusiones de personas con snapshot de la absorbida |
| `certificate_settings` | Por marca: emisión automática al cerrar, asistencia mínima, emisor, firma, logotipo, color, créditos activados, revisión |
| `certificate_sequences` | Último folio por año (`IPCI-AAAA-NNNNN`) |
| `certificates` | Certificado: folio único, código de verificación, inscripción (una vigente), persona, contacto, curso, edición, titular y textos congelados, asistencia, horas, emisión (quién, cómo), estado vigente/revocado con motivo, snapshot, verificaciones |
| `certificate_credits` | Movimientos de créditos por marca (compras, ajustes, emisiones) |
| `content_access` | Funciones de contenido por persona: diseño y/o aprobación |
| `event_templates` | Por marca y evento: plantilla aprobada mapeada, activa o pausada, revisión |
| `template_variants` | Variantes propuestas por el adaptador de IA: tono, texto, proveedor, estado por decidir/aceptada/rechazada, plantilla creada |
| `content_sheets` | Ficha SVG por edición con clave de versión (curso, edición, promoción) |
| `session_payments` | Por sesión e inscripción con plan por sesión: pendiente, pagada (pedido y fecha) o condonada (quién y motivo); importe tomado del precio por sesión al crearse |
| `quick_replies` | Respuesta rápida: alcance (personal de una persona o de una marca), atajo, nombre, texto, revisión, veces usada y archivado |
| `push_keys`, `push_subscriptions`, `push_prefs` | Clave VAPID del servidor (la privada nunca sale por la API), dispositivos con notificaciones de cada persona (endpoint, claves del navegador, último envío, fallos) y grupos de avisos que quiere recibir |
| `campaign_settings`, `campaigns`, `campaign_recipients`, `campaign_events` | Ajustes por marca (apagado, separación mínima, ritmo, público máximo), campañas con su segmento y estado, membresía de destinatarios ligada a su paso durable y bitácora. El estado de cada envío se lee del paso y del mensaje, no de contadores |
| `legacy_batches`, `legacy_records` | Lote importado (marca, formato, archivo, conteos, quién) y registros históricos del IPCIL: curso, apertura, alumno, venta o certificado, con persona y contacto ligados, importe, fecha, estado, folio y datos originales |
| `surveys`, `survey_invites`, `survey_answers` | Encuesta por sesión realizada o apertura (abierta/cerrada, origen manual o automático); invitación con token único por inscrito, enviada y respondida; respuesta: tres calificaciones 1–5, recomendación 0–10 y comentario |

Los importes se almacenan como centavos enteros. Los instantes se guardan como milisegundos UTC; los horarios laborales se interpretan con la zona IANA de la marca. No uses la zona del dispositivo para interpretar fechas de una edición al guardar.

## Contratos HTTP

Todas las rutas `/api` salvo health y autenticación inicial requieren sesión. Las mutaciones exigen `Origin` permitido. El cuerpo es JSON, también para adjuntos en base64. Para el payload exacto y respuestas usa los formularios actuales y las pruebas, no supongas una API REST genérica.

| Grupo | Rutas actuales |
| --- | --- |
| Acceso | `POST /api/auth/register`, `/login`, `/recover`, `/logout`; `GET /api/bootstrap` |
| Perfil | `POST /api/profile`, `/api/password`, `/api/team/accept` |
| Equipo | `GET /api/team`; `POST /api/team/invites`, `/api/team/recovery`; `DELETE /api/team/invites/:id`; `PATCH /api/team/members/:id` |
| Contactos | `GET /api/crm`; `POST /api/crm/contacts`; `GET/PATCH /api/crm/contacts/:id`; `POST /api/crm/contacts/:id/notes` |
| Seguimiento | `POST /api/crm/opportunities`, `/api/crm/tasks`; `PATCH` por `/:id`; `GET /api/crm/opportunities/:id/history` |
| Conversaciones | `GET/POST /api/conversations`; `GET /api/conversations/:id`; `GET/POST /api/conversations/:id/messages`; `POST /api/conversations/:id/read`, `/action`, `/template` |
| Archivos | `GET /api/files/:id`, `/api/messages/:id/flyer`, `/api/courses/:id/flyer`, `/api/library/files/:id` |
| Consulta comercial | `GET /api/courses/:id/editions`; `GET /api/catalogue`; `GET /api/conversations/:id/materials` |
| Material al chat | `POST /api/conversations/:id/materials/preview` y `/materials/send` |
| Edición del catálogo | `POST /api/catalogue/files`, `/preview`; `POST /api/catalogue/{courses,editions,promotions,flyers,templates}` y `PATCH` por `/:id` |
| Estado/versiones | `POST /api/catalogue/{entidades}/:id/archive`; `/approve` para flyers/plantillas; `GET /api/catalogue/{course,edition,promotion,flyer,template}/:id/history` |
| Cola/avisos | `GET /api/operations/queue`, `/notifications`; `POST /api/operations/notifications/read` |
| Política/capacidad | `GET/PATCH /api/operations/brands/:id`; `GET /api/operations/brands/:id/history`; `PATCH /api/operations/members/:id/limit` |
| Contexto de chat | `GET /api/operations/conversations/:id` y `/history` |
| Acciones de atención | `POST /api/operations/conversations/:id/{take,release,priority,notes,transfer,macro-preview,macro-run}` |
| Transferencias | `POST /api/operations/transfers/:id/{accept,decline,cancel}` |
| Macros | `GET/POST /api/operations/macros`; `PATCH /api/operations/macros/:id`; `GET /api/operations/macros/:id/history` |
| Automatización (admin) | `GET /api/automation`, `/steps`, `/steps/:id/events`; `POST /steps/:id/retry|cancel`; `PATCH /brands/:id`, `/global` |
| Consentimiento | `GET/PUT /api/crm/contacts/:id/consent` (reactivar una baja: administración con motivo) |
| Respuestas automáticas | `GET /api/replies/settings`, `PATCH /api/replies/brands/:id` (admin), `GET/POST /api/replies/knowledge`, `PATCH /knowledge/:id`, `POST /knowledge/:id/approve|archive` (admin), `GET /knowledge/:id/history`, `POST /api/replies/test`, `GET /api/replies/provider`; `GET /api/conversations/:id/replies`, `POST /api/conversations/:id/replies/dismiss` |
| Verificación en dos pasos | `POST /api/auth/mfa` (segundo paso del acceso); `GET /api/mfa`, `POST /api/mfa/setup|enable|disable|recovery-codes`; admin: `GET /api/mfa/members`, `POST /api/mfa/reset/:id` |
| Analítica | `GET /api/analytics?days=&brand=&tz=` |
| Etiquetas y contactos | `GET/POST /api/crm/tags`; `PATCH/DELETE /api/crm/tags/:id` (admin); `PUT /api/crm/contacts/:id/tags`; `GET /api/crm/duplicates?brand=`; `POST /api/crm/contacts/merge-preview`, `/merge` (admin); `GET /api/crm/export/contacts.csv`, `/opportunities.csv` (admin) |
| Respaldos (admin) | `GET /api/backups`; `POST /api/backups/run` |
| Coordinación | `GET /api/coordination?brand=&status=`; `PATCH /api/coordination/brands/:id` (admin); `GET/PATCH /api/coordination/editions/:id`; `POST /editions/:id/status|sessions|resources`; `PATCH /api/coordination/sessions/:id`; `POST /sessions/:id/meet|done|cancel`; `PUT /sessions/:id/attendance`; `DELETE /api/coordination/resources/:id`; `POST /api/coordination/enrollments/:id/cancel` |
| Contenido | `GET /api/content/me`; `GET /api/content/events?brand=`; `PUT /api/content/events/:brand/:event` (aprobación); `GET/PUT /api/content/access` (admin); `GET/POST /api/content/templates/:id/variants`; `POST /api/content/variants/:id/accept|reject`; `GET /api/content/sheets/:edition.svg`; `POST /api/content/sheets/:edition/flyer` |
| Núcleo compartido | `GET /api/core` (estado, contadores, sobres recientes); `GET /api/core/recent`; `POST /api/core/replay` {fromSeq}; `POST /api/core/retry`; `POST /api/core/ping` (todas admin); saliente: `POST CORE_SINK_URL` con `X-Nucleo-Version/Timestamp/Signature/Event` |
| Bandeja con etiquetas (equipo) | `GET /api/conversations?tag=<id>` filtra por etiqueta del contacto (se combina con `brand`, `channel`, `filter` y `q`; un valor que no sea identificador se ignora); cada conversación trae `contact_id` y `tags:[{id,name,color}]` sólo para el equipo; el botón del chat guarda con `PUT /api/crm/contacts/:id/tags` |
| Respuestas rápidas (equipo) | `GET/POST /api/quick-replies` (`clientRef` idempotente; `scope:"brand"` sólo administración); `PATCH /api/quick-replies/:id` (`expectedRevision`); `DELETE` (archiva); `POST /api/quick-replies/:id/render` {conversationId} → `{text}` sin enviar. Cliente 403 |
| Notificaciones push (equipo) | `GET /api/push/config` (clave pública, dispositivos propios, grupos); `POST /api/push/subscribe` {subscription, userAgent} y `/unsubscribe` {endpoint}; `PUT /api/push/prefs` {groups}; `POST /api/push/test` (429 si se repite en menos de 5 s). Estáticos: `/sw.js`, `/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, `/push.js`. Cliente 403; `PUSH_DISABLED=1` → 503 |
| Portal por roles (equipo) | `GET /api/portal/me?days=&brand=&person=` (`days` 1–400; `person` sólo administración) → `{person, period, scope, sales, commissions, pipeline, coordination, alerts, people, notes}`; sólo lectura (otro método: 405); cliente 403, sin sesión 401. `GET /api/portal/team?days=&brand=` (sólo administración) → `{period, scope, rows[], totals, notes}` con una fila por persona del equipo y sus ventas, cartera, atención (de `operation_events`) y avisos de aperturas |
| Campañas (admin) | `GET/PATCH /api/campaigns/settings[/:brand]`; `GET/POST /api/campaigns` (`clientRef` idempotente); `GET/PATCH /api/campaigns/:id` (`expectedRevision`, sólo borradores); `POST …/preview` (sin efectos), `…/schedule` {expectedRevision, confirmAudience, scheduledAt?}, `…/cancel`; `GET …/recipients?state=`, `…/events` |
| Históricos IPCIL | `GET /api/legacy?brand=` (lotes y totales); `GET /api/legacy/format`; `GET /api/legacy/records?brand=&kind=&q=`; `POST /api/legacy/preview` y `POST /api/legacy/apply` {brandId, format: json|csv, kind, content, filename, note}; `DELETE /api/legacy/batches/:id` (todas admin); `GET /api/persons/:id` incluye `legacy`; `GET /api/finance` incluye `legacy` |
| Pagos por sesión y encuestas | `POST /api/conversations/:id/orders` acepta `plan` (`full`/`per_session`); `POST /api/coordination/sessions/:id/charge` {enrollmentId}; `POST /api/coordination/sessions/:id/waive` {enrollmentId, note} (administración o responsable); `POST /api/coordination/editions/:id/surveys` {kind: session|edition, sessionId}; `GET /api/surveys/:id.csv`; `POST /api/surveys/:id/close`; públicas sin sesión: `GET/POST /encuesta/<token>` (HTML), `GET/POST /api/survey/<token>` (JSON) |
| Certificados | `GET /api/certificates?brand=&q=&status=`; `GET /api/certificates/:id(.svg)`; `POST /api/certificates/:id/revoke`; `GET /api/certificates/editions/:id`; `POST /api/certificates/editions/:id/issue`; admin: `PATCH /api/certificates/brands/:id`, `GET/POST /api/certificates/brands/:id/credits`; públicas sin sesión: `GET /verificar/:folio` (nombre abreviado), `GET /verificar/:folio/:codigo(.svg)` (completo y SVG), `GET /api/verify/:folio?code=` (60/min por IP) |
| Personas | `GET /api/persons?brand=&q=`; `GET/PATCH /api/persons/:id`; `PUT /api/persons/:id/consent`; admin: `GET /api/persons/candidates`, `POST /candidates/:id/dismiss`, `POST /api/persons/merge-preview`, `/merge` |
| Finanzas | `GET /api/finance/me`; `GET /api/finance?from=&to=|days=&brand=&group=`; `GET /api/finance/ledger(.csv)`; `GET /api/finance/commissions(.csv)?status=&role=`; `POST /api/finance/payouts`; `GET /api/finance/rules`; admin: `PUT /api/finance/rules`, `POST /api/finance/commissions/recompute`, `POST /api/finance/refunds`, `GET/PUT /api/finance/access` |
| Eventos de dominio (admin) | `GET /api/events?brand=&type=&entity=&entityId=&q=&before=&limit=`; `GET /api/events/types`; `GET /api/events.csv`; `GET /api/events/:seq`; `POST /api/events/:seq/retry` |
| Importación (admin) | `GET /api/catalogue/import/template`; `POST /api/catalogue/import/preview`, `/apply` |
| Recetas (admin) | `GET/POST /api/automation/recipes`; `GET/PATCH /recipes/:id`; `POST /recipes/:id/publish|pause|simulate`; `GET /recipes/:id/history|runs` |
| Compatibilidad y métricas | `POST /api/brands`, `/api/catalog`; `GET /api/metrics` |
| Disponibilidad | `GET /api/health`, público; consulta básica de DB, no diagnóstico completo |

En esta tabla, las alternativas entre llaves son segmentos concretos, no una cadena literal. Las abreviaturas `/login`, `/read`, etc. conservan el prefijo de su fila.

### Paginación y conflictos

- Bandeja: páginas de 50, cursor por `updated_at` e identificador; búsqueda normalizada en servidor, incluido texto antiguo. Bootstrap sólo resume 300 chats.
- Mensajes: páginas de 150 con `before` por secuencia; búsqueda dentro de un chat, páginas de 50.
- Historial comercial/operativo: cursor por secuencia. Avisos: cursor por fecha **y** identificador para no omitir eventos con la misma fecha.
- Cola: páginas de 50 mediante `offset`; parte del filtrado todavía se hace en memoria. No equivale a escalabilidad comprobada.
- `expectedRevision` protege ediciones concurrentes de catálogo/operación. Seguimiento antiguo conserva compatibilidad con peticiones sin revisión; la interfaz actual sí la envía. No afirmes que todos los endpoints la exigen.
- `clientRef` se reutiliza al reintentar la misma acción. En las acciones nuevas tiene 16–100 caracteres alfanuméricos o guiones. Reutilizarla para otra acción/destino debe producir conflicto.
- `previewToken` representa los datos examinados. Si cambian la oferta, macro, conversación o responsabilidad relevantes, se debe previsualizar de nuevo.
- Estados habituales: 400 validación, 401 sin sesión, 403 rol no autorizado, 404 recurso no visible, 409 revisión/estado en conflicto, 429 límite de solicitudes.

Atención: `GET /api/operations/queue` llama a reconciliación. Si el reparto está activo, consultar la cola puede asignar trabajo; no es una lectura sin efectos operativos.

## Eventos, reglas y operación concurrente

Los mensajes se persisten por HTTP; WebSocket en `/realtime` comunica cambios, presencia, escritura y actualizaciones. El navegador vuelve a consultar el estado autorizado. No sustituyas el control en servidor por filtros visuales.

Cuatro temporizadores viven en el proceso (el cuarto, `automation.tick`, cada segundo, no hace nada mientras ninguna marca tenga automatización habilitada):

1. Trabajos de reglas cada 350 ms, hasta 15 vencidos por pasada. Una entrada del cliente suele programar una respuesta unos 700 ms después; cada trabajo corre en `processJob`: plan síncrono del motor v2, llamada opcional al proveedor de IA fuera de la transacción y confirmación con revalidación (un trabajo en vuelo no se vuelve a tomar). `jobs` es durable, y desde 4A reintenta con espera creciente y se cancela tras 5 fallos (`legacy_job_abandoned`); los pasos nuevos usan el motor de `automation.mjs`.
2. Reconciliación operativa cada segundo. Usa configuración y estado persistidos para reparto, vencimientos y avisos.
3. Heartbeat y limpieza de sesiones/límites cada 30 segundos. Una conexión TCP abierta no basta: se comprueba la sesión vigente.

Desde la Fase 1 y la Fase 2 hay más relojes: canal simulado (500 ms), pagos (30 s), simulador (1 s), respaldos (10 min), **entregas de eventos de dominio** (`events.tick`, 1 s: llama a los suscriptores fuera de transacción, con reintento) y **coordinación** (`coordination.tick`, 60 s: recordatorios de sesiones que entran en la ventana). Regla de los eventos de dominio: se **publican dentro de la transacción del módulo** (`events.publish` sólo inserta) y se **consumen fuera** (cada suscriptor abre su propia transacción); un suscriptor nunca debe asumir que corre una sola vez, por eso escribe con claves idempotentes (`client_ref`, `INSERT OR IGNORE`, actualizaciones condicionadas).

El reparto requiere modo humano, oportunidad abierta, horario elegible, miembro autorizado/configurado, disponibilidad, presencia y capacidad. Si no hay candidato, el chat espera. El responsable y las tareas del interés deben mantenerse coherentes entre canales.

Una transferencia mantiene al responsable original hasta aceptar. Al aceptar se revalida todo; vence en 24 horas. Cambiar permisos cancela transferencias incompatibles. La toma humana cancela trabajos automáticos pendientes; leer un mensaje no satisface el SLA. Una respuesta real de agente sí lo satisface. La espera iniciada conserva su política aunque después se edite el calendario.

Las macros son manuales. Previsualizar valida plantilla/canal/curso/oferta, etapa y asignación. Ejecutar vuelve a validar, aplica acciones y guarda resultado idempotente en una sola transacción. No permite retroceder etapas ni confirmar una venta. Reutiliza estas comprobaciones al construir recetas; no copies sólo el código que inserta mensajes.

## Seguridad existente y límites

Contraseñas con scrypt, cookies `HttpOnly`/`SameSite=Lax` y `Secure` en producción; sesiones de siete días. Validación de origen, cabeceras CSP y autorización actual por marca/propietario. Los archivos comprueban acceso a la conversación o a la biblioteca de la marca; no se sirven carpetas privadas directamente. Adjuntos de hasta 4 MB con comprobación básica de tipo/cabecera; esto no es un análisis antimalware.

No hay MFA, roles de supervisor, recuperación de administración en UI, gestión de consentimiento/baja/retención, antivirus de archivos, cuotas globales, limpieza de huérfanos, trazas distribuidas ni prueba de carga comercial. Los límites en memoria son de una instancia. La publicación de código no publica la DB; introducirla en Git o en un ZIP sí lo haría.

SQLite y el trabajador local requieren **una instancia**. Añadir réplicas sin diseñar datos compartidos, leases, presencia y distribución de eventos causaría inconsistencias. Evalúa PostgreSQL y una cola externa cuando el volumen/alta disponibilidad lo justifiquen; no presupongas que es necesario para un piloto de siete personas.

## Dónde empezar según el cambio

| Necesidad | Primera lectura | Regresión a cubrir |
| --- | --- | --- |
| Cambio de precio/flyer/plantilla | `catalogue.mjs` + `catalogue.test.mjs` | Vigencia, revisión, snapshot y bytes históricos |
| Etapa/tarea/responsable | `followup.mjs`, `crm.mjs` + `followup.test.mjs` | Sin retrocesos del bot, cierre, conflicto, alcance por marca |
| Atención/capacidad/transferencia | `operations.mjs` + `operations.test.mjs` | Grupo entre canales, simultaneidad, revocación y no reiniciar espera |
| Buscador/historial | `conversations.mjs`, rutas de mensajes | Resultados fuera de 300, cursor, permisos, tildes |
| Recetas/IA | Temporizador de `index.mjs`, operaciones y catálogo | Cancelación, duplicados, contexto vigente, fuentes y aislamiento |
| Acceso/despliegue | `index.mjs`, `crm.mjs`, runbook | Sesión/origen, volumen, versión y flujo autenticado |

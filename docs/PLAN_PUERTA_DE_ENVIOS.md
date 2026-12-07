# Puerta única de envíos

**Estado:** **publicado en `main` el 7 dic 2026** con el «Sí, publicar» del dueño (commit `d8a920d`; comprobado sin sesión: `/api/health` ok con el esquema `41+53.b41c6bbd`, `/crm` 200, `/api/send-gate` 401, `/mcp` 401; y con el conector real de GlobalVet: `salud_whatsapp` ya trae `puertaDeEnvios` activa con sus reglas, 0 plantillas y 0 frenos, y el número con calidad verde). Migración con nombre
`send-gate/0001-gate` (dos tablas propias, aditiva). Bloque 2 del rumbo «IA y conector primero» (el 1 fue la bandeja
«Por aprobar»). El 7 dic 2026 el dueño dejó la elección del siguiente bloque a criterio de quien construye («la que
tú creas conveniente»); se tomó éste porque es el requisito para encender cualquier envío automático en un número
real sin arriesgar la cuenta de Meta.

## Por qué

La reevaluación del 5 dic 2026 halló que cada vía de envío cuida lo suyo y ninguna cuida lo de todas:

1. **La baja hecha desde el propio WhatsApp no se registraba.** Meta avisa cuando una persona toca «detener
   promociones» en el chat del negocio (`user_preferences`); el CRM recibía el aviso y nadie lo atendía. La siguiente
   campaña o secuencia le habría vuelto a escribir.
2. **El paro por calidad sólo protegía a las difusiones.** Con el número en rojo o la cuenta restringida, las
   secuencias, la reactivación, la plantilla de aviso y «Enviar plantilla» seguían intentando.
3. **No había un tope común por persona.** Cada vía tenía el suyo (secuencias por marca, difusiones cada 72 horas) y
   nadie sumaba: una misma persona podía recibir una difusión, un paso de secuencia y una plantilla manual el mismo
   día, de una o de varias marcas. El límite de Meta es por portafolio, no por marca.

## Qué hace

Todo lo que sale por Meta ya pasaba por un solo punto (`connectors.mjs` envuelve `meta.send`; ahí vive el modo
escucha desde el cambio de número). En ese mismo punto se cuelgan ahora tres reglas que debe cumplir **todo mensaje
que inicia el negocio**, que en WhatsApp es toda plantilla, venga de donde venga: difusiones, secuencias,
reactivación, la plantilla de aviso con la ventana cerrada, «Enviar plantilla» del chat, un recorrido que manda una
plantilla y el resumen diario.

| Regla | Qué frena | A qué plantillas |
| --- | --- | --- |
| **Baja** | A quien pidió dejar de recibir promociones: en el chat, en su ficha o, nuevo, desde su propio WhatsApp. | Promociones (marketing) |
| **Salud** | Número o cuenta bloqueados, restringidos o en revisión de Meta, calidad del número en rojo, o problema con el método de pago. | Promociones |
| **Tope por persona** | Más de **2 promociones en 24 horas** o **6 en 7 días** a la misma persona, sumando todas las vías y todas las marcas. | Promociones |
| **Tope por persona** | Más de **8 plantillas de cualquier tipo en 24 horas** a la misma persona (freno de un bucle). | Todas |

El orden es ése: primero la baja (es de la persona), luego la salud (es de todos) y al final el tope. El motivo que
queda anotado es siempre el más estable.

**Lo que NO se frena.** Lo que se contesta dentro de la ventana de 24 horas —una persona del equipo o el asistente—
no pasa por estas reglas: es un mensaje de servicio y frenarlo dejaría a un cliente sin respuesta. Tampoco se frena
por un dato dudoso: un número «sin dato», «pendiente», «sin conexión» o en pausa en el CRM se deja pasar (un dato
atrasado no debe frenar un aviso, y Meta lo rechaza igual si es cierto). **Los avisos de utilidad nunca se frenan
por la salud**: lo que el CRM sabe de la cuenta llega por avisos de Meta y puede quedar viejo (una restricción que ya
se levantó, un pago que ya se arregló y que sólo se da por bueno cuando un mensaje cobrado se entrega); frenar un
aviso con ese dato lo dejaría sin salida, y si el problema es cierto Meta lo rechaza igual. Y **el límite diario del número no lo aplica la puerta**: es una cuenta
aproximada que Meta hace por su lado y que las difusiones ya respetan en su propia puerta, persona por persona.

**Una plantilla cuya categoría no se conoce se trata como promoción** (lo prudente).

**Un reintento cuenta una vez.** Cada envío lleva su llave (el mensaje del chat, el destinatario de una difusión): si
se reintenta, la puerta reutiliza su fila y no lo suma dos veces al tope de esa persona.

**Si la propia puerta falla, no frena.** Un error suyo (una consulta, la base ocupada) deja pasar el envío como antes
de que existiera y lo dice en el registro del servidor; los cuidados de cada vía siguen en su sitio.

**El equipo.** Los teléfonos del propio equipo (el del resumen diario de cada persona, la lista de prueba de un número
y los de `SEND_GATE_EXEMPT_PHONES`) no cuentan para el tope por persona; sí respetan la baja y la salud.

## La baja desde WhatsApp

El aviso `user.preference` del contrato de canal (stop / resume) ahora tiene quien lo atienda:

- **stop**: se anota en `wa_preferences` (la persona como huella con llave, nunca su teléfono) y se registra la baja
  en el consentimiento de sus contactos, con el origen «Lo fijó el cliente en su WhatsApp». Es una baja como cualquier
  otra: cancela los pasos pendientes de esa persona, se proyecta a sus contactos de otras marcas y la ven las
  audiencias, las campañas y las secuencias.
- **resume**: sólo deshace una baja **que vino de WhatsApp** y deja a la persona como estaba antes de ella (si
  aceptaba promociones, vuelve a aceptar; si no había dicho nada, queda sin registro). Nunca levanta una baja pedida
  por mensaje o registrada por el equipo. Si la persona detuvo las promociones en WhatsApp y **además** lo pide por
  mensaje («baja») o el equipo lo registra, ese pedido expreso deja la baja asentada como suya y «reanudar» ya no la
  levanta. Y reanudar en un número no levanta nada mientras la mantenga en otro número de la empresa.
- Un aviso más viejo que lo ya anotado no mueve nada.
- Si el aviso llega sólo con el identificador de usuario de WhatsApp (sin teléfono), se anota también bajo los
  teléfonos que el CRM ya le conoce a esa persona, porque los envíos suelen ir por teléfono.

## Qué ve cada quien

- **En el chat.** Un mensaje que la puerta frenó queda «no entregado» con su motivo en palabras («No salió: esta
  persona ya recibió hoy las promociones que permite el tope por persona»). En «Enviar plantilla» el motivo se dice
  **antes**: la plantilla aparece apagada con su porqué y el envío se rechaza sin guardar nada.
- **En una difusión.** Por la baja o el tope, el destinatario queda fallido con ese motivo y **no cuenta para la tasa
  de fallos** de la campaña (no es un fallo del envío). Por la salud del número o de la cuenta, el destinatario vuelve
  a la cola y **la campaña se detiene con su motivo**, igual que ante el mismo aviso de Meta: nadie se pierde.
- **Por el conector.** `salud_whatsapp` trae ahora `puertaDeEnvios`: las reglas vigentes, cuántas plantillas salieron
  y cuántas frenó en 24 horas y en 7 días, por motivo, y cuántas personas detuvieron las promociones desde WhatsApp.
  Sólo cifras.
- **Ruta.** `GET /api/send-gate?brand=<id>` (con sesión y permiso de conectar WhatsApp en la marca): lo mismo, más los
  últimos 20 frenos (plantilla, categoría, motivo y hora; nunca la persona). **No hay pantalla nueva**: una tarjeta en
  la pantalla de salud del número queda para después, con maqueta.

## Cómo se ajusta

Variables de entorno (Railway); sin ellas valen los números de la tabla:

| Variable | Qué fija | De fábrica |
| --- | --- | --- |
| `SEND_GATE_MARKETING_PER_DAY` | promociones por persona en 24 horas | 2 |
| `SEND_GATE_MARKETING_PER_WEEK` | promociones por persona en 7 días | 6 |
| `SEND_GATE_TEMPLATES_PER_DAY` | plantillas de cualquier tipo por persona en 24 horas | 8 |
| `SEND_GATE_EXEMPT_PHONES` | teléfonos del equipo que no cuentan para el tope, separados por coma | (ninguno) |
| `SEND_GATE` | `0` apaga la puerta entera (emergencia) | encendida |

Un tope en `0` quita ese tope. Un valor que no es un entero de 0 a 10 000 se ignora.

## Dónde vive

- `server/lib/send-policy.mjs`: las reglas, puras (`decide`, `capsFrom`, `gateEnabled`, `describeRules`).
- `server/modules/send-gate/`: el módulo. Cuelga la regla en `connectors.addSendGate`, atiende
  `connectors.on('user.preference')`, ofrece `check()` a otros módulos (la misma decisión sin anotar nada) y
  `summary()`. Reloj de limpieza cada 6 horas.
- `server/migrations/named/send-gate/0001-gate.mjs`: `wa_preferences` y `send_gate_log` (cada plantilla que llegó a
  la puerta: `passed`, `rejected` si Meta la rechazó con claridad —no cuenta para el tope— o el motivo del freno; se
  borra a los 35 días).
- `server/connectors.mjs`: `addSendGate(fn)` (reglas adicionales en el punto único de salida, con aviso del
  resultado y la llave del envío, `sendKey`) y `peerHash` en lo que devuelve.
- `server/contacts.mjs`: `recordPreference(contactIds, value)`; un pedido expreso de baja (mensaje del cliente o del
  equipo) sobre una baja que sólo constaba por WhatsApp la deja asentada (`fromWhatsApp`).
- `server/modules/wa-templates/module.mjs`: `gateBlock` (avisar antes en «Enviar plantilla»).
- `server/modules/broadcasts/`: un freno por baja o tope es `fail_kind='gate'` y no cuenta como fallo de la campaña;
  uno por salud reencola al destinatario y detiene la campaña (`GATE_STOPS`).
- `server/lib/mcp-insights.mjs`: `puertaDeEnvios` en `salud_whatsapp`.

## Límites conocidos

- **Lo automático dentro de la ventana no se frena.** Un paso de secuencia o un recordatorio de recorrido que sale
  como texto libre dentro de las 24 horas es un mensaje de servicio y la puerta no lo mira, aunque el número esté en
  rojo. Fuera de la ventana todo es plantilla y sí pasa por la puerta.
- **La puerta no decide el consentimiento que falta.** Una promoción a quien nunca aceptó la siguen frenando las vías
  que ya lo hacían («Enviar plantilla», difusiones, campañas, secuencias); la puerta añade la red de la **baja**.
- **Las plantillas de utilidad salen a quien pidió la baja** (son avisos de su propia compra o clase), como antes.
- **El tope cuenta lo que pasó la puerta**, no lo entregado: un envío en duda (red, tiempo de espera) cuenta; un
  rechazo claro de Meta no.
- **Los topes son los mismos para todas las marcas** y se cambian en Railway, no en una pantalla.
- **Si se pierde la llave de huellas** (`peer.key`, al restaurar un respaldo sin ella) los contadores del tope
  empiezan de cero y la red de `wa_preferences` deja de casar; la baja sigue en el consentimiento del contacto, que no
  depende de la llave.
- Quien no comparte su teléfono (identificador de usuario) y de quien el CRM tampoco conoce uno queda anotado en
  `wa_preferences`, pero no hay contacto que actualizar hasta que se le encuentre por teléfono.
- El paro de una difusión por la salud que detecta la puerta (a media campaña) no tiene prueba propia: se apoya en el
  mismo `stop` que ya usan los avisos de Meta.
- Los dos primeros números de los topes los propuso quien construyó el bloque, con el criterio del dueño de «máximo
  cuidado con Meta»: no salen de una página oficial de Meta (Meta aplica además su propio límite por persona, que no
  publica).

## Probado

`test/send-gate.test.mjs`: las reglas puras (orden, categorías, lo que no frena, el equipo, topes en 0); el módulo
sobre una base temporal (tres intentos del mismo mensaje dejan una sola fila, un reintento días después cuenta desde
ese momento, reintentar no choca con el tope que el propio envío llenó, y con la tabla rota el envío sigue y queda
dicho en el registro); y, de punta a
punta con el Meta de mentira: la baja que llega por `user_preferences` mientras una promoción espera su turno la frena
**en el punto único de salida** (a Meta no llega), queda en el contacto con su origen y sin el teléfono en la tabla
nueva; al reanudar vuelve a como estaba; la tercera promoción del día no sale y los avisos de utilidad sí; un rechazo
claro de Meta no cuenta para el tope; con la calidad en rojo las promociones se apagan para todos y los avisos siguen;
quien detuvo las promociones en WhatsApp y además escribe «baja» sigue de baja aunque luego toque «reanudar»; y la
ruta sólo da cifras. Una revisión independiente del código dejó seis hallazgos, todos corregidos. No se probó contra Meta de verdad ni con sesión en producción.

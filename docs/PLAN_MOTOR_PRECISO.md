# Motor de respuestas más preciso (11 nov 2026)

Publicado en `main` (11 nov 2026). Sin esquema nuevo.

## Por qué

Con Claude ya funcionando en producción, el usuario preguntó si el motor tiene algún reconocimiento o aproximación para no gastar tokens de más. Lo tiene, y se midió:

1. **Reglas de intención** (`PATTERNS` en `server/replies.mjs`): saludo, precio, fechas, temario, inscripción, pago, asesor… Contestan con el catálogo. Cero tokens.
2. **Conocimiento aprobado** (`bestMatch`, parecido ≥ 50 %, y el tema reconocido). Cero tokens.
3. **Claude**, sólo si nada de lo anterior aplica **y** hay conocimiento relacionado que mandarle (`server/retrieval.mjs`: BM25 con sinónimos del negocio, las más relevantes y con tope de caracteres). Si nada del conocimiento se parece, no se llama: se da la respuesta genérica y la pregunta queda como hueco de conocimiento.

Además: tope mensual de llamadas (`AI_MONTHLY_CALL_LIMIT`), tope opcional de tokens (`AI_MONTHLY_TOKEN_LIMIT`), esfuerzo bajo y respuestas cortas.

## Lo que se midió

Banco de 49 frases realistas contra el conocimiento de prueba de GlobalVet (motor simulado, sin gasto):

| | Antes | Después |
|---|---|---|
| Llegan a la IA | 6 de 49 | 7 de 49 |
| Ruta distinta a la esperada | 14 | 6 |
| De ésas, **respuesta equivocada** dada por reglas | 8 | 0 |

El gasto ya era bajo. El problema real eran reglas demasiado amplias que **contestaban mal sin costo**:

| Frase | Antes | Ahora |
|---|---|---|
| «¿El curso vale la pena?» | precio (por «vale») | sin intención: conocimiento, IA o genérica |
| «¿Qué voy a saber hacer cuando termine?» | fechas (por «cuando») | sin intención |
| «¿Cuándo me mandan el link de la clase?» | fechas | sin intención |
| «¿Cuánto tiempo tengo para pagar?» | «¿Cuánto dura el curso?» | pago |
| «¿Quién da el curso?» | «¿Para quién es el curso?» | ficha de la edición (docente) |
| «¿A qué hora son las clases?» | «¿Cuánto dura el curso?» | ficha de la edición |
| «¿Me pueden llamar?» | respuesta genérica | pasa a una persona |
| «¿Aplica para alguien que apenas empieza?» | pasaba a una persona (por «alguien») | sin intención |

Las 6 diferencias que quedan no son respuestas falsas: «¿Hay descuentos?» responde la promoción vigente del catálogo; cuatro preguntas sin nada parecido en el conocimiento reciben la respuesta genérica (y quedan como hueco, sin gastar); y el plazo de pago recibe la información general de pago.

## Qué cambió

- `PATTERNS`: reglas más estrechas para precio, fechas, duración, asesor y agradecimiento; nuevas formas de inscripción («cómo me apunto», «quiero entrar»), promo, docente, hora, plataforma y «¿se graba?». Una regla puede llevar una condición (4.º elemento). «apuntes» no es «apuntarme».
- `fromKnowledge`: con un tema reconocido no se usa una respuesta aprobada de **otro** tema reconocido aunque se parezca en palabras.
- Chat: los mensajes que redactó la IA dicen **«Automatización · IA»** (antes todos decían «Reglas»). `messageList` añade `ai_drafted` a partir de `reply_log` (motivo «Proveedor de IA: …»).
- `test/replies-intents.test.mjs`: el banco de frases como prueba, para que una regla futura no vuelva a ensancharse sin que se note.

## Ajuste posterior: «ya pagué»

Visto en producción el mismo día: «ya pagué, ahora qué hago» recibía las formas de pago. Ahora recibe un acuse con el estado de su pedido y pasa a una persona; nunca se confirma un pago desde el asistente (rama `fix/aviso-de-pago`).

## Para gastar todavía menos

- **Aprobar más respuestas** (Catálogo → Conocimiento, y las «preguntas sin respuesta»): cada una deja de llegar a la IA.
- `AI_MONTHLY_TOKEN_LIMIT` en Railway para un tope de tokens.
- `AI_MODEL=claude-haiku-5-5` es mucho más económico; responde con menos criterio. Es decisión del negocio.

## Pendiente

- Medir con el conocimiento real de cada consultora (este banco usa el de prueba).
- Proponer como borrador de conocimiento las respuestas que redacta la IA, para que una persona las apruebe y dejen de costar.

## Frases reales de GlobalVet · 1 dic 2026

De los 30 casos del banco de evaluación sacados de la exportación real de chats (25,952 chats, feb–dic 2026), tres caían en «unknown» por las reglas de intención: «¿cuáles son los requisitos?» (la regla decía `\brequisito\b` y el plural no entraba), «lo puedo tomar sin ser veterinaria» (`sin ser veterinari@/médic@/profesional/técnic@`, `(puedo|podría|se puede) tomarlo sin` → `requirements`) y «tiene alguna lista de sus cursos para poder elegir alguno» (`lista/listado/catálogo/oferta de (sus|los|tus) cursos` → `courses`). Las tres están en el banco de frases. Evaluación local con los 47 casos: 37/47 → 40/47; lo que falta es conocimiento que el demo no tiene y «acceso», que por diseño sólo aplica con inscripción o pago.

## Faltas de dedo y frases reales · 8 dic 2026

En la prueba con teléfonos propios, «Si quiero inscibirme» (sin la «r») recibió «Perdona, no logré darte una buena respuesta. ¿Quieres que te pase con una persona del equipo…?». Tres causas, leídas en producción (sólo lectura):

1. **La regla no reconoce la palabra mal escrita.** Las reglas de intención comparan palabras exactas; con una letra de menos el mensaje cae en `unknown`.
2. **El «2» de antes contaba como «no se entendió».** Elegir un curso de la lista con «2» se registra con intención `unknown` (el curso se cambia y sale la ficha), y esa fila sumaba a la cuenta de mensajes sin respuesta. Con el tope en 2, el siguiente mensaje sin entender ya ofrecía pasar con una persona.
3. **La IA no entra en ese caso.** Sólo se consulta cuando alguna respuesta aprobada del conocimiento se parece a la pregunta (así se cuida el gasto). Una frase sin parecido no llega a la IA. Esto no cambia en este bloque: lo resuelve el siguiente ([PLAN_IA_LEE_EL_MENSAJE.md](PLAN_IA_LEE_EL_MENSAJE.md)).

### Qué cambió

- **Corrector de faltas de dedo** (`server/lib/typos.mjs`, `fixTypos`, dentro de `clean()` en `server/replies.mjs`): antes de aplicar las reglas se corrigen sólo las palabras que deciden la intención (inscribirme, información, temario, horario, certificado, constancia, descuento, transferencia, comprobante, grabación, presencial…): una letra de menos, de más, cambiada o dos cambiadas de lugar; dos diferencias sólo en las palabras largas de inscripción; una lista de errores cortos frecuentes («holq», «presio», «kiero», «gravadas»); y letras repetidas («holaaa») sólo cuando así sale una palabra conocida. Lo demás queda como llegó: nombres de cursos, apellidos y direcciones no se tocan, y una lista de palabras de verdad que se parecen a una clave («escribirme», «inscribí», «deposité», «presencia», «gratis») nunca se «corrige». No toca lo que se guarda del mensaje: sólo cómo se lee para elegir la regla.
- **Frases reales que faltaban en las reglas**: «¿aún está disponible?», «¿todavía se puede?» (cupo), «¿dónde se ubican?», «¿de dónde son?», «¿cómo son las clases?» (modalidad), «¿es sólo para veterinarios?», «no soy veterinaria», «¿a quién está dirigido?», «¿conocimientos previos?» (requisitos), «¿a qué cuenta?», «¿dónde se paga?», PayPal y «para transferir» (pagos), «¿cuánto cuestan?», «¿es gratis?» (precio), «¿qué tiempo dura?», «¿es sólo un día?» (duración), ponentes y profesores (fechas), «en qué consiste» (temario), «quiero mi lugar», «apártame un lugar» (inscripción), «ya me inscribí» (estado de su pedido) y varios mensajes de trato («sí por favor», «así es», «quedo al pendiente», «tengo duda», «¿qué sigue?»).
- **Elegir un curso ya no suma a la cuenta de «sin respuesta»**: la respuesta que cambia de curso lleva la fuente `course_switch` y `unanswered()` no la cuenta.
- `classifyText(texto)` exportada: el clasificador por reglas sin base de datos, para pruebas y mediciones.

### Cómo se midió

Con los mensajes de clientes de la exportación real de GlobalVet (fuera de Git; **sólo conteos**, nunca nombres, teléfonos ni mensajes copiados): 96,559 mensajes. Los que las reglas no reconocen pasaron de **25.6 % a 23.2 %** (unos 2,300 mensajes más con su respuesta). De lo que sigue sin reconocerse, cerca de un tercio no es texto que contestar (respuestas a menús del proveedor anterior, audios, stickers, números sueltos) y el resto (alrededor de 15 de cada 100) son nombres de cursos, datos personales y preguntas libres: eso lo resuelven el conocimiento aprobado y la IA, no más reglas. Se revisó además cada mensaje que cambió de una intención conocida a otra, y se corrigieron los que empeoraban («gracias, bonita tarde» no es un saludo; «¿por cuánto tiempo quedan las grabaciones?» pregunta por la grabación; «ya me inscribí a otro» no avisa de un pago).

Pruebas: `test/typos.test.mjs` (el corrector, las palabras que no deben tocarse, las frases nuevas y las que no deben cambiar) y `test/whatsapp-multi.test.mjs` (tras elegir el curso con «2», un mensaje sin entender recibe las opciones y no la oferta de pasar con una persona; falla sin el arreglo, con el mismo texto de la captura).

### Publicación

Publicado en `main` el 8 dic 2026 con el «sí, publícalo» del dueño (commit `2a7f701`); comprobado tras el despliegue (`/api/health` ok, `/crm` 200, `/mcp` 401). Falta verlo en WhatsApp real.

### La decisión que quedó pendiente

Que la IA entre también cuando las reglas no entienden y ningún conocimiento se parece: el dueño la tomó el mismo día («siempre que no se pueda contestar»). Se construyó aparte: [PLAN_IA_LEE_EL_MENSAJE.md](PLAN_IA_LEE_EL_MENSAJE.md), publicado el mismo día (commit `84b060d`).

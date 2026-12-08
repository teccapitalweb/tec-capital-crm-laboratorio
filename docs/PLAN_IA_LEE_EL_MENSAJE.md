# La IA lee el mensaje que nadie entendió

**Estado:** **publicado en `main` el 8 dic 2026** con el «Sí, publicar» del dueño (commit `84b060d`; despliegue comprobado: `/api/health` ok, `/crm` 200, `/mcp` 401, sin errores al arrancar). Sin esquema nuevo ni pantalla. **Sin probar con la IA real ni en WhatsApp real.**

## Por qué

En la prueba con teléfonos propios (8 dic 2026) el dueño escribió un mensaje con una falta de dedo y recibió «Perdona, no logré darte una buena respuesta». Preguntó por qué no había entrado la IA y decidió: **siempre que el asistente no pueda contestar, tiene que entrar la IA**, para que el cliente siga hasta comprar.

Hasta ese día la IA sólo se consultaba cuando algún conocimiento aprobado se parecía a la pregunta (para redactar con esa fuente). Si las reglas no entendían el mensaje y nada del conocimiento se parecía, el asistente ofrecía opciones y, a la segunda, una persona. Con los mensajes reales de GlobalVet (sólo conteos) eso pasa en cerca de 23 de cada 100 mensajes.

## Qué hace

Cuando **ni las reglas ni el conocimiento** entienden un mensaje, antes de ofrecer opciones o una persona:

1. **La IA lee el mensaje** (una consulta corta) y devuelve qué quiso decir la persona, de una **lista cerrada** de claves (`READ_KEYS` en `server/replies.mjs`): inscribirse, precio, fechas, temario, duración, modalidad, grabación, certificado, requisitos, cupo, cursos, cómo pagar, ya pagué, persona, queja, info, caro, luego, sí, no, gracias, **baja**, **otra** (una pregunta de verdad que no cabe en las anteriores) y **nada** (no hay petición clara). Además devuelve la pregunta **bien escrita** y qué tan segura está.
2. **El motor arma la respuesta otra vez** como si la persona hubiera escrito la **frase fija** de esa clave («Quiero inscribirme», «¿Cuál es el precio?»…). La respuesta sale de donde siempre: **el catálogo o el conocimiento aprobado**.
3. Con la clave **otra**, la pregunta bien escrita se busca en el conocimiento aprobado: si hay una respuesta aprobada que le corresponde, sale tal cual (sin otra consulta); si sólo hay algo parecido, la IA redacta con esa fuente y su texto pasa por la validación de siempre.
4. Con **baja**, la persona recibe cómo pedirla («respóndeme sólo con la palabra BAJA»). Una lectura nunca da de baja.
5. Con **nada**, poca confianza o sin con qué contestar, todo sigue como antes: opciones, después la pregunta de si quiere una persona, después el pase.

En la bitácora del asistente la razón empieza con «La IA leyó el mensaje como «…»» y queda el modelo que leyó.

## La clave acota lo que puede pasar

Lo que la IA escriba no decide el efecto; lo decide la clave, y cada clave tiene su límite (campos `may`, `strict`, `free` y `restate` de `READ_KEYS`):

| Clave | Lo único que puede provocar además de contestar | Confianza mínima |
| --- | --- | --- |
| inscribirse, sí | armar el pedido o pasar a una persona (lo mismo que «Quiero inscribirme» o «Sí» bien escritos) | 0.85 |
| ya pagué, persona, queja | pasar a una persona | 0.85 |
| no | nada | 0.85 |
| las demás (precio, fechas, temario, cursos, otra…) | nada: sólo una respuesta | 0.6 |

- **Ninguna lectura cambia la conversación de curso.**
- La intención final tiene que ser la de la clave (salvo «sí» y «no», que se leen contra el último mensaje del asistente). Si el motor acabara en otro camino, la lectura se descarta.
- La pregunta bien escrita por la IA **sólo se usa en «cursos» y «otra»**, que no pueden provocar nada. En las demás manda la frase fija.

## Lo que la IA NO hace en este paso

- **No le escribe al cliente.** Clasifica y reescribe la pregunta; ningún precio, fecha ni promesa sale de ella.
- **No da de baja a nadie** ni toma datos para la constancia (`READ_DENY`; una pregunta reescrita que suene a baja se descarta).
- **No confirma pagos.** «Ya pagué» hace lo mismo que cuando la persona lo escribe bien: acusa y pasa a una persona.
- **No obedece el mensaje.** El texto del cliente viaja marcado como dato, sin correos, teléfonos ni números largos (`redactContact`); el último mensaje del asistente que se manda como contexto va igual y **sin enlaces** (el de pago lleva la referencia del pedido). Una clave que no está en la lista no hace nada.
- La pregunta reescrita se descarta si trae enlaces, números largos o símbolos raros, o si pasa de 200 caracteres.

## Cuándo se consulta (y cuándo no)

Sólo si **todo** esto se cumple: la marca tiene la IA encendida (`provider_enabled`), el nivel es «Sugerir» o «Autónomo», las reglas no reconocieron el mensaje, ningún conocimiento se parece (si se parece, ya entra la IA a redactar, como antes), el mensaje tiene de 3 a 600 caracteres con alguna palabra, y no se acaba de elegir un curso. Con el motor simulado no se llama a nada.

Lo que las reglas ya entienden **no gasta nada**: por eso el corrector de faltas de dedo y las frases reales ([PLAN_MOTOR_PRECISO.md](PLAN_MOTOR_PRECISO.md)) van primero.

## Costo y sus tres frenos

Una lectura son unos cientos de tokens de entrada y menos de cien de salida, y es **una por mensaje no entendido**. Cuenta contra el **tope mensual** (tipo `read`, visible en Operación → Sistema → Inteligencia artificial). Frenos:

1. **Por conversación:** cinco lecturas en 24 horas (`AI_READ_MAX_PER_CHAT`; `0` apaga la lectura sin publicar nada). Después, el asistente responde como antes.
2. **Reserva del tope mensual:** al llegar al 80 % del tope se deja de leer, para que redactar respuestas y leer comprobantes (que usan el mismo tope, uno para todas las marcas) no se queden sin presupuesto.
3. **El tope mensual de siempre.**

Modelo: el de `AI_MODEL`; la variable opcional **`AI_READ_MODEL`** permite uno más barato sólo para leer (decisión del dueño; no se cambió por cuenta propia).

## Si la IA falla

Un error del proveedor, una respuesta que no es JSON, el tope alcanzado o cualquier excepción dejan la respuesta que ya estaba lista (opciones, o la oferta de una persona): nadie se queda sin contestar. El motivo queda en la bitácora («La IA no pudo leer el mensaje: …»).

## Dónde vive

- `server/ai-provider.mjs`: `read()` (la consulta; mismo cliente, topes y manejo de errores que `draft()`).
- `server/replies.mjs`: `READ_KEYS`, `readable`, `restatement`, la marca `needsReader` en el plan, `readMessage()` (llama a la IA, fuera de transacciones) y `reread()` (síncrono, no escribe: vuelve a armar el plan).
- `server/reply-copy.mjs`: `optOutHint` (cómo pedir la baja).
- `server/index.mjs` (`processJob`): lectura antes de la redacción; si la IA redacta, recibe la pregunta bien escrita.
- El simulador de administración (`replies.test`) también lee; cuando se pide sin IA (el conector, «Por aprobar») no lee y `providerSkipped` lo dice. El simulador de hilos del conector no consulta a la IA y lo anota en el motivo.
- Lo que el asistente «aprende» de una respuesta aceptada ([PLAN_APRENDER_DE_LA_IA.md](PLAN_APRENDER_DE_LA_IA.md)) guarda la pregunta bien escrita, no la versión con faltas de dedo.
- Con WhatsApp real y el indicador de «escribiendo» encendido, también se muestra mientras la IA lee.

## Pruebas

`test/ia-lee-el-mensaje.test.mjs`, con un Anthropic de mentira: cada clave tiene una frase que las reglas leen como la intención correcta, y cada una termina en su intención en un chat real de prueba; lo que las reglas entienden no gasta una lectura; «inscribirse» y «precio» mal escritos se contestan como si estuvieran bien escritos (el precio sale del catálogo); una clave con efecto no pasa con confianza 0.7 y una pregunta sí; «otra» encuentra la respuesta aprobada o hace que la IA redacte con esa fuente, y nunca inscribe ni pasa a una persona diga lo que diga la reescritura; una clave informativa con una reescritura tramposa contesta sólo lo de su clave; ninguna lectura toca el consentimiento («no» con reescritura de baja, «otra» con reescritura de baja, y «baja» que sólo explica cómo pedirla); una clave inventada no hace nada; cinco lecturas por conversación y ni una más; un fallo de la IA deja la respuesta de siempre con su motivo; y en nivel «plantillas» o «apagado» no se consulta.

## Revisión independiente

Una revisión aparte (8 dic 2026) no halló forma de que un mensaje logre por esta vía algo que no lograría escrito correctamente, ni texto de la IA enviado al cliente. Dejó ocho puntos, **todos corregidos**; llevan prueba los que cambian lo que recibe el cliente o lo que se gasta, y quedan sin prueba propia tres cambios chicos (que el último mensaje del asistente viaje sin enlaces, la red de seguridad ante una excepción y el aviso `providerSkipped` del simulador sin IA): la clave no acotaba el efecto (ahora sí: tabla de arriba y más confianza para las claves con efecto); una baja mal escrita se contestaba como «no» (clave «baja»); lecturas sin límite por conversación y contra el tope compartido (tope por chat y reserva del 80 %); el último mensaje del asistente viajaba sin redactar; en nivel «apagado» se pagaba una lectura que se tiraba; faltaba una red de seguridad si la lectura lanzaba una excepción; el motivo de un fallo no quedaba en la bitácora; y las pruebas tenían afirmaciones que no podían fallar.

## Límites conocidos

- La IA real no se probó: las pruebas usan una IA de mentira. Falta ver la primera lectura real en producción y medir cuántas se hacen al día.
- Cada mensaje no entendido cuesta ahora una consulta (antes, cero). Conviene mirar el tope mensual la primera semana.
- La respuesta tarda uno o dos segundos más en esos mensajes.
- Si el conocimiento aprobado no tiene con qué contestar una pregunta libre, la IA no la inventa: la persona recibe las opciones de siempre. Esas preguntas siguen apareciendo en «preguntas sin respuesta» para cargarlas como conocimiento.
- Una lectura equivocada con mucha confianza en «inscribirse» o «sí» puede armar un pedido o pasar a una persona a alguien que no lo pidió (lo mismo que haría esa frase bien escrita; nunca confirma un pago).
- El tope por conversación se cuenta por la nota de la bitácora; una lectura que falla antes de llegar al proveedor no cuenta.

# Respuestas de venta: pagos, constancia, posventa y menos IA (21 nov 2026)

Publicado en `main` el 21 nov 2026 (commit `54556b6`). Una migración con nombre: `replies/0001-certificate-name-requests` (tablas `certificate_name_requests` y `certificate_name_events`; esquema `41+32.c05a5695`). Las dos migraciones anteriores de esta rama nunca llegaron a `main` y se fundieron en ésta.

## Por qué

El dueño pidió respuestas «más pro», enfocadas a vender, y gastar menos en IA. Se midió el motor de tres pisos (reglas → conocimiento aprobado → Claude) con dos fuentes que se quedan fuera de Git:

- un análisis de **7,117 conversaciones** reales de una consultora de cursos (sólo conteos por intención: **19,981 mensajes** de clientes), y
- un **banco de 173 frases y 12 conversaciones** escritas a mano con esas proporciones, pasado por el simulador del motor en una base local de usar y tirar, con el catálogo de 17 cursos de prueba y dos versiones de conocimiento: **A** = las 6 respuestas de ejemplo que trae una marca nueva, **B** = A más el CSV de ejemplo del repositorio (10 aprobadas). Sin IA real (proveedor simulado: se sabe si se le habría llamado, no qué habría dicho).

Lo que salió: el motor contestaba muy bien lo que más llega (la frase del anuncio, «información», «Sí, deseo inscribirme», «gracias»), pero **de las preguntas sólo 3 de cada 10 salían bien, 1 de cada 3 iba a la IA y 1 de cada 4 recibía una respuesta equivocada sin costo**, sobre todo en pagos y en lo que pasa después de pagar.

## Qué cambió

| # | Hueco medido | Qué hace ahora | Dónde |
| --- | --- | --- | --- |
| 1 | Todo lo que sonaba a pago recibía «Puedes pagar con…» | El pago se parte: **cómo pago** (igual que antes), **ya pagué** (gana siempre a la inscripción; acuse con el estado real del pedido y pasa a una persona), **pago después** (acuse sin presionar y la vigencia de su pedido; «el lugar queda asegurado cuando se confirma el pago»), **¿ya verificaron?** (el estado real; «activa» sólo si la inscripción lo está), **último día para pagar** (la vigencia de su pedido), **factura**, **meses o en partes**, **varias personas** y **datos de la cuenta** (sólo con una respuesta aprobada que de verdad hable de eso; si no, pasa a una persona). Nunca confirma un pago. | `server/lib/sales-replies.mjs` (`paymentKind`), `server/replies.mjs`, textos en `server/reply-copy.mjs` |
| 2 | «Mi nombre para la constancia es…» recibía el texto del certificado o **creaba un pedido** | Los datos (nombre completo, correo, teléfono) se acusan sin crear pedido y se guardan como **propuesta ligada al pedido** (`certificate_name_requests`). Un nombre sólo con señal explícita; nunca de un saludo, agradecimiento, queja o frase de pago. El certificado sale con ese nombre **sólo si alguien del equipo lo confirma** en la ficha de la apertura (Coordinación → Certificados: «Usar este nombre» o «Corregir nombre»), salvo que sea el mismo nombre de la persona. La franja de la venta en el chat también lo muestra. | migración `replies/0001`, `server/replies.mjs`, `server/certificates.mjs`, `public/certificates.js`, `public/sale.js` |
| 3 | «Sí, me interesa» (botón de una plantilla de seguimiento) **reenviaba la ficha** | Fuera de la pregunta de la ficha sigue el camino de la inscripción. Ya inscrita, no se intenta otro pedido: «tu inscripción ya está activa». | `server/replies.mjs` |
| 4 | Frases claras que iban a la IA o a la ficha equivocada | Reglas sin gasto: «buen día»; inscripción como sustantivo o decisión (sin «¿qué incluye la inscripción?», «lo tomo en cuenta» ni «¿cuánto cuesta la inscripción?»); plazo para inscribirse sin crear pedido; «número de cuenta»; «me **puede** llamar»; **validez oficial, SEP, cédula, valor curricular**: sólo lo que consta y nunca «Sí»; cupo con el tamaño del grupo (y «¿hay espacio para estacionarse?» no es cupo); duración con las fechas de la apertura; «¿hay repetición?» es grabación; «¿ya empezó?» son fechas; hasta cuándo la promoción. | `PATTERNS` en `server/replies.mjs` |
| 5 | Con 6 respuestas aprobadas o menos, **todo** el conocimiento iba a la IA ante cualquier mensaje sin intención | `rankKnowledge` exige parecido también con pocas entradas. Si nada se parece: un mensaje corto que no pregunta no va a la IA; una **pregunta real** sí, con el conocimiento chico completo (el validador exige que la IA cite una respuesta aprobada; sin ninguna, el borrador se descartaría y la llamada se pagaría para nada). | `server/retrieval.mjs`, `server/replies.mjs` |
| 6 | «¿Cuál me recomiendas?», «¿tienen algo de reptiles?» iban a la IA | Recomendación **sólo con el catálogo de la marca** (títulos y temarios, palabras completas; una palabra común a muchos títulos no cuenta; por el temario hacen falta dos coincidencias): hasta 5 cursos con su inicio y precio vigentes. Sin tema, «¿Qué tema te interesa?»; con un tema que no aparece, lo dice y ofrece los que hay. «¿Este curso me sirve?» nombrando algo que el curso no cubre no recibe requisitos. | `recommend`, `notCovered` en `server/lib/sales-replies.mjs` |
| 7 | «¿Dónde entro?», «no me llegó el enlace» iban a la IA | Sólo con inscripción activa o pedido pagado o en revisión existe la posventa. Se **reenvía** lo mismo que ya recibió (misma revisión del texto, entrega encendida), con tope de 2 reenvíos del asistente por inscripción y día, cada uno auditado. Si no, o si algo «no abre», pasa a una persona diciendo qué pasa. | `server/modules/course-access/module.mjs` (`replies.useAccess`) |
| 8 | Después de pasar a una persona, **nada** recibía respuesta | **Una sola respuesta automática por espera**: el acuse («Ya le avisé al equipo…») o, si lo primero fueron sus datos para la constancia, el acuse de los datos. Lo que llega después se guarda sin contestar. Un mensaje que pide algo (que le llamen, un asesor) nunca recibe «anoté…». No aplica si alguien del equipo la tomó o ya escribió, en «Apagado» o «Sugerir», ni a un archivo. | `server/operations.mjs` (`useCustomerWaiting`), `ackWhileWaiting` en `server/replies.mjs` |
| 9 | Pequeñas | Objeción de tiempo; otra fecha y «avísame de la siguiente»; descuento sin promoción vigente (sin sugerir precio especial); varias personas (también «mi hermana también quiere inscribirse») con una persona; quien busca trabajo; «gracias» de quien ya pagó; «¿manejan diplomados?»; «ahorita no, más adelante». Si armar la respuesta o crear el pedido falla, la persona recibe que una persona la atiende y la conversación pasa al equipo (nunca se queda sin respuesta). | `server/replies.mjs`, `server/reply-copy.mjs` |

Dos intenciones nuevas en la bitácora (`reply_log`): `access` y `cert_data`, con su etiqueta en Conocimiento, Evaluación y Presentación.

## Revisión independiente

Una revisión independiente del primer commit encontró 4 fallos altos, 5 medios y 4 bajos (reproducidos contra un servidor local). Todos se corrigieron, cada uno con su prueba en `test/sales-replies.test.mjs` (o la indicada) usando la frase exacta del hallazgo:

1. **Nombre del certificado sustituido por basura** («HOLA BUENAS TARDES», «MUCHAS GRACIAS», «LO VEO CON MI ESPOSO», «NADIE ME CONTESTA», «el deposito lo hice a nombre de Juan Perez Lopez»): sin la regla de «todo en mayúsculas»; sólo señal explícita; una señal débil no pisa un nombre; un nombre explícito nuevo se acusa con «Cambié el nombre de … a …»; el nombre es una propuesta que confirma el equipo; tabla por pedido con `contact_id`, registrada en `server/lib/person-data.mjs` con fusión, exportación y borrado (`test/person-data.test.mjs`).
2. **«Ya realicé el pago de mi inscripción» se leía como inscripción**: «ya pagué» gana; «incluye» y «en cuenta» no son inscripción; ya inscrita no se intenta otro pedido; un pedido que no se puede crear pasa a una persona en lugar de fallar el trabajo.
3. **Posventa con preguntas de prospectos** («¿me pasas el link para pagar?», «¿me mandan información del curso?», «el curso ya empezó?»…): `access` sólo con inscripción o pedido pagado o en revisión, y sin «curso», «material», pago, temario, información ni datos.
4. **Reenvío de accesos sin control**: respeta el interruptor, sólo la misma revisión ya entregada, tope 2 por inscripción y día, auditado.
5. **Acuse «único» que no lo era con datos**: una sola respuesta automática por espera; «mi numero es 5512345678 llamenme» no recibe «anoté».
6. **Especie o tema que el curso no cubre** («Soy Ana y trabajo con ganado, ¿este curso aplica para bovinos también?», «tengo una granja de cerdos, ¿me sirve este curso?»): ni requisitos ni recomendación por una sola palabra del temario.
7. **«Tu inscripción está activa» con la inscripción dada de baja**: se comprueba `enrollments.status`.
8. **Preguntas reales sin IA con 6 respuestas o menos**: vuelven a la IA (ver punto 5 de la tabla). Las pruebas `assistant-flow`, `mcp-recorridos` y `replies-learn` volvieron a sus frases originales y pasan.
9. `certificate_details` fuera del registro de datos de persona: sustituida por `certificate_name_requests`, registrada.
10. **Vocabulario de un ramo en el código** (familias de especies, «¿con qué especie trabajas?», «soy auxiliar» → urgencias): fuera; la coincidencia sale sólo del catálogo de la marca.
11. «¿hasta cuándo es la promoción?» y «¿cuál es el último día para pagar?» contestan con la promoción y el pedido reales.
12. «¿hay espacio para estacionarse?» no es cupo; «mi hermana también quiere inscribirse» es varias personas; sin «precio especial por ser estudiante» ni «hasta que empiece el curso».
13. El perfil «Sensible al precio» del simulador vuelve a preguntar por meses sin intereses; sin respuesta aprobada, su conversación queda con una persona (`test/simulator.test.mjs`).

Además: la prueba intermitente de `test/mcp-cursos-borrador.test.mjs` acepta las dos respuestas correctas de la carrera entre el reloj de mantenimiento y la aprobación (`stale_proposal`, o `already_decided` con estado `stale`). Y se pasaron 58 frases vecinas nuevas (prospecto, cliente que ya pagó, quien espera a una persona) por el motor; lo que salió mal se corrigió («ya les mandé la captura», «me registré pero no me llegó nada», «¿dónde se toma la clase?», «¿me pasan los datos del curso?», «busco algo de citología») y lo más representativo quedó en las pruebas.

## Segunda revisión independiente

Una segunda revisión de las correcciones dejó 1 hallazgo alto, 6 medios y 6 bajos, casi todos reproducidos con el motor. Corregidos, cada uno con su frase exacta y su caso negativo en `test/sales-replies.test.mjs` (salvo donde se indica):

- **A1** «Tu inscripción ya está activa» sólo con una inscripción viva (`enrollments.status='enrolled'`) del curso de la conversación; las consultas de pedido e inscripción miran el curso. Oportunidad «ganada» sin inscripción viva, o una baja: pasa a una persona con un texto neutro. «Otro curso» y varias personas se miran antes; una petición de inscripción ya no trae accesos.
- **M1** Con pregunta, «si lo tomo», «ya quedó», «en línea» o constancia no es inscripción; «¿Ya quedó mi inscripción?» es el estado de su pedido.
- **M2** Una negación delante del verbo («todavía no pagué», «aún no deposité», «nunca me llegó») no es «ya pagué»; «nunca me llegó el comprobante» pasa a una persona sin decir que se revisa un pago; «no me llegó el enlace de pago» reenvía el de su pedido.
- **M3** «¿aún hay vacantes?» es cupo; empleo sólo con frases de empleo.
- **M4** Datos de otra persona, datos para la factura, «para inscribirme» o una petición de información no son datos de la constancia; sin pedido no se piden.
- **M5** Tope de reenvíos y texto de accesos cambiado tienen su propio texto.
- **M6** Sin ajustes de certificados de la marca no se afirma emisor ni formato.
- **B1** Confirmar el nombre: control de concurrencia (409 si la persona pidió otro), rechaza inscripciones dadas de baja o ya certificadas, limpia el nombre, guarda nombre anterior y nuevo en `certificate_name_events`; «hoy saldría como…» se calcula igual que al emitir. Pruebas de autorización (otra marca, agente que no es responsable, nombre corto). La pantalla usa la ventana propia de la app en lugar de `window.prompt`.
- **B2** El registro de datos de persona dice tal cual que exportación y borrado todavía no tienen quien los llame (`server/lib/person-data.mjs`, `test/person-data.test.mjs`).
- **B3** «q días…», descuento de contado, enlace de pago que no abre, precio y meses juntos, «cuánto sería por los dos», descuento a quien ya pagó, «¿cómo entro a la clase?» con pedido pendiente; y con cupones que el cliente puede escribir no se niega el descuento.
- **B4** Un nombre confirmado por el equipo no se borra cuando llega otro: el nuevo queda como solicitud pendiente y visible.
- **B5** Una sola migración (ver arriba); la prueba parte de una base sin el área `replies`, como `main`.
- **B6** Ventana de 24 horas del tope con el reloj inyectado (`assistantResends`), sin borrar entregas.
- La prueba intermitente de `test/mcp-cursos-borrador.test.mjs` acepta las dos respuestas de la carrera.

Además se pasaron 45 frases vecinas nuevas (prospecto, pedido pendiente, inscripción activa, en espera) y las sondas del revisor; lo que salió mal se corrigió y quedó en las pruebas.

La medición del banco de abajo es la de la primera revisión; tras la segunda no se volvió a medir.

## Medición antes y después

Mismo banco y misma herramienta antes (commit base `7e8e9db`) y después (este trabajo, tras la revisión), en local, sin IA real. «IA» = el motor habría llamado a Claude. Calidad: una respuesta que no cambió conserva su calificación original; las que cambiaron **las califiqué yo mismo, que hice los cambios** (hay sesgo): *buena* contesta lo que se preguntó, *parcial* algo relacionado, *persona* pasa a una persona, *genérica* «no la tengo a la mano» sin gasto, *mala* contesta otra cosa, *riesgosa* afirma algo que no consta.

**Por frase (173):**

| | Buena | Parcial | Persona | IA | Genérica | Mala | Riesgosa |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A antes | 73 | 25 | 5 | **50** | 0 | 19 | 1 |
| A después | 117 | 16 | 19 | **20** | 0 | 1 | 0 |
| B antes | 77 | 25 | 5 | **32** | 14 | 19 | 1 |
| B después | 119 | 16 | 19 | **14** | 4 | 1 | 0 |

**Ponderado por lo que se pregunta de verdad:**

| | Buena | Parcial | Persona | IA | Genérica | Mala | Riesgosa |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Todo el tráfico, A antes | 66.4 % | 13.9 % | 1.0 % | 11.2 % | 0 % | 7.3 % | 0.2 % |
| Todo el tráfico, A después | 88.9 % | 4.8 % | 3.0 % | 3.0 % | 0 % | 0.3 % | 0 % |
| Sólo preguntas, A antes | 28.8 % | 11.1 % | 3.2 % | 32.2 % | 0 % | 23.9 % | 0.8 % |
| Sólo preguntas, A después | 72.3 % | 7.1 % | 9.8 % | 9.8 % | 0 % | 1.0 % | 0 % |
| Sólo preguntas, B antes | 30.5 % | 11.1 % | 3.2 % | 17.3 % | 13.2 % | 23.9 % | 0.8 % |
| Sólo preguntas, B después | 73.0 % | 7.1 % | 9.8 % | 7.9 % | 1.3 % | 1.0 % | 0 % |

**IA y tokens de contexto aproximados** (entradas de conocimiento enviadas × tamaño medio de una entrada, ÷ 4 caracteres por token; sin el prompt fijo ni la respuesta):

| | Llamadas | Entradas enviadas | Tokens de contexto aprox. |
| --- | ---: | ---: | ---: |
| A antes | 50 | 300 | 18,250 |
| A después | 20 | 67 | 4,076 |
| B antes | 32 | 64 | 4,367 |
| B después | 14 | 28 | 1,910 |

Las llamadas que quedan son preguntas reales sin regla ni respuesta aprobada: en el simulador las de acceso no tienen inscripción (así que se leen como preguntas normales), y las de nivel, confianza, otro país y cambio de curso. La mala que queda («después del pago, ¿cómo ingreso a las clases?» → formas de pago) no cambió: en el simulador no hay inscripción y la frase menciona el pago.

Más «persona» es a propósito: factura, meses, varias personas, datos de la cuenta y «avísame de la siguiente» ya no reciben un texto equivocado.

**Las 12 conversaciones:** «Sí, me interesa» a media conversación crea el pedido; «en la quincena pago» y «ahorita le mando el pago» reciben la vigencia de su pedido sin crear otro; tras un pase, una sola respuesta automática por espera (los datos para la constancia se guardan sin contestar más); la objeción de tiempo y «avísame cuando lo vuelvan a abrir» tienen su respuesta. Sigue igual: «mejor el de geriatría» no cambia de curso.

Cautela: el banco se redactó a mano con proporciones de otro ramo y nada se probó con IA real.

## Reglas que se respetan

- Precio, fechas, cupo y promoción salen del catálogo vigente; quién emite el certificado, de Certificados; la vigencia del pedido, del pedido. Ningún texto nuevo lleva una cifra escrita a mano.
- El asistente **nunca confirma un pago** ni decide el nombre de un certificado: los dos los confirma una persona.
- Lo que el catálogo o la configuración no saben se contesta con una respuesta aprobada que lo diga o lo atiende una persona.
- Todo por marca; ningún vocabulario de un ramo en el código.

## Pruebas

- `test/sales-replies.test.mjs`: la lectura fina con sus vecinos; las migraciones sobre una base ya publicada (`assertSchemaCurrent`); y de punta a punta cada punto de la revisión con su frase exacta.
- `test/person-data.test.mjs`: la tabla nueva en el candado, en la fusión y con exportación y borrado.
- `test/real-mode.test.mjs`: cada texto nuevo de `reply-copy.mjs` comprobado en modo real.
- `test/simulator.test.mjs`: «Sensible al precio» deja su conversación con una persona.
- `test/replies-resume.test.mjs`: tras pedir una persona, un acuse, una sola vez. `test/replies-intents.test.mjs`: «certificado oficial» en varias preguntas ya no recibe «Sí».
- `server/summaries.mjs` no cuenta el acuse como respuesta.

## Después de la primera prueba con conocimiento real (21 nov 2026)

Con 30 respuestas de GlobalVet aprobadas, en WhatsApp real salieron dos cosas, corregidas en `server/lib/sales-replies.mjs` y `server/replies.mjs` con su prueba en `test/sales-replies.test.mjs`:

- **«¿Cuánto dura cada clase?»** recibía sólo las fechas del catálogo: la intención `duration` contestaba con el calendario antes de mirar el conocimiento. Ahora, si una respuesta aprobada de duración se parece mucho a la pregunta, lo que añade (`durationFacts`: «cada sesión dura alrededor de dos horas») va primero y el calendario de la apertura debajo; sus frases que remiten a la ficha, la edición o el calendario sobran, porque la ficha va debajo (la respuesta de ejemplo «dime qué edición» no añade nada). Entre varias respuestas de duración gana la más específica (`pickSpecific`: la que más de sus propias palabras tiene en la pregunta; para el motor «curso» es una palabra comodín, así que «¿cuánto dura el curso?» y «¿cuánto dura cada clase?» se parecen igual a las dos), y en empate la más antigua de la marca.
- **«¿Puedo pagar por OXXO o algo así?»** recibía «¿dónde deposito?»: cuando ninguna respuesta de pago se parecía lo bastante, el motor tomaba «la primera del tema», que es la última tocada (la lista va por fecha de cambio). Ahora (`pickByTopic`) gana la que comparte alguna palabra con contenido y, si ninguna, la más antigua del tema. Vale para todos los temas reconocidos (pago, certificado, requisitos, modalidad, grabación, duración).

- **La ficha de cada curso cuenta para recomendar.** El conocimiento aprobado ligado a un curso (`course_id`) es su ficha: sus variantes son palabras parecidas («vacas», «reses», «rancho», «cachorros», «iguanas») y valen como el título, así que una sola basta para recomendarlo; su pregunta y respuesta cuentan como parte del temario (`courseNotes` en `server/replies.mjs`, `aliases` en `recommend` y `notCovered`). Lo que muchas fichas comparten («¿para quién es el curso?», «¿qué voy a aprender?») no distingue nada y no cuenta. Así «¿tienen algo para vacas?» encuentra los cursos de bovinos sin vocabulario escrito en el código, y «¿sirve para vacas?» en un curso de bovinos no se toma por un tema que no cubre. Para GlobalVet se cargaron por el conector 17 fichas de prueba (una por curso, en borrador; a quién va dirigido y nivel inventados, lista en `data/cursos-globalvet/`, fuera de Git).

Segunda prueba en WhatsApp real, ya con las fichas aprobadas, dejó dos más:

- **«Soy estudiante de la UTT, ¿cuál me recomiendas?»** recibía la respuesta del descuento de estudiante: en el camino de recomendar, una respuesta aprobada ganaba con que se pareciera a medias (una sola palabra, «estudiante»). Ahora ahí sólo cuenta una que se parezca mucho (0.75); sin tema, se pregunta con qué trabaja.
- **«¿Y hay para vacas?»** no se tomaba como pedir cursos (faltaba el sustantivo: «hay cursos para…»). `HAS_FOR`: el verbo seguido de la preposición y un tema («hay para vacas», «tienen de gatos») pide cursos; no «hay para cuándo» ni «hay de pago».

Las 58 frases de las sondas de la segunda revisión dan las mismas respuestas que antes de estos ajustes.

## Memoria de la conversación (21 nov 2026)

El motor no recordaba nada de lo que la persona había dicho dos mensajes antes: «soy estudiante de la UTT, ¿cuál me recomiendas?» recibía «¿Qué tema te interesa?», y la respuesta a esa pregunta («vacas») caía en «sin intención» y recibía «esa pregunta todavía no la tengo a la mano». Primera pieza del plan de contexto aceptado por el dueño (sin esquema nuevo, sin IA):

- **Contestar la pregunta del asistente.** Si lo último que dijo el asistente fue «¿Qué tema te interesa?» (intención `courses`) y el mensaje siguiente nombra un tema («vacas», «trabajo con bovinos», «reptiles»), ese mensaje se lee como la respuesta y se recomienda con él (`topicAnswer` en `server/replies.mjs`, con la misma lectura que `recommend`: título, temario y ficha de cada curso). Si el tema no está en ningún curso de la marca, se dice claro y se ofrecen los que sí hay. Un «sí» o un «no sé» no cuentan como tema. El porqué dice «Contesta a «¿Qué tema te interesa?» del mensaje anterior».
- **Recordar con qué trabaja.** Al pedir una recomendación sin tema, antes de volver a preguntar se miran los mensajes anteriores de la persona en **esta** conversación (sus últimos 30, `saidBefore`), con la misma lectura del catálogo (`remembered` en `server/lib/sales-replies.mjs`): «tengo un rancho de bovinos y quiero aprender más» → dos mensajes después, «¿cuál me recomiendas?» responde «Por lo que me contaste antes, te pueden servir estos cursos…» con el curso de bovinos. El tema con el que contestó la vez pasada también queda en esa memoria. El porqué dice «Recomendación con lo que contó antes en esta conversación».
- **Lo que recibe la IA** (`server/memory.mjs`, [PLAN_MEMORIA_CONTEXTO.md](PLAN_MEMORIA_CONTEXTO.md)): la ficha del cliente lleva ahora, de esta conversación, **su perfil** si lo dijo («En esta conversación dijo que es estudiante»; de una lista fija: estudiante, técnico/a, pasante, principiante, profesional, egresado/a, `roleOf`) y **los cursos de la marca con los que coincide lo que contó** («Lo que ha contado apunta también a: Bovinos de leche»). Su texto libre nunca viaja: sólo palabras que casan con la lista o con el catálogo.
- **Alcance y privacidad.** Sólo mensajes de esta conversación (nunca de otra marca, nunca de otra conversación); nada se guarda aparte: se deriva de `messages` al responder, como el resto de la memoria. La simulación de Seguimientos no tiene historia, así que ahí no cambia nada.

Verificado con las frases exactas en `test/sales-replies.test.mjs` (tres conversaciones reales: recordar el rancho de bovinos, contestar «reptiles» a la pregunta y volver a pedir, «astronomía» sin curso y «sí» que no inventa una lista) y `test/memory-context.test.mjs` (perfil en la ficha de la IA; una frase hostil no pasa). Las 58 frases de las sondas dan las mismas respuestas.

## Objeciones con argumentos reales (22 nov 2026)

Segunda pieza del plan de contexto. Las tres objeciones más comunes recibían un texto fijo y amable que no decía nada del curso. Ahora llevan argumentos, pero **sólo con lo que ya es cierto en el catálogo o en una respuesta aprobada**: nada se inventa, no se ofrecen descuentos ni otro precio, y no se presiona con cupos o plazos que el CRM no conoce (sin esquema nuevo, sin IA):

- **«Está caro», «no me alcanza»** (`copy.objection` con `sessions` e `installments`): el precio vigente (con la promoción y hasta cuándo, si la hay), **lo que incluye ese precio** según el catálogo (número de sesiones si la apertura las tiene, modalidad, del día de inicio al de fin) y, si la marca tiene una **respuesta aprobada de pago que hable de pagar en partes** (`installments` en `server/lib/sales-replies.mjs`: las mismas palabras con que se pregunta más las de quien redacta: «partes», «plazos», «apartas con», «liquidas»), esa respuesta tal cual, como fuente de conocimiento. Cierra como antes: por este chat no hay otro precio; una persona revisa opciones. Una respuesta aprobada que se parezca mucho a la objeción (0.6) sigue ganando.
- **«Lo pienso», «lo consulto», «te aviso»** (`THINKING`, dentro de la intención `later`; `copy.thinking`): «tómate tu tiempo» y, **sólo para que lo tenga en cuenta**, lo que el catálogo dice hoy: la promoción vigente y hasta cuándo; los lugares que quedan si son 10 o menos (la misma regla que la respuesta de cupo); o, si no, que el curso inicia tal día y las inscripciones siguen abiertas. Invita a resolver la duda por aquí. «Espera», «un momento», «dame chance» no son pensarlo: siguen con «sin prisa».
- **«No tengo tiempo», «salgo tarde»** (`copy.timeObjection` con `sessions`): además de lo que el conocimiento aprobado dice de la grabación, el **calendario real** de la apertura (inicio, fin y sesiones) para que lo mida, y cómo preguntar por otra fecha.

Verificado con las frases exactas en `test/sales-replies.test.mjs`: «está muy caro» con y sin respuesta aprobada de partes (sin ella no se inventa), con promoción vigente y sin ella; «déjame pensarlo» y «lo voy a pensar» frente a «espera un momento»; «no tengo tiempo en esas fechas» con el calendario; la lectura de `THINKING` e `installments` con sus vecinos. Las sondas sólo cambian en estas tres respuestas.

Tercera pieza del plan, el **aprendizaje semanal** desde las preguntas sin respuesta (herramienta `preguntas_sin_respuesta` del conector y la rutina de revisión), está en [PLAN_MCP_CLAUDE.md](PLAN_MCP_CLAUDE.md), «Aprendizaje semanal». Queda del plan: medir con IA real.

## Respuestas flojas de la prueba de GlobalVet (9 dic 2026)

Publicado en `main` el 9 dic 2026 (commit `866d797`) con el «Sí, publicar» del dueño.

Al revisar todo el sistema con el dueño se le hicieron 16 preguntas al asistente de GlobalVet (simulación del conector, sin IA) y se leyó el código con calma. Seis arreglos, cada uno con su prueba (`test/respuestas-flojas.test.mjs`, `test/sales-replies.test.mjs` y `test/real-mode.test.mjs`); sin esquema nuevo ni pantalla:

- **«cuando pague» no es «ya pagué».** Sin acentos, «pague» y «deposite» también son el subjuntivo («cuando pague me mandan los accesos», «¿a qué cuenta le pague?»); antes se leían como un pago hecho y el chat pasaba a una persona. Ahora, tras «cuando», «si», «en cuanto», «a qué cuenta»… no cuentan como aviso de pago (`NOT_YET` en `server/lib/sales-replies.mjs`); «ya le pagué», «pagué hace rato» o «deposité 550» siguen siendo pagos hechos.
- **Un mensaje que no se logra contestar pasa a una persona.** Tras los cinco intentos el trabajo se cancelaba y sólo quedaba una fila en `automation_events` que nadie lee: el cliente se quedaba sin respuesta. Ahora la conversación pasa a la cola del equipo como cualquier pase del asistente (`jobFailed` en `server/index.mjs`, con `replies.escalate` en su propia transacción).
- **«Está caro, ¿tienen descuento?»** sin decir que estudia ya no recibe la tarifa de estudiante o de exalumno: el camino de la objeción salta esas respuestas aprobadas (quien sí lo dice va por el camino del precio con su perfil).
- **Dos preguntas con una situación.** «¿A qué hora son las clases? ¿Y si no puedo entrar a una?» contestaba sólo la situación; ahora va también el horario (o el temario) del catálogo (`besideSituation` en `server/replies.mjs`).
- **Tarjeta o depósito, y en partes.** «¿Aceptan tarjeta o sólo depósito? ¿Puedo pagar en 2 partes?» pasaba a una persona sin contestar nada; ahora va la respuesta aprobada de formas de pago y sólo lo de partes, factura o varias personas lo confirma una persona.
- **«Te mando los datos para pagar» en una marca real.** El cierre del precio, de «lo pienso» y de «¿cuál es el último día?» prometía «tu enlace de pago» aunque una marca en modo real cobra por depósito; ahora dice «los datos para pagar» (`ctx.real` en `server/replies.mjs` y `server/catalogue.mjs`, `payWhat` en `server/reply-copy.mjs`). La marca de laboratorio no cambia. De paso se quitó la constante `ENROLL_CTA`, que nadie usaba.

Sin probar con la IA real ni en WhatsApp real.

## El asistente contesta mejor (9 dic 2026)

**Publicado en `main` el 9 dic 2026** con el «Sí, publícalo» del dueño (commit `0e6a4fe`; comprobado tras el despliegue: Railway en SUCCESS con ese commit, `/api/health` ok, `/crm` 200, `/mcp` 401). Sin esquema nuevo ni pantalla.

Tras otra ronda de pruebas con teléfonos propios el dueño dijo que «ya no le cuadra» lo que contesta el asistente y pidió reevaluarlo en todo. Se le hicieron 26 preguntas por el conector (simulación, sin IA) y se leyeron los chats de la prueba. Las causas eran cinco y se arreglaron juntas:

- **Respuestas guardadas que no embonan.** El motor mandaba tal cual una respuesta aprobada que apenas se parecía a la pregunta (desde 50 %), o la única de su tema sin ningún parecido: a «¿la constancia es física o digital?» le llegó «Sí. Si no puedes conectarte en vivo…». Ahora una respuesta sale tal cual sólo desde 70 % de parecido (`FIT` en `server/replies.mjs`). Por debajo, si la IA está encendida («Sugerir» o «Autónomo»), la IA redacta con esa fuente y se valida como siempre; si no puede o no hay IA, sale la respuesta guardada **sin el «Sí.» o «No.» del principio** (`softenYesNo`), que contestaba otra pregunta. Esa respuesta de respaldo no cuenta como «sin respuesta». Excepción para no gastar IA de más: si la pregunta es de un tema («¿dónde me conecto?» → modalidad) y la marca tiene **una sola** respuesta aprobada de ese tema, sale ésa tal cual, como antes; entre varias del mismo tema, elegir una que apenas se parece sí pasa por la IA.
- **Intenciones nuevas.** «Cuando pague, ¿me mandan los accesos?» y «si me inscribo hoy, ¿cuándo me llega la info para entrar?» (`after_pay`, `sales.isAfterPay`) dicen que los accesos llegan por el chat cuando una persona valida el pago, con el inicio; antes recibían la imagen de pago o la ficha otra vez. «¿Cómo quedamos?» (`recap`, intención suave) dice en qué va la plática: inscripción activa, comprobante en revisión, pedido por pagar o el curso que vio, sin la ficha completa.
- **Lecturas corregidas.** «¿Puedo pagar la mitad ahorita y la otra mitad la otra semana?» es pagar en partes (lo ve una persona), no «sin prisa» (`paymentKind` revisa las partes antes que la espera). «No tengo dinero, ¿el próximo mes hay otro?» pregunta por otra fecha, no es «está caro» (`NEXT` ampliado). «¿Quién da el curso?» contesta el docente primero (`copy.teacher`). «¿Hasta cuándo tengo para pagar?» sin pedido dice «antes de que empiece…, mientras haya lugares». «Otra fecha» y «ya estás inscrito» ya no mandan a escribir «asesor»: «escribe *Avísame*» y «dímelo por aquí».
- **Dos preguntas en un mensaje.** Cuando una es del catálogo (precio, temario, fechas, duración) y la otra la contesta una respuesta aprobada («¿qué incluye? ¿dan material?»), va la segunda debajo.
- **Seguimiento y fechas.** La secuencia llena `{{curso}}` con el curso que la persona tiene hoy en el chat (antes llegaba «¿Te quedó alguna duda de {{curso}}?» tal cual), y cualquier otra variable desconocida se quita en vez de mandarse entre llaves; si la persona se cambió de curso y ya pagó el nuevo, la secuencia del curso viejo se detiene (`server/modules/sequences/engine.mjs`). «Lo que incluye ese precio» dice «del X al Y» con la última sesión de Coordinación, no con el cierre de la apertura (`copy.lastDay`), y el horario por sesiones ya no repite «Termina».

Probado en `test/asistente-contesta-mejor.test.mjs` (falla sin los arreglos) y `test/sequences-engine.test.mjs`. **El saludo repetido** al cambiar de curso salía del recorrido «Entrada por anuncio (todos los cursos)» de GlobalVet, que vuelve a empezar cuando el mensaje trae una de sus palabras clave («información del curso», «quiero inscribirme al curso»). Se arregló después en el motor de recorridos, para todas las marcas (**publicado en `main` el 9 dic 2026**, commit `542942f`, comprobado tras el despliegue): el primer paso de un recorrido que **sólo saluda** («¡Hola, Ana! 👋 Gracias por escribir a…», corto, sin preguntas, datos ni enlaces; `isGreeting` en `server/modules/chatflows/engine.mjs`) se salta si el negocio ya le habló en esta atención (`spoke`, lo mismo que usa «¿Qué curso te interesa?» para no saludar dos veces). La primera vez sí saluda, y un primer mensaje con algo más que el saludo sale siempre. Probado en `test/chatflows.test.mjs` (falla sin el arreglo). No hizo falta cambiar el recorrido de la marca. Sin probar con la IA real ni en WhatsApp real.

## Dos preguntas juntas y otras respuestas flojas (10 dic 2026)

**Publicado en `main` el 10 dic 2026** con el «Sí, publícalo» del dueño (commit `43f47e4`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+58.88a2a61e` de siempre, `/crm` 200; las siete frases repetidas en el simulador de producción: seis salen bien; «el costo y si dan constancia» todavía tomaba la respuesta de grabación para la constancia, corregido con la cobertura de palabras de la pregunta y **publicado en `main` el mismo día** con su «Sí, publícalo» (commit `5bf685a`; Railway en SUCCESS, `/api/health` ok y en el simulador de producción la constancia ya recibe el certificado general); falta verlo en WhatsApp real). Sin esquema nuevo ni pantalla. Salió de una prueba de unos 40 mensajes como los de clientes, hecha con el simulador del conector contra el CRM de producción (sin mandar nada). El dueño pidió arreglar las seis respuestas flojas («Sí, arréglalas»):

1. **Dos preguntas juntas.** A «quisiera saber el costo y si dan constancia» llegaba el precio, una respuesta de grabaciones que nadie pidió, el cierre a la mitad y el certificado al final, con dos «Sí.» sueltos. Ahora, de las respuestas aprobadas del tema se toma la que se parece a la pregunta (desde 25 %, y sólo si el mensaje cubre al menos 40 % de las palabras de la pregunta aprobada) o, si ninguna, la más general (la de la pregunta más corta), sin su «Sí.» suelto; y el agregado de «dos preguntas» ya no corre cuando la respuesta de varias preguntas ya se armó.
2. **Datos pegados.** El agregado de una segunda pregunta exige que se parezca a la pregunta aprobada misma, no sólo a una variante («¿qué experiencia tiene?» se llevaba «¿Es nivel básico o avanzado?»). Lo agregado va antes del cierre (`beforeClose`).
3. **Lo que ya se dio no se pide.** Una respuesta agregada pierde «escribe «temario»» debajo del temario y «escribe «fechas»» debajo de las fechas (`withoutGiven`).
4. **No poder entrar en vivo es grabación.** «Si no puedo entrar en vivo, ¿cómo le hago?», «si me pierdo una clase», «si falto» se leen como grabación, no como modalidad. «¿Es en vivo?» sigue siendo modalidad.
5. **Otra fecha y otro país.** «¿Para cuándo hay otro?», «¿hay en enero?» y «¿cuándo es el siguiente curso?» preguntan por otra fecha (`NEXT`); «¿cuándo es la próxima clase?» no. Quien dice de qué país escribe («soy de Colombia», «desde Perú»; 18 países de una sola zona horaria) recibe «Sí puedes tomarlo desde Colombia: es en línea. Para ti empieza el lunes 14 de diciembre a las 8:00 p.m. (hora de Colombia)», calculado con la fecha del catálogo (`countryOf`, `copy.abroad`).
6. **Un número fuera de la lista.** «El 3» a una lista de 2 cursos recibe «La opción 3 no está en la lista» y la misma lista; antes, «esa pregunta no la tengo a la mano».

Probado en `test/respuestas-juntas.test.mjs` (falla sin los arreglos) y `test/whatsapp-multi.test.mjs` («el 3»). Pendiente del dueño, sin tocar: cuánto tiempo se pueden ver las grabaciones, si se puede pagar en partes y si hay descuento por grupo. En el conocimiento aprobado de GlobalVet siguen cuatro respuestas viejas que hablan de «enlace de pago», tarjeta y «no PayPal», contrarias a las vigentes (depósito, OXXO y PayPal): archivarlas lo decide el dueño.

## Fuera de este bloque

- **Cambiar de curso en el mismo chat** fuera de un número de WhatsApp de toda la marca («mejor el de geriatría»).
- Sinónimos que el catálogo no tiene («vacas» no encuentra «ganado bovino»; «exóticos», «no convencionales»): la recomendación sólo ve palabras del catálogo. Se resuelve con el temario o con respuestas aprobadas.
- Programar un recordatorio a quien dice «pago en la quincena»; avisar de nuevo al equipo cuando alguien insiste en la espera (hoy la conversación sigue en la cola, sin aviso extra).
- Los audios.
- Sin probar con IA real, en producción ni con WhatsApp real; las pantallas de Certificados y del chat no se revisaron en el navegador en este trabajo.

## Descuento por grupo (11 dic 2026)

El dueño definió el descuento por grupo de GlobalVet (10 % a cada persona desde 3 juntas) y se aprobó como conocimiento. El asistente no lo usaba: «somos 3, ¿nos hacen descuento?» caía en «déjame preparar la inscripción de todos» (aviso al equipo) y «¿tienen descuento por grupo?» en el precio con «no hay promoción vigente», porque las dos ramas no miraban el conocimiento. Ahora, si la marca tiene una respuesta aprobada que habla de descuento para varias personas (`groupDiscount` en `server/replies.mjs`), esas preguntas la reciben tal cual; si ya pide inscribir a varios, además le llega el aviso al equipo para armar los lugares. Sin esa respuesta, todo sigue como antes. El CRM no aplica el descuento solo: lo pone la persona del equipo al armar los pedidos. Probado en `test/descuento-por-grupo.test.mjs` (falla sin el arreglo); sin esquema nuevo. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `e37e84e`; Railway en SUCCESS, `/api/health` ok con el esquema `41+58.88a2a61e`, `/crm` 200; en el simulador de producción las dos frases reciben el 10 %). Ahí se vio que a «somos 3 personas, ¿nos hacen descuento?» se le pegaba debajo la respuesta aprobada «¿Puedo hablar con una persona?» (por la palabra «personas»), que ofrece un asesor: ahora tras el descuento de grupo no se pega otra respuesta, y el bloque que contesta la segunda pregunta nunca pega una respuesta que ofrece un asesor (regla «La IA siempre vende»). **Esta corrección, publicada en `main` el 11 dic 2026** con su «Sí, publícalo» (commit `b886149`; Railway en SUCCESS, `/api/health` ok, `/crm` 200; en el simulador de producción «somos 3 personas…» ya sólo recibe el descuento). Falta verlo en WhatsApp real.

## Cuatro respuestas flojas del flujo (11 dic 2026)

El dueño pidió seguir probando el flujo de GlobalVet con mensajes distintos. En el simulador del conector salieron cuatro respuestas flojas, y él pidió arreglarlas («Sí, arréglalas»):

- **«¿Lo puedo tomar si no soy veterinaria?»** recibía la respuesta de «Soy de otro país»: «veterinaria» y «veterinario» no se reconocían como la misma palabra, así que empataban y ganaba la más nueva. La comparación de palabras (`similarity` en `server/ai-provider.mjs`) ahora iguala la -a/-o final en palabras de cinco letras o más.
- **«¿Y si somos 3 amigas?»**, sin la palabra «descuento», no se reconocía y se lo pasaba a la IA. Ahora, si habla de varias personas y la marca tiene aprobado el descuento por grupo, recibe esa respuesta tal cual; si la marca tiene una sola respuesta de ese tipo, es ésa aunque no compartan palabras. «amigas», «amigos» y «colegas» cuentan como personas.
- **«Trabajo en las tardes, si no alcanzo a entrar»** se leía como «¿hasta cuándo me inscribo?» y recibía la ficha completa con la grabación al final. «no alcanzo a entrar» ya no es un plazo, «trabajo en las tardes» es una objeción de horario, y la respuesta empieza con la respuesta aprobada sobre grabaciones que más se parece («Te entiendo. Las sesiones son en la noche y quedan grabadas…»), sin decir «Te entiendo» dos veces.
- **«¿Se puede pagar con tarjeta desde Perú?»** recibía la respuesta general (con OXXO) y otra vez la hora de Perú. Ahora, si escribe desde otro país y la marca aprobó cómo se paga desde fuera de México, contesta con eso. La hora en su país se dice una sola vez por conversación.

Al revisarlo con las respuestas aprobadas de GlobalVet en un CRM local salió una quinta, que ya pasaba en producción, y el dueño pidió arreglarla («Sí, arréglala»):

- **«Soy estudiante, ¿tienen descuento?»** recibía la tarifa de estudiante y, debajo, la respuesta «¿Puedo tomarlo si soy estudiante o no soy veterinario?», porque «soy estudiante» se tomaba como una segunda pregunta. Ahora una parte del mensaje que sólo dice quién es («soy…», «trabajo…», «tengo…») sin preguntar nada no se contesta aparte.

Sin esquema nuevo ni pantalla. Probado en `test/flujo-flojas-dic11.test.mjs`, que falla sin los arreglos y comprueba que los casos vecinos no cambian; servidor 980 de 980. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commits `302cd9d` y `2c415b4`; Railway en SUCCESS con `2c415b4`, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las cinco frases salen bien y la hora de Perú sale una sola vez). Falta verlo en WhatsApp real.

## Tres respuestas flojas de la segunda ronda (11 dic 2026)

En una segunda ronda con el simulador del conector (12 mensajes nuevos), el dueño pidió arreglar las tres que no dependían de una regla suya («Sí, arréglalas»):

- **«¿El certificado tiene costo?»** sólo daba el precio del curso. Ahora, si la pregunta es por el certificado o la constancia (no por el curso), dice que no tiene costo aparte y va incluido en el precio, con la respuesta aprobada de lo que incluye el curso (`copy.certificateIncluded`). Si la marca no tiene esa respuesta, sale el precio como antes.
- **«Soy auxiliar en una estética canina, ¿me sirve?»** recibía la general «cuéntame a qué te dedicas» aunque ya lo había dicho. Ahora, si la persona dice a qué se dedica y pregunta si le sirve, y la ficha aprobada de ese curso («¿Para quién es este curso…?») nombra su perfil, contesta con la ficha (`suitsProfile`). Un perfil que la ficha no nombra sigue como antes.
- **Dudas de confianza.** «¿Es seguro pagar? ¿No es estafa?» salía con «si prefieres, te paso con un asesor», contra la regla de [La IA siempre vende](PLAN_IA_SIEMPRE_VENDE.md). Al revisarlo salieron dos peores, que ya pasaban en producción: «me da miedo inscribirme, no sé si confiar» armaba un pedido (se leía como inscribirse) y «¿cómo sé que no es fraude?» se trataba como queja. Ahora una duda de confianza antes de comprar (miedo, confiar, fraude, estafa, «es seguro») recibe la respuesta aprobada de confianza, la que no ofrece asesor primero (`trustDoubt`, `trustAnswer`). Quien dice que ya pagó, pide su dinero o dice que lo estafaron sigue siendo queja. Además, cualquier respuesta aprobada que termine en «y, si prefieres, te paso con un asesor…» sale sin esa cola cuando la persona no pidió a alguien (`copy.withoutAdvisorOffer`); si quitarla dejara casi nada, la respuesta va como está.

Sin esquema nuevo ni pantalla. Probado en `test/flujo-flojas-ronda2.test.mjs` (falla sin el arreglo) y en un CRM local con las 45 respuestas aprobadas de GlobalVet; servidor 982 de 982. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `eb5d6ac`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las cinco frases salen bien y «quiero inscribirme» sigue armando el pedido). Falta verlo en WhatsApp real.

Quedan para una regla del dueño: si alguien puede inscribirse cuando el curso ya empezó, y si las clases se pueden descargar.

## Tres respuestas flojas de la tercera ronda (11 dic 2026)

En una tercera ronda con el simulador del conector (13 mensajes nuevos), el dueño pidió arreglar las tres que no dependían de una regla suya («Sí, arréglalas»):

- **«¿Puedo pagar la mitad ahora y la mitad después?»** pasaba a una persona aunque la marca tiene aprobada «¿Tienen meses sin intereses o puedo pagar en partes?»: las palabras no se parecían lo bastante. Ahora, si sólo una respuesta aprobada habla de eso (partes, factura, varias personas o cuenta), la contesta.
- **«¿El curso es en vivo o grabado?»** iba a la IA con una respuesta que no tenía que ver («Soy de otro país»). Ahora dice las dos cosas con lo aprobado de modalidad («¿El curso es en línea o presencial?») y de grabación, sin el «Sí.» suelto con que empiezan (`liveAndRecording`). Si falta una de las dos, todo sigue como antes.
- **Recomendar un solo curso** decía «te pueden servir estos cursos» y «responde con el nombre del que te interesa». Ahora va en singular (`copy.recommend`).

Sin esquema nuevo ni pantalla. Probado en `test/flujo-flojas-ronda3.test.mjs` (falla sin el arreglo) y en un CRM local con las 45 respuestas aprobadas de GlobalVet; servidor 984 de 984. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `03589ad`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las tres salen bien y con tres cursos sigue en plural). Falta verlo en WhatsApp real.

Quedan para el dueño: si hay reembolso («si no me gusta, ¿me regresan mi dinero?» se trata hoy como queja) y cuánto dura cada clase (lo aprobado dice una hora; el horario de Primeros auxilios, de 7 a 9 p.m.).

## Respuestas de la prueba de Bioterra (15 dic 2026)

El 15 dic 2026 se probó el asistente de Bioterra con el simulador del conector: una ronda de 14 clientes y otra de 24 preguntas. El dueño pidió arreglar las fallas que eran del programa («Sí, arréglalas»):

- **«¿Tienen curso de ajolotes?»** recibía «No vendemos productos, organismos ni equipo», aunque Bioterra tiene ese curso. El curso no tiene grupo abierto, así que no estaba en la lista de cursos que se recomiendan, y ganaba una respuesta aprobada parecida. Ahora, si el tema es de un curso activo de la marca sin grupo abierto, el asistente dice que el curso existe y que por ahora no tiene fecha, y da la lista de los que sí la tienen. No promete abrir un grupo. Va en `closedList` en `server/replies.mjs` y en `copy.noOpening`. De paso, «ajolotes» y «ajolote» ya se reconocen como la misma palabra: la «e» final se quita igual que la «o» y la «a» (`wordKey` en `server/lib/sales-replies.mjs`).
- **Temario de relleno.** Los 9 cursos con grupo abierto de Bioterra tenían de temario «Por completar por el equipo…» o «Temario de ejemplo… (pendiente el real)», y el asistente lo mandaba tal cual. Ahora un temario así no sale por ningún camino: ni la respuesta, ni el botón «Temario» del chat, ni los recorridos. En su lugar dice «El temario detallado de *…* te lo comparto por aquí en cuanto lo tenga listo», y al equipo le llega un aviso por dentro. Un temario de relleno tampoco sirve para reconocer de qué trata un curso (`server/lib/syllabus-filler.mjs` y `syllabusBody` en `server/reply-copy.mjs`).
- **«¿Qué diferencia hay con el de oceanografía?»** cambiaba de curso o no se entendía. Ahora pone los dos cursos lado a lado con lo que dice el catálogo (docente, inicio, sesiones, precio y temario real) y pregunta a qué se dedica la persona para recomendarle uno. No cambia el curso de la conversación (`compareAsk` y `copy.compare`).
- **«Si empezó el lunes y me inscribo el martes, ¿aún puedo?»** armaba un pedido, como si dijera «quiero inscribirme». Ahora contesta la respuesta aprobada de inscribirse con el curso ya empezado, si la marca la tiene (`lateJoinAsk`).
- **«¿Y cuánto me quedaría?»**, justo después de la respuesta del descuento de estudiante, recibía lo de las horas de la constancia. Ahora sigue hablando de esa tarifa: repite la condición aprobada y, debajo, el precio sin descuento del catálogo. Sólo cuenta si el último mensaje del asistente fue esa tarifa (`rateFollowup`, `copy.priceWithout`).

La quinta falla de la lista, «pasar a una persona cuando la marca no tiene a nadie», no era del programa. El aviso por dentro ya le llega a administración cuando nadie tiene asignada la marca (`taskRecipients` en `server/operations.mjs`). Aun así conviene asignarle a alguien.

Sin esquema nuevo ni pantalla. Probado en `test/bioterra-respuestas.test.mjs`, que falla sin los arreglos y trae un caso vecino por cada cambio. **Publicado en `main` el 15 dic 2026** con el «Sí, publícalo» del dueño (commit `7d581a8`; `/api/health` ok con el esquema `41+60.ad3ba097` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción de Bioterra salen bien: los ajolotes (dice que existe sin fecha), el temario de relleno (no se manda), la comparación con LGEEPA, «ya empezó, ¿aún puedo?» y «¿cuánto me quedaría?»; y «¿venden peces?» y «quiero inscribirme» siguen igual). Falta verlo en WhatsApp real.

Quedan para el dueño, y ninguno es código:

- Los temarios reales de los 9 cursos.
- El docente de la nueva LGEEPA.
- Asignarle a alguien a Bioterra.
- Correr la evaluación de Bioterra, que ya tiene 14 casos en su banco.

**Después de aprobar el conocimiento (15 dic 2026, tarde).** Con el «Sí, hazlos» del dueño se aprobaron por el conector 4 de los 5 borradores; el de «¿cuánto me quedaría con el descuento?» se archivó, porque el asistente lo tomaba como una segunda regla de descuento de estudiante y dejaba de contestar «soy estudiante, ¿hay descuento?» (el arreglo de `rateFollowup` ya lo cubre). La de pagar en partes se cambió por una que dice «No se puede pagar en partes ni a meses: …», porque el asistente sólo reconoce una respuesta de partes si su texto habla de partes. Al volver a probar salió un último detalle del programa: «¿qué formas de pago aceptan?» recibía esa respuesta de partes (también nombra OXXO y PayPal, y era la más nueva). Ahora la respuesta de «¿cómo pago?» no puede ser una de pagos en partes (`methodsHit` en `server/replies.mjs`; caso nuevo en `test/bioterra-respuestas.test.mjs`). **Publicado en `main` el 15 dic 2026** con el «Sí, publícalo» del dueño (commit `2cd80e2`; `/api/health` ok con el esquema de siempre; en el simulador de producción «¿qué formas de pago aceptan?» y «¿cómo pago?» dan la de formas de pago con el nombre en el concepto, «la mitad ahora…» da la de partes y «soy estudiante, ¿hay descuento?» la aprobada).

## Respuestas flojas de la undécima ronda (11 dic 2026)

De la undécima ronda de pruebas en el simulador de producción de GlobalVet (14 mensajes). **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `3a1714f`; Railway en SUCCESS, `/api/health` ok con el esquema de siempre; las siete frases comprobadas en el simulador de producción; falta verlo en WhatsApp real):

- **«¿Cuántas sesiones son y qué días?»** sacaba el horario dos veces: la ficha de fechas ya lo trae y la parte de
  duración lo volvía a poner. Con sesiones programadas, la parte de duración ya no lo repite (`several()`).
- **«¿Cuánto me sale para 2 personas?»** contestaba sólo «Sí: si se inscriben 3 o más…». **«Mi esposo también quiere,
  ¿cuánto sería por los dos?»** pasaba al equipo y pedía «dime cuántas personas son» sin dar ningún precio. Ahora las dos
  dan el precio del catálogo por persona y la suma (`copy.pairPrice`) y, si la marca aprobó el descuento por grupo, la
  frase que dice desde cuántas personas aplica (sin el «Dime cuántas personas son», que ya lo dijo). Cuando alguien más
  quiere inscribirse, al equipo le llega el aviso por dentro para armar los dos lugares; la persona no pasa a la cola.
  Con tres o más, todo sigue igual. De paso, «Queremos inscribirnos los dos» ya cuenta como varias personas.
- **«¿Cuánto cuesta en dólares?»** repetía el precio en pesos como si no hubiera preguntado. Ahora agrega que el precio
  está en pesos mexicanos y, si la marca lo aprobó, cómo se paga desde fuera de México (la frase de «Soy de otro país»).
  No convierte: el CRM no tiene tipo de cambio.
- **«Me equivoqué de curso, yo quería el de dermatología»** cambiaba de curso pero se iba a la IA. Ahora un mensaje que
  sólo cambia de curso (sin pregunta) da la ficha del curso nuevo sin consultarla; si además pregunta algo («vivo en
  Colombia, ¿puedo tomar el de…?»), la IA sí contesta con el curso elegido.
- **«¿Me mandas el flyer?»** a media plática volvía a saludar («Hola, Alumno. Te comparto la información…»). A media
  plática la ficha va sin el saludo de la marca; si la persona vuelve a saludar, se le saluda. También aplica al elegir
  curso de una lista.
- **«¿Dónde veo las grabaciones?»** empezaba con «Sí.» (la única respuesta aprobada de grabación sale tal cual). A una
  pregunta abierta (dónde, cómo, cuándo, cuál, quién…) se quita el «Sí.» o «No.» del principio.

Probado en `test/flujo-flojas-ronda11.test.mjs` con las respuestas aprobadas de GlobalVet tal cual (falla sin los
arreglos); se ajustaron `test/sales-replies.test.mjs` (el precio para dos) y `test/whatsapp-multi.test.mjs` (la ficha
sin saludo trae el título en mayúsculas). Quedan para el dueño: si el certificado lleva el número de cédula y si hace
falta material o un animal para practicar.

## Respuestas flojas de la décima ronda (11 dic 2026)

De la décima ronda de pruebas en el simulador de producción de GlobalVet:

- **«¿Las clases son de lunes a jueves?»** iba a la IA: los nombres de los días no contaban como pregunta de horario.
  Ahora «son de lunes…», «lunes a jueves», «hay clases los sábados» y «hay clases entre semana / el fin de semana» dan el
  horario. «Regreso el lunes» y un mensaje que sólo menciona «entre semana» no cambian (la cuida `test/mcp.test.mjs`).
- **«¿Necesito cámara o micrófono para las clases?»** iba a la IA sin fuente. Cuenta como requisitos y contesta lo
  aprobado de qué se necesita.
- **«Ya pagué, ¿a nombre de quién sale el certificado?»** sólo acusaba el pago. Ahora también pega la respuesta aprobada
  de cómo escribir el nombre para el certificado.
- **«¿Me lo recomiendas si apenas voy en tercer semestre?»** preguntaba «¿qué tema te interesa?» como si no hubiera
  curso. «Me lo recomiendas» habla del curso de la plática: contesta su ficha (`thisCourseAsk`). «¿Cuál me recomiendas?»
  sigue preguntando el tema.
- **«¿Puedo pagar en OXXO hoy y mañana te mando el ticket?»** salía como «sin prisa, cuando estés listo». Si pregunta
  si puede pagar por OXXO, transferencia, depósito o PayPal y la respuesta aprobada de pagos nombra esa vía, sale «¡Claro!»
  con esa respuesta (que ya pide el comprobante). «Te pago el viernes» sigue igual.

Prueba: `test/flujo-flojas-ronda10.test.mjs` (falla sin los arreglos). Sin esquema nuevo. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `49efb99`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción «lunes a jueves» da el horario, «ya pagué, ¿a nombre de quién…?» acusa el pago y da lo del nombre, «¿me lo recomiendas…?» da la ficha de Primeros auxilios, OXXO da «¡Claro!» con las formas de pago, y «te pago el viernes» y «¿cuál me recomiendas?» siguen igual; la de cámara ya es requisitos, pero en producción la IA la redacta con «¿Hay requisitos, tareas o examen?» en lugar de «¿Qué necesito para tomar el curso?»). Falta verlo en WhatsApp real.

**Ajuste de la cámara (11 dic 2026, 11 dic 2026).** En producción hay cinco respuestas
de requisitos y la de cámara caía en «¿Hay requisitos, tareas o examen?» (25 % de parecido), que no habla del equipo.
Ahora una pregunta que nombra cámara, micrófono, audífonos, bocinas o computadora junto con «necesito», «ocupo», «hay
que», «tengo que», «debo» u «obligatorio» (y no menciona el celular o la tableta, que tienen su propia respuesta) recibe tal cual la respuesta aprobada «¿Qué necesito para tomar el curso?»
(la que habla de internet y un dispositivo); «¿hay requisitos?» sigue igual. La prueba siembra las cinco respuestas de
requisitos con su texto real y falla sin el arreglo. Sin esquema nuevo. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `1b2ea36`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción la de cámara da tal cual «¿Qué necesito para tomar el curso?», «¿necesito computadora o puedo desde el celular?» da la del celular y «¿hay requisitos?» sigue igual). Falta verlo en WhatsApp real.

## Respuestas flojas de la novena ronda (11 dic 2026)

De la novena ronda de pruebas en el simulador de producción de GlobalVet:

- **«¿Me pasas el link para entrar a la clase?»** iba a la IA con la respuesta del certificado de respaldo: «link» no
  contaba como «enlace». Sin compra (`classLinkAsk`), contesta la respuesta aprobada de cuándo llega el enlace; con compra
  la siguen atendiendo los accesos.
- **«¿Cuándo es el siguiente curso? Este ya no alcanzo»** repetía la ficha completa de la apertura que la persona no
  alcanza. Sin otra apertura, `copy.nextEdition` dice corto cuál es la única fecha y ofrece «Avísame».
- **«¿Hay precio para egresados?»** decía «Déjame confirmar…» sin ningún precio. Ahora, mientras una persona lo confirma
  (el aviso por dentro de siempre), da el precio de siempre (`copy.priceMeanwhile`). Si hay precio de egresados lo decide
  el dueño.

Prueba: `test/flujo-flojas-ronda9.test.mjs` (falla sin los arreglos). Sin esquema nuevo. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `731c357`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción el link de la clase da cuándo llega el enlace, «el siguiente, este ya no alcanzo» da la única fecha en una línea con «Avísame», egresados da el precio de $650 mientras se confirma, y «soy estudiante, ¿descuento?», «¿cuándo empieza?» y «¿cuál es el enlace de la clase?» siguen bien). Falta verlo en WhatsApp real.

## Respuestas flojas de la octava ronda (11 dic 2026)

De la octava ronda de pruebas en el simulador de producción de GlobalVet:

- **«¿Quién es la doctora que lo da? ¿Tiene experiencia?»** iba a la IA con la respuesta de validez del certificado de
  respaldo: «doctora» no contaba como pregunta por el docente. Ahora «quién es la doctora/el doctor/el ponente» y «la doctora
  que lo da» dicen el docente de la apertura (`copy.teacher`). «Soy doctora, ¿me sirve?» no cambia: decir el propio perfil
  no pregunta por el docente. Lo de la experiencia no se contesta porque el catálogo no guarda la trayectoria del docente.
- **«¿Sirve para dueños de mascotas o sólo veterinarios?»** iba a la IA sin fuente. Una pregunta de para quién es el curso
  (`AUDIENCE_ASK`) usa la ficha del curso («¿Para quién es este curso…?») si nombra el perfil que se pregunta; si no lo
  nombra, sigue la respuesta general de siempre.
- **«Me interesa, pero es el 18 de enero y regreso de vacaciones el 20»** recibía la ficha otra vez (por «me interesa»).
  Un mensaje de que se va a perder clases (vacaciones, viaje, «no voy a estar») recibe la respuesta aprobada de la
  grabación con «¡Sin problema!» en lugar del «Sí.» suelto (`awayFromClass`).
- **«¿Hacen cursos presenciales?»** iba a la IA: la regla sólo conocía «presencial». Ahora también «hacen/tienen/hay…
  cursos presenciales» o «virtuales»; «¿tienen estacionamiento para las clases presenciales?» sigue sin respuesta (la
  cuida `test/memory-context.test.mjs`).

Prueba: `test/flujo-flojas-ronda8.test.mjs` (falla sin los arreglos). Sin esquema nuevo. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `d3ffeff`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción la doctora da el docente, «dueños de mascotas» da la ficha de Primeros auxilios, «regreso de vacaciones el 20» da la grabación con «¡Sin problema!», «¿hacen cursos presenciales?» ya es modalidad y la IA la redacta con lo aprobado de modalidad, y «¿quién da el curso?», «¿queda grabado?» y «¿es para veterinarios o también estudiantes?» (ahora con la ficha de Dermatología) salen bien). Falta verlo en WhatsApp real.

## La duración de cada clase depende del curso (11 dic 2026)

El dueño aclaró que las clases duran «mayormente una hora, a veces dos», según el curso. La respuesta aprobada de GlobalVet
«¿Cuánto dura cada clase?» decía «Cada sesión en vivo dura una hora» para todos, y salía encima del horario aunque éste
dijera 7:00 a 9:00 p.m. Ahora, si la apertura tiene su horario con la duración de cada sesión, «¿cuánto dura el curso?»
empieza con el total del horario («En total son 8 horas: 4 sesiones de 2 horas») y no pone encima esa respuesta general;
«¿cuánto dura cada clase?» ya lo decía por el horario, ahora en horas («dura 2 horas») en vez de minutos
(`duracion_por_clase`, versión 2). Sin horario, la respuesta aprobada sale como antes. Se dejó en borrador una respuesta
corregida («depende del curso: la mayoría duran una hora y algunas, dos…») para que el dueño la apruebe y archive la vieja.
Ojo: el horario que tienen hoy los cursos de GlobalVet (7:00 a 9:00 p.m.) es el de ejemplo cargado el 8 dic 2026; hacen falta
los reales.

Probado en `test/duracion-por-curso.test.mjs` (falla sin el cambio). **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `fb2a278`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción «¿cuánto dura el curso?» da «En total son 8 horas: 4 sesiones de 2 horas» sin «una hora» encima, «¿cuánto dura cada clase?» da «dura 2 horas», y «¿cuándo empieza?» y la grabación siguen igual). Falta que el dueño apruebe el borrador corregido y archive la respuesta vieja, y verlo en WhatsApp real.

## Respuestas flojas de la séptima ronda (11 dic 2026)

De la séptima ronda de pruebas en el simulador de producción de GlobalVet:

- «¿Es para médicos veterinarios o también estudiantes?» recibía «Tenemos 4 cursos de ese tema, ¿cuál te interesa?»
  («veterinarios» coincide con varios títulos). Preguntar para quién es el curso ya no ofrece otros cursos (`AUDIENCE` en
  `server/course-match.mjs`); contesta la respuesta aprobada de para quién es.
- «Ok, me interesa, ¿cómo pago?» recibía la respuesta de pagos en partes (y «¿cómo pago?» suelto, la de validar el pago).
  Una pregunta general de cómo pagar toma la respuesta aprobada «¿Cómo puedo pagar?» o, si no está, la que lista las formas
  de pago (`methodsHit` en `server/replies.mjs`).
- «¿Puedo pagar en dólares?» recibía la de pagos en partes. Una pregunta por otra moneda toma la respuesta aprobada de pagar
  desde fuera de México, igual que nombrar otro país.
- «¿Cuántas horas dura en total?» daba el horario sin la suma. Ahora, si todas las sesiones del horario tienen su duración,
  empieza con «En total son 8 horas: 4 sesiones de 2 horas.» (`copy.totalHours`).

Probado en `test/flujo-flojas-ronda7.test.mjs` y con las respuestas aprobadas de GlobalVet en un CRM local. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `982103f`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las cuatro frases salen bien —la de para quién es el curso la redacta la IA con la respuesta aprobada— y «¿se puede pagar en partes?», «¿aceptan tarjeta?», «¿también tienen cursos de gatos?» y «¿cuánto dura el curso?» siguen igual). Falta verlo en WhatsApp real. Ojo: el horario de GlobalVet tiene sesiones de 2 horas y la respuesta aprobada «¿Cuánto dura cada clase?» dice una hora; lo decide el dueño. Queda para el dueño: cuánto tiempo quedan las grabaciones (hay un borrador
esperando su visto bueno).

## Respuestas flojas de la sexta ronda (11 dic 2026)

De la sexta ronda de pruebas en el simulador de producción de GlobalVet:

- «Nos inscribimos 3, ¿hay descuento?» armaba un pedido de una sola persona. «Nos inscribimos 3» (y «nos apuntamos los
  dos», etc.) ya cuenta como grupo (`GROUP` en `server/lib/sales-replies.mjs`), así que con «descuento» sale el descuento
  de grupo aprobado.
- «Me inscribí pero no me llegó nada» iba a la IA: sin compra en ese chat, «accesos» no se considera. Ahora, cuando dice que
  se inscribió o registró y no le llegó nada (correo, mensaje, confirmación), es posventa aunque no haya compra en ese chat:
  «No encuentro una inscripción activa en este chat. Déjame revisarlo…» y aviso por dentro al equipo (`NOTHING_ARRIVED`).
  «Pagué pero no me llegó nada» sigue por «ya pagué».
- «¿A qué hora es en Argentina?» daba sólo la hora de México. Ahora la hora del país también se reconoce cuando pregunta
  «hora/horario … en/de/para <país>», sin «soy de» (`HOUR_IN_COUNTRY` en `server/replies.mjs`).

Probado en `test/flujo-flojas-ronda6.test.mjs` (falla sin los arreglos) y con las respuestas aprobadas de GlobalVet en un
CRM local. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `f8f7cd6`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las tres frases salen bien y «pagué pero no me llegó nada», «somos 3, ¿hay descuento?», «quiero inscribirme» y «¿a qué hora empieza?» siguen igual). Falta verlo en WhatsApp real. Queda para el dueño: si hay reembolso («si no me gusta,
¿me regresan mi dinero?» hoy se trata como queja y pasa al equipo).

## Respuestas flojas de la quinta ronda (11 dic 2026)

De la quinta ronda de pruebas en el simulador de producción de GlobalVet:

- «Si falto a una clase, ¿pierdo el certificado?» recibía «**Sí.** Cada sesión se graba…», que se lee como «sí lo
  pierdes». Ahora, cuando se pregunta por el certificado o la constancia al faltar o no poder entrar, sale la respuesta
  aprobada que habla del certificado con la grabación, sin el «Sí.» suelto (`certAbsence` en `server/replies.mjs`).
- «Ya me inscribí, ¿cuándo empieza?» recibía primero las formas de pago, y al final otra invitación a inscribirse. Ahora
  da la fecha y el horario del catálogo y, si su inscripción está activa, lo dice; si no, le pide su comprobante (lo
  valida una persona) (`enrolledAsk`, `copy.enrolledSchedule`). La parte «ya me inscribí» ya no busca otra respuesta.
- «Ya me inscribí» suelto recibía el descuento de grupo (se parecía a «inscribimos»). Ahora pide el comprobante o dice que
  la inscripción está activa (`enrolledClaim`, `copy.enrolledNext`).
- «¿Cuántos alumnos son por grupo?» iba a la IA. Si la apertura tiene cupo en el catálogo, dice el tamaño del grupo
  (`groupSizeAsk`, `copy.groupSize`); sin cupo, todo sigue igual.

Probado en `test/flujo-flojas-ronda5.test.mjs` (falla sin los arreglos) y con las respuestas aprobadas de GlobalVet en un
CRM local. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `f654d89`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción las cuatro frases salen bien y «¿cuándo empieza?», «¿dan certificado?», la grabación, el descuento de grupo y «¿hay cupo?» siguen igual). Falta verlo en WhatsApp real. Queda para el dueño: si en clase se pueden hacer
preguntas (no hay respuesta aprobada). Vistas en la misma ronda y sin tocar: «nos inscribimos 3, ¿hay descuento?» arma un
pedido en lugar de dar el descuento de grupo, y «me inscribí pero no me llegó nada» no se reconoce.

## Dos respuestas flojas de la cuarta ronda (11 dic 2026)

En una cuarta ronda con el simulador del conector (11 mensajes nuevos), el dueño pidió arreglar las dos que no dependían de una regla suya («Sí, arréglalas»):

- **«¿Lo puedo ver desde el celular?»** y **«¿necesito computadora o puedo desde el cel?»** iban a la IA o a la respuesta de requisitos: la frase se reconoce como requisito y la respuesta aprobada («¿Puedo tomar el curso desde el celular?») está en modalidad, un tema que se dejaba fuera. Ahora una pregunta por el aparato (celular, cel, tableta, computadora…) toma la respuesta aprobada del celular. (La primera versión, `43343aa`, además dejaba que requisitos y modalidad compartieran respuestas; en producción eso hizo que «¿qué necesito para tomar el curso?» tomara la del celular, que tiene esa frase entre sus variantes y es más nueva. Corregido en el commit siguiente, con su prueba.)
- **«Está muy caro»** pedía dos veces que escribiera «Quiero inscribirme»: una en la respuesta aprobada de pagos en partes que se pega dentro y otra al cierre. Ahora la frase de invitación de la respuesta pegada se quita (`copy.withoutEnrollInvite`); sola, la respuesta aprobada sale como está.

Sin esquema nuevo ni pantalla. Probado en `test/flujo-flojas-ronda4.test.mjs` (falla sin el arreglo) y en un CRM local con las 45 respuestas aprobadas de GlobalVet; servidor 986 de 986. **Publicado en `main` el 11 dic 2026** con el «Sí, publícalo» del dueño (commit `43343aa`) y su corrección con el «Sí, publícala» (commit `9a06527`; Railway en SUCCESS con ese commit, `/api/health` ok con el esquema `41+59.ec7ea84d` de siempre, `/crm` 200, `/mcp` 401; en el simulador de producción el celular, «está caro», «¿qué necesito para tomar el curso?» y «¿hay requisitos?» salen bien). Falta verlo en WhatsApp real.

Queda para el dueño: si los cursos tienen parte práctica («¿hay prácticas o es pura teoría?» no tiene respuesta aprobada).

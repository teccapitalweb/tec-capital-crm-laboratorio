# La IA siempre vende

**Estado:** **Publicado en `main` el 10 dic 2026** con el «Sí, publícalo» del dueño (commit `14ced9e`; comprobado tras el despliegue: Railway en SUCCESS con ese commit, la migración `replies/0005-ia-siempre-vende` aplicada, `/api/health` ok con el esquema `41+57.6c776825`, `/crm` 200, `/mcp` 401). Sin esquema nuevo de tablas;
una migración con nombre de datos (`replies/0005-ia-siempre-vende`) y ninguna pantalla nueva.

## La regla del dueño

> «Nunca le diga al cliente que te contacte con un asesor hasta que la persona lo diga; siempre el que va a vender será la
> IA, siempre.» (10 dic 2026)

Antes, el asistente pasaba a una persona en muchos momentos (no entendió dos veces, ya pagué, accesos, factura, meses,
grupos, precio de estudiante, reembolso, curso sin fecha…) y le decía al cliente «escribe *asesor*» o «un asesor te
escribe». Desde este cambio:

1. **La IA sigue atendiendo y vendiendo.** Ningún mensaje del asistente ofrece ni anuncia a una persona.
2. **Lo que necesita a alguien del equipo llega por dentro.** El asistente contesta («Déjame revisarlo y te escribo por
   aquí», «Lo estoy validando…») y al equipo le llega un aviso tipo `task` (campanita y celular) con lo que hay que hacer.
   El chat **no** pasa a la cola ni se apaga el asistente.
3. **Sólo si el cliente lo pide** («asesor», «quiero hablar con una persona», «¿me puede atender alguien?») el chat pasa
   a una persona, como siempre (intención `human`).

## Qué cambió en el motor (`server/replies.mjs`)

- El plan de respuesta tiene un campo nuevo `task = { kind, what? }`. `handoff` sólo queda para cuando el cliente pide a
  una persona (y para el abandono técnico tras cinco intentos fallidos, que no le escribe nada al cliente).
- `commit()` manda el aviso con `operations.alertTask` (`server/operations.mjs`): a quien atiende el chat, a las personas
  de reparto, a las de la marca o a administración; uno por chat, tipo y día. Sin filtro de horario: el aviso espera.
- Tipos de aviso (`TASK_TITLES`): `pay` (avisó que pagó · valida su pago), `access` (necesita sus accesos), `complaint`
  (queja o reembolso), `order` (quiere inscribirse y no hay cobro automático), `group` (varias personas), `notify`
  (avisarle de la siguiente fecha), `stuck` (el asistente no le entendió), `confirm` (confirmar algo concreto: precio de
  estudiante, duración por clase, factura, meses, importe acordado, otra fecha…).
- **Sin respuesta:** al llegar al tope de «sin respuesta» ya no se ofrece una persona: sale `copy.stuck` («Perdona, no te
  entendí bien. ¿Me lo dices con otras palabras?» con lo que sí puede contar) y los botones Precio · Fechas · Quiero
  inscribirme; al equipo le llega «El asistente no entendió a …».
- **Inscribirse sin cobro automático:** se adjunta la imagen «Datos de pago» de la marca (si existe) y se pide el
  comprobante; al equipo le llega «quiere inscribirse · mándale cómo pagar».
- **Formas de pago y datos de cuenta:** siempre con la imagen «Datos de pago» cuando la marca la tiene.
- **«Está caro» / «lo pienso»:** el aviso de venta caliente sigue igual, pero el texto ya no dice «ya le avisé a una
  persona»; termina invitando a inscribirse.
- La lista de áreas, la de cursos, el cupo, el horario y el menú ya no llevan «escribe asesor».

## Qué no cambió

- Pedir una persona sigue pasando a una persona (`copy.human`, cola de siempre).
- Los recorridos que tienen un paso «Pasar a una persona» lo siguen haciendo: es una decisión de quien arma el recorrido.
- El asistente **nunca** confirma un pago ni da accesos por su cuenta: sólo acusa y avisa por dentro.
- El aviso de venta caliente (`hot`) y su recuadro emergente.

## Medición

- El banco de evaluación cuenta un aviso por dentro como «interviene una persona» (antes «escala a persona»), así los
  casos «Reporta un pago hecho» y «Queja con reembolso» siguen midiendo lo mismo. El caso de fábrica «Pregunta fuera de
  guion» pedía la palabra «asesor»; ahora pide «precio» (la migración `replies/0005-ia-siempre-vende` lo actualiza en las
  bases donde nadie lo editó).
- `probar_respuesta_asistente` y la simulación de hilos del conector marcan `derivaAlEquipo` también con un aviso por
  dentro.
- «Preguntas sin respuesta» sigue juntando las preguntas de tarifa por perfil sin política (ahora se leen por la decisión
  de la habilidad, no por el pase).

## Costo

Como la IA atiende más conversaciones hasta el final, gasta un poco más del tope mensual. El tope y sus frenos no
cambian.

## Pruebas

Las pruebas que daban por hecho el pase se pusieron al día (venta, asistente, respuestas, textos, modo real, aviso de
venta caliente, carrusel, recorridos, varios números, IA lee el mensaje, evaluación, intenciones, conector, simulador,
precio de estudiante y sobrante de transferencia). Cada texto de `server/reply-copy.mjs` que llega al cliente se revisa
para que no diga «asesor», «una persona» ni «le avisé» (`test/reply-copy.test.mjs`).

**Falta:** verlo en WhatsApp real.

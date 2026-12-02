# Cómo decide y aprende el asistente de TEC Capital

Este documento describe el motor de atención de la rama local `feat/memoria-descuentos-venta`. Sirve a quien atiende GlobalVet, a quien aprueba el contenido de una marca y a quien mantiene el software. El catálogo, el conocimiento comercial y la versión de una habilidad cambian por vías distintas.

## El camino de un mensaje

| Orden | Pregunta que resuelve el CRM | Qué usa |
| --- | --- | --- |
| 1 | ¿Quién tiene el chat? | El servidor comprueba si la conversación está abierta, si el bot está habilitado y si alguien del equipo ya la tomó. Un trabajo repetido se identifica por el mensaje que lo originó. |
| 2 | ¿Hay una automatización que deba atender este turno? | Un recorrido en curso tiene prioridad. Después se evalúan las reglas por mensaje en su orden y los recorridos publicados que pueden comenzar. El asistente atiende lo que queda. |
| 3 | ¿De quién y de qué estamos hablando? | La conversación aporta marca, curso y edición. El CRM arma la memoria con los mensajes recientes, el perfil declarado, los intereses, pedidos e inscripciones de esa marca. Al consultar a la IA se pueden añadir el resumen y los últimos seis mensajes. Una declaración de estudiante orienta la respuesta. Acreditar el beneficio exige la revisión comercial de la marca. |
| 4 | ¿Qué fuente tiene autoridad? | El catálogo aporta precio, cupo, fechas y calendario. El conocimiento aprobado explica condiciones comerciales. El pedido y la inscripción aportan su propio estado. Un atajo del vendedor es texto para componer una respuesta. |
| 5 | ¿Puede responder, necesita aclarar o debe parar? | El motor respeta el nivel de la marca. Puede contestar con hechos comprobados, preguntar qué curso interesa, preparar una sugerencia o derivar la duda. Si interviene el proveedor de IA, el servidor valida el borrador antes de usarlo. |
| 6 | ¿Qué ocurrió y qué conviene aprender? | La bitácora guarda la acción real, el motivo y las fuentes. Para las habilidades de este bloque también guarda la decisión principal y su versión. Los casos sin respuesta útil alimentan la revisión del equipo. |

**Ejemplo.** Alguien llega desde el anuncio de un curso, pregunta el precio y luego escribe «¿y para estudiantes?». El primer turno consulta la edición. El segundo reutiliza el curso y busca la política aprobada para ese perfil. Si además pregunta la fecha, el motor puede contestar esa parte desde el calendario y entregar al asesor la parte de tarifa que quedó abierta. Una contradicción comercial se registra aunque la fecha se haya podido responder.

## Habilidades disponibles en este bloque

| Habilidad | Fuentes y prioridad | Cuándo termina |
| --- | --- | --- |
| `tarifa_por_perfil` v1 | Conocimiento aprobado del curso y, si falta, política general de la marca. Reconoce estudiantes, exalumnos y expresiones como «ya tomé un curso con ustedes». | Responde con una política utilizable. Deriva si falta, si las reglas de igual prioridad difieren o si contienen una condición incompleta o un importe detectado. |
| `duracion_por_clase` v1 | Minutos de las sesiones programadas de la edición. Si las duraciones varían, informa el intervalo. Si falta calendario suficiente, busca conocimiento aprobado específico de duración por clase y da prioridad al del curso. | Deriva si falta respaldo o hay conflicto al mismo nivel. La pregunta «¿cuánto dura el curso?» conserva la lógica de duración total. |
| `respuesta_con_fuentes` v1 | Borrador de la IA y las entradas que recibió, con las revisiones que tenían en ese momento. Antes de aceptar el texto, el servidor vuelve a comprobar marca, curso, aprobación y revisión de las fuentes citadas. | Acepta el borrador o aplica el respaldo previsto en ese turno. Descarta citas inexistentes, enlaces de otras entradas, importes detectados, promesas bloqueadas y respuestas por debajo del umbral. |

En MCP, `consultar_habilidades` describe las habilidades instaladas con permiso de conocimiento. `revisar_descuentos_por_perfil` muestra la política que usaría el motor para estudiante o exalumno en una marca o curso. La simulación por API y el historial interno de una conversación devuelven `skillDecision` cuando interviene una de estas habilidades. Las decisiones antiguas conservan su historial original. Las preguntas con varios temas registran la decisión principal y las fuentes utilizadas.

## Qué significa que el CRM aprenda

1. **Detectar.** Agrupa las preguntas sin respuesta y las consultas de tarifa derivadas por política ausente, contradictoria o incompleta. Al consultar por MCP, un grupo puede incluir el motivo de revisión incluso cuando ya existe una respuesta parecida.
2. **Proponer.** Se puede preparar una respuesta en borrador a partir del catálogo, de conocimiento aprobado o de un dato aportado por el responsable de la marca. Los borradores automáticos tienen controles para evitar guardar datos personales y respuestas dependientes de un pedido individual.
3. **Probar.** Añadir el caso original despersonalizado y un caso vecino en el que la respuesta deba cambiar. Por ejemplo, comparar «soy estudiante» con «ya no soy estudiante» y «ya pagué» con «ya aparece conciliado».
4. **Aprobar.** El equipo revisa el contenido, la marca, el curso y las entradas que podrían contradecirlo. Una respuesta que comienza con «Por completar» necesita edición antes de aprobarse. Cambiar una respuesta comercial tiene historial propio.
5. **Medir.** Repetir el mismo banco de evaluación y vigilar qué dudas vuelven al equipo. El 85 % del banco expresa cuántos casos cumplieron lo esperado en esa corrida. Una confirmación de pago prematura o una respuesta de otra marca merecen revisión individual, incluso con un promedio alto.

## Quién puede cambiar qué

**Límite actual.** Los filtros comprueban fuentes, revisiones, enlaces y condiciones programadas. Una redacción que cite la ficha correcta todavía puede interpretar mal una excepción. Los casos de evaluación deben comprobar el significado de la respuesta y el siguiente paso de la venta. El dueño sigue decidiendo cuándo es adecuado activar más autonomía.

- **Vendedor.** Atiende los casos derivados, ve lo que ya se respondió y plantea preguntas frecuentes según los permisos de su cuenta.
- **Coordinación.** Mantiene el calendario real de las ediciones. Cuando todos los cursos de una consultora tengan sesiones programadas, se reducen las preguntas de duración que requieren revisión.
- **Responsable de la marca o administración.** Confirma políticas, aprueba conocimiento, revisa propuestas y decide qué nivel de automatización usar. En producción, la pregunta de descuento necesita la política vigente con credencial y la de duración tiene un nuevo borrador de una hora.
- **Contadora.** El lector de comprobantes ayuda a comparar lo recibido con el pedido. La confirmación requiere el proceso autorizado de revisión del ingreso. Un mensaje del cliente o una lectura correcta de la imagen por sí solos no acreditan el movimiento.
- **Desarrollo.** Modifica las habilidades en el repositorio, asigna nueva versión cuando cambien sus decisiones, mantiene regresiones y entrega el cambio en una rama. El dueño autoriza la publicación. La versión de una habilidad se despliega con el código.

## Dónde está construido

| Componente | Archivo del repositorio |
| --- | --- |
| Prioridad entre automatizaciones | `server/app/dispatch.mjs` |
| Preparación y aplicación de decisiones, revisión de preguntas y aprobación de conocimiento | `server/replies.mjs` |
| Registro de habilidades y duración por clase | `server/lib/reply-skills.mjs` |
| Reglas de descuento | `server/lib/discount-policy.mjs` |
| Memoria y selección de conocimiento | `server/memory.mjs` y `server/retrieval.mjs` |
| Proveedor de IA y filtros de texto, confianza, citas y enlaces | `server/ai-provider.mjs` |
| Herramientas MCP y permisos | `server/mcp.mjs` |
| Historial persistente de decisiones | `reply_log.skill_decision`, migración `reply-skills/0001-decision` |
| Banco de evaluación y clientes simulados | `server/evaluation.mjs`, `server/simulator-personas.mjs` y `server/modules/jornada/` |

**Siguiente habilidad propuesta.** Para «ya pagué, ¿me mandas el enlace?», consultar pedido, evidencia conciliada, matrícula y edición. Probar monto parcial, duplicado, dos pedidos del mismo importe, persona distinta y reenvío de acceso. El responsable de contabilidad debe definir la fuente de conciliación antes de permitir una confirmación automática.

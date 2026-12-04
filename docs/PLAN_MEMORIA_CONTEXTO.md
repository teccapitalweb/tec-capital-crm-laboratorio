# Plan: memoria y contexto de la IA

## Contexto de respuesta · revisión local del 3 de diciembre de 2026

La respuesta consulta hasta 60 mensajes anteriores del mismo chat, ciclo y edición. Excluye eventos del sistema, la ráfaga que forma la pregunta actual y mensajes posteriores. Al cambiar de curso se omite el historial anterior en esa respuesta. La tarifa pendiente conserva sus propias reglas. La ficha comercial sigue siendo de la marca y distingue otros intereses del curso elegido.

`server/lib/reply-context.mjs` conserva hasta cuatro mensajes recientes de 360 caracteres y rescata hasta dos fragmentos anteriores del alumno de 220 caracteres por coincidencia de tema o sinónimos. Filtra repeticiones y cortesías. El historial se depura de correos, teléfonos y enlaces. Es contexto para interpretar la duda. Las afirmaciones requieren fuentes aprobadas y los datos comerciales siguen saliendo del catálogo. Si la pregunta actual ya aporta fuentes, tiene prioridad frente a temas anteriores. Se consolidan duplicados exactos del conocimiento aprobado conservando variantes y separando cursos, temas y condiciones.

El borrador automático ya no genera otro resumen con IA antes de contestar. Los resúmenes del equipo siguen disponibles y conservan su flujo propio. Un dato antiguo fuera de la ventana, sin coincidencia temática ni registro estructurado, puede requerir aclaración. La conversación original permanece en el CRM.

En tres solicitudes sintéticas de 3, 8 y 22 mensajes capturadas con un servidor local, la longitud conjunta de sistema y mensajes serializados pasó de 2069, 2183 y 2192 caracteres a 1286, 1564 y 1575. Se mantuvieron las mismas fuentes. La referencia anterior se midió sin resumen adicional. Estas cifras no miden tokens facturados ni calidad de redacción del proveedor real.

## Correcciones de perfil y seguimiento de tarifas · 2 dic 2026

Rama local `feat/memoria-descuentos-venta`. El motor lee las declaraciones de perfil en orden. «Ya no soy estudiante» retira ese perfil y «soy técnica» lo actualiza. Una pregunta condicional como «¿y si soy estudiante?» deja el perfil anterior. El alcance sigue siendo la conversación de la marca.

Una consulta comercial sobre estudiantes o exalumnos busca la política aprobada del curso y después la general de la marca. El seguimiento «¿y para estudiantes?» se interpreta como tarifa cuando el turno inmediatamente anterior fue la respuesta automática de precio del mismo curso. Las condiciones se citan como conocimiento. La ausencia de política, las respuestas aprobadas que difieren al mismo nivel y las respuestas con importes detectados pasan al equipo. Las becas conservan su propia búsqueda de conocimiento. El modelo de lenguaje y el esquema SQLite siguen siendo los existentes.

En la base de pruebas, comprobar una pregunta de precio general, un seguimiento corto, una corrección de perfil, dos políticas en conflicto, una edición cerrada y un pago pendiente. El diagnóstico MCP de la política se describe en [PLAN_MCP_CLAUDE.md](PLAN_MCP_CLAUDE.md).

Estado: **implementado en la rama `feat/memoria-contexto`** (6 nov 2026), **sin esquema nuevo y sin cambio de versión**. Sin publicar.

## La idea en una frase

La IA no recuerda nada entre llamadas. Lo que «sabe» lo arma el CRM en cada respuesta. Este bloque mejora **qué se le entrega** (conocimiento relevante y memoria del cliente) y **qué aprende el equipo** (preguntas sin respuesta), sin tocar quién decide: precios, pagos, descuentos y reembolsos siguen siendo de reglas y personas.

## Qué se hizo

### 1. Selección inteligente del conocimiento (`server/retrieval.mjs`)
Antes se mandaba **todo** el conocimiento aprobado en cada llamada: barato con 6 entradas, caro y confuso con 300 por marca. Ahora se ordena por relevancia y sólo se entregan las mejores:

- **BM25** (puntuación estándar de búsqueda) con peso triple a la pregunta y sus variantes y doble al tema; raíces simples para plurales y conjugaciones.
- **Familias de sinónimos del negocio de cursos** (certificado ~ constancia ~ diploma ~ papel que acredite; grabación ~ no puedo conectarme ~ faltar; pago ~ transferencia ~ factura; requisitos ~ computadora ~ celular…). Mejoran lo que las palabras exactas no alcanzan.
- **Contexto reciente:** los últimos dos mensajes del cliente ayudan a entender «¿y cuánto dura?».
- **Tema detectado:** si el motor de reglas ya identificó el tema, esa entrada entra siempre.
- **Presupuesto:** `AI_KB_TOP_K` entradas (6 por omisión, 1–20) y un máximo de caracteres. Un conocimiento chico (≤ K) se manda completo.
- **Si nada se parece** a la pregunta, **no se llama a la IA** (se ahorra la llamada y no se invita a inventar).
- Sin servicios externos ni costo; determinista, así que se puede explicar y probar por qué salió cada entrada. Cada respuesta con IA deja «Contexto: N de M entradas» en su «por qué respondió».

### 2. Memoria del cliente (`server/memory.mjs`)
Ficha **derivada de las tablas verdaderas** (no hay una segunda copia que se desactualice): desde cuándo tiene contacto con la marca, cuántas conversaciones y por qué canales, por qué otros cursos ha preguntado y en qué etapa, si ya está inscrito y si tiene un pedido pendiente. Se entrega a la IA para personalizar y no repetirse.

- **Sólo de la marca de la conversación.** Nada de otras marcas aunque la persona exista en varias.
- **Sin teléfono, correo, importes, notas internas, motivos de pérdida ni etiquetas del equipo** (texto libre que no debe orientar una respuesta).
- **Los datos de origen no confiable se limpian:** el nombre lo escribe el cliente, así que sólo se usa si es una palabra corta de letras (si no, se descarta); el texto de catálogo se limpia. Y la memoria viaja a la IA como un **bloque de datos delimitado** (`<datos_cliente>`) dentro del mensaje, con la instrucción de tratarlo como información y nunca como órdenes; no va dentro del prompt del sistema.
- Corta (máx. ~700 caracteres). Va marcada como contexto, nunca como fuente de precios, fechas ni promesas. Lo que se le entregó queda visible en el «por qué respondió».
- Un pedido pendiente se le indica a la IA como «lo ve una persona»: no confirma ni cambia nada.
- **Desde el 21 nov 2026, lo que dijo de sí en esta conversación** ([PLAN_RESPUESTAS_DE_VENTA.md](PLAN_RESPUESTAS_DE_VENTA.md), «Memoria de la conversación»): su perfil, de una lista fija («dijo que es estudiante»), y los cursos de la marca con los que coincide lo que contó («lo que ha contado apunta también a: Bovinos de leche»), con la misma lectura del catálogo que usa el motor para recomendar. Su texto libre sigue sin viajar. El motor de reglas usa la misma memoria para recomendar sin volver a preguntar.

### 3. Preguntas que no supimos responder (Catálogo → Conocimiento)
Las preguntas de los últimos 30 días que el motor no pudo contestar con conocimiento aprobado, **agrupadas por parecido** («¿dan beca?», «hay becas…», «tienen beca…» cuentan como una) y ordenadas por cuántas veces se repiten, con el botón **Crear respuesta**, que abre el editor con la pregunta ya escrita (entra como borrador; administración aprueba). `GET /api/replies/gaps` (alcance por marca; clientes 403). Es el ciclo de aprendizaje: lo que más se pregunta y falta, se cubre primero. **Desde el 22 nov 2026** el conector de Claude las lee con `preguntas_sin_respuesta` (misma agrupación, ejemplos sin datos personales, y señala las que ya tienen una entrada parecida) para la revisión semanal que deja borradores ([PLAN_MCP_CLAUDE.md](PLAN_MCP_CLAUDE.md), «Aprendizaje semanal»).

## Evidencia

- 172 pruebas. La de selección usa un conocimiento de 30 entradas (10 del negocio y 20 de relleno): cinco paráfrasis que no comparten palabras con la pregunta guardada traen la entrada correcta primero; la memoria se prueba con una persona en dos marcas (no se filtra nada de la otra, sin teléfono ni correo); los huecos agrupan cuatro formas de preguntar lo mismo y no se ven desde otra marca.
- **Con la API real y 33 entradas aprobadas:** 4 llamadas con **884 tokens de entrada en promedio** (con 6 entradas, antes, eran ~1,300). Respuestas correctas: constancia → certificado; «un día no puedo conectarme» → grabación; «quién da las clases» → docentes sin inventar perfiles.

## Límites y lo que sigue

- Los sinónimos son una lista a mano para el negocio de cursos; si una consultora usa jerga distinta, se agregan variantes en el conocimiento. Búsqueda semántica con embeddings queda para cuando el conocimiento pase de cientos de entradas por marca.
- Para ampliar la ventana de 60 mensajes, medir primero qué dudas siguen perdiendo contexto y cuánto aporta recuperar texto anterior.
- La memoria no incluye notas ni etiquetas a propósito. Memoria a largo plazo con permiso explícito del cliente (preferencias, objeciones recurrentes) y una ficha única entre canales requieren decisiones de privacidad.
- Sin llamadas de voz todavía.

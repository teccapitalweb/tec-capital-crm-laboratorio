# Conversaciones de las consultoras: auditoría y correcciones

Estado: preparación local, 3 de diciembre de 2026. No publicado. Los 60 borradores de producción siguen sin activar; esta corrección requiere autorización de publicación.

## Qué se probó

Los 60 paquetes importados, cinco recorridos por cada una de las doce consultoras, se ejecutaron contra el simulador HTTP real del CRM en una base SQLite temporal. Las pruebas usan cursos y ediciones ficticios identificados como prueba; no representan la oferta comercial de esas marcas. No utilizan conversaciones ni datos personales reales. IA externa y conectores deshabilitados.

24 escenarios por consultora, 288 en total: cinco recorridos sin catálogo; selección y precio; curso con una letra faltante; descuento sujeto a confirmación; comprobante y comprobante repetido; los tres tipos de acceso; enlace ambiguo; dos opciones a la vez; opción negada; grabación mal escrita; cambio explícito; cambio ambiguo con aclaración; cambio desde un menú seguido de precio; pregunta repetida; ID de curso ajeno; solicitud de otra marca; edición no disponible.

Se comparan las respuestas, el curso final, el punto de espera y el motivo de término. Las doce marcas tienen deliberadamente cursos con los mismos títulos y temarios distintos: se comprueba que no aparezca el contenido marcado de otra marca y que no aumenten mensajes, pedidos, inscripciones, entregas de accesos, sesiones o versiones publicadas de recorridos ni números de WhatsApp. El simulador termina al pasar a una persona: los mensajes posteriores quedan explícitamente sin usar. Esto no prueba el trabajo posterior del asesor/contadora ni la redacción de un proveedor de IA.

## Fallos reproducidos y arreglo

- El simulador consultaba `edition-<curso>` incluso al elegir un curso cuya edición publicada tenía otro identificador. Ahora toma la edición disponible de la misma marca y curso, también al cambiar de curso y al consultar el asistente. El título del curso se conserva como respaldo cuando no hay ficha disponible.
- En un menú, «mejor Dermatología» podía dejar el curso previo. Los menús configurados para aclarar ahora reconocen cambios explícitos y usan la misma validación de cambio de curso del motor real; un pedido que impide cambiar se pasa al asesor, sin saltarse el bloqueo.
- Los nombres con una letra omitida y expresiones como «la grbacion porfa» no se reconocían. Se admite una edición de distancia en palabras largas y distintivas, sólo entre opciones/cursos ya ofrecidos por esa marca. Las coincidencias múltiples y negaciones no eligen automáticamente.
- «No me llegó el enlace» podía desviarse al asistente y terminar tras repetirse. Los borradores de orientación y accesos repreguntan y, tras dos respuestas no resueltas, pasan al asesor por una salida explícita. No afirman que el pago esté confirmado ni entregan accesos.

Se prepararon correcciones de grafo para **24 borradores**, dos por consultora; los otros 36 se conservan. Orientación también conecta explícitamente la salida de temario no disponible con el asesor. No se cambian inicios manuales, estados, canales, números, precios o políticas.

## MCP

Tres herramientas bajo el permiso administrativo existente `consultora_drafts`:

- `ver_consultora_borradores`: lectura de los borradores importados y cursos activos de la consultora admitida.
- `probar_consultora_recorrido`: simulador de varios mensajes, sin IA externa y sin efectos comerciales. Comprueba la marca del curso y del recorrido antes de ejecutar.
- `corregir_consultora_borrador`: sólo el grafo seguro, con revisión vigente, sin versión publicada. Reintentar el mismo grafo es idempotente. No cambia configuración ni permite cobros, webhooks, referencias externas o activaciones.

Las tres exigen permisos actuales de administración de empresa. GlobalVet queda excluida incluso si se renombra. Las herramientas habituales conservan su alcance de una sola marca. Las correcciones se registran en auditoría.

## Evidencia y límites

Primera batería: 84 fallos en 252 escenarios, con siete casos repetidos por las doce consultoras. Tras corregir y ampliar las pruebas: 288/288. Artefactos fuera del repositorio público: `outputs/consultoras-auditoria/antes.json`, `despues.json`, logs y `outputs/consultoras-corregidas/` en el espacio de trabajo de Codex.

Validación final local: 894/894 pruebas del proyecto; `npm run check` correcto, con las 48 advertencias de lint preexistentes y cero errores. Las regresiones nuevas incluyen alcance del MCP por marca, permiso revocado, protección de GlobalVet, bloqueo de recorridos activos, revisión concurrente, reintento idempotente, pasos de cobro rechazados y bloqueo de cambio de curso por pedido vigente.

Producción se consultó sin cambios: los doce paquetes originales se reutilizan y los 60 borradores siguen sin publicar. El estado de WhatsApp muestra el 4444 en GlobalVet. Las diez consultoras recién creadas no recibieron catálogo ni políticas aprobadas: pasar al asesor por falta de información es un resultado esperado, no una venta autónoma ya disponible.

Antes de publicar: suite completa y `npm run check`; después de autorización, desplegar, leer revisiones actuales, rechazar cualquier edición concurrente, corregir sólo los 24 grafos preparados y volver a simular. Verificar los 60 estados draft, cero versiones publicadas y configuración de GlobalVet/4444 sin cambios.

# Carruseles de cursos en borrador

El equipo puede guardar tarjetas de cursos dentro del CRM, en WhatsApp → Carruseles, y probar cómo cambia el contexto del alumno al seleccionarlas. Esta entrega no permite enviarlas a Meta ni a WhatsApp: no hay rutas de envío, activación o publicación del carrusel.

## Datos y permisos

Migración aditiva `carousels/0001-drafts`: tabla `course_carousels`, separada de las plantillas estándar. Conserva marca, título, mensaje, tarjetas con curso y edición, autor, revisión y referencia idempotente. El único estado admitido por la base es `draft`. No altera números, automatizaciones, catálogo, pedidos ni datos de alumnos.

`server/modules/carousels/` expone lista, opciones, lectura, creación, edición y simulación bajo `/api/carousels`. Exige sesión, acceso a la marca y `templates.manage`. Cada curso y edición se valida contra esa marca; no se repiten cursos en un mismo carrusel. Los precios se consultan del catálogo al leer, nunca se copian como una tarifa acordada. Una edición archivada, empezada o sin cupo no se puede seleccionar en la prueba.

La pantalla vive en `public/screens/carruseles/`. El equipo puede crear o editar un borrador, ver sus tarjetas y simular mensajes previos y clics. La vista previa representa las tarjetas; no pretende reproducir la apariencia exacta de WhatsApp. Guardar no crea una plantilla estándar disfrazada de carrusel.

### Imágenes existentes de Catálogo

Cada tarjeta consulta los flyers aprobados o en borrador de su misma marca, curso y edición, para canal `all` o `whatsapp`. Sólo admite JPEG, PNG y WebP de la biblioteca de esa marca; excluye los artes de demostración incluidos con el sistema. Reutiliza `flyerId`, `fileId` y la ruta autenticada `/api/library/files/:id`: no sube, copia ni crea archivos o registros de Catálogo. La relación se resuelve al leer el borrador, por lo que también funciona en carruseles guardados antes de esta mejora sin migrarlos ni duplicarlos.

Se prefiere el borrador pendiente de revisión, seguido del flyer aprobado vigente; dentro del mismo estado, el más reciente (desempate por id). Si sólo existe uno desactualizado, se muestra exclusivamente como referencia con el motivo que devuelve `catalogue.flyerState`. No busca imágenes de otras ediciones, ni reutiliza imágenes archivadas. Los flyers en borrador aparecen como «Sólo referencia · Borrador», sin aprobarlos ni habilitar su envío. Cambiar el estado en Catálogo se refleja al volver a abrir el carrusel. La revisión de Catálogo valida asociaciones y versiones, no lee el texto impreso: la pantalla pide revisar fecha y precio antes de usar la imagen. La plantilla y la aprobación de Meta continúan pendientes, y `cannotSend` sigue siendo verdadero.

Las imágenes se muestran completas, sin recortar el texto. El enlace abre el archivo existente y, si éste no carga, se conserva el título del curso y aparece un aviso. El catálogo, los números y los mensajes históricos no se modifican.

MCP, con `config_drafts`: `listar_carruseles`, `guardar_carrusel_borrador` y `probar_carrusel`. Utilizan exclusivamente rutas permitidas y la marca de la conexión. No admiten un estado activo, otra marca ni acciones de envío. Al editar se exige la revisión; repetir el mismo contenido devuelve el mismo registro y revisión.

## Contexto al seleccionar

La prueba recibe hasta diez turnos. Un turno puede ser un mensaje de alumno/asesor o `{cardIndex: 1}` (índice desde cero). El servidor resuelve el curso y la edición de la tarjeta guardada. Se comprueba su disponibilidad antes de pasar la selección al motor. La simulación comparte `replies.testThread` y el motor de respuestas real, con una transacción siempre revertida; no llama a la IA, al conector ni al creador de pedidos.

Al cambiar de curso se conserva la solicitud de descuento del historial y se invalida el importe confirmado del curso anterior. La nueva tarifa requiere confirmación del asesor. Repetir la misma tarjeta conserva el contexto sin repetir la acción. Una selección ambigua o cuya edición ya no corresponde falla de forma explícita. El simulador también reconoce una cotización válida introducida por el asesor antes de la derivación automática.

## Verificación

Corrección de vista previa de flyers pendientes (3 de diciembre de 2026): `npm run check` sin errores, `npm test` 895/895, pruebas de Catálogo y carruseles 17/17 y Playwright de carruseles 3/3 (preparación, escritorio y móvil). Verifica prioridad del borrador, aislamiento por marca y edición, ausencia de escrituras al consultar y envíos deshabilitados.

Validación local del 3 de diciembre de 2026: `npm run check` correcto (48 avisos previos, sin errores), `npm test` 895/895 y `npm run test:ui` 123/123. Esquema esperado: `41+48.f9019e90`. El dueño autorizó publicar y cargar las tarjetas de GlobalVet en borrador; verificar el despliegue y las simulaciones en producción antes de dar la entrega por terminada.

- `test/carousels.test.mjs`: creación y edición persistentes, reintentos, revisión antigua, curso ajeno, duplicados, selección repetida, descuento pendiente, tarifa antigua invalidada, cupón incorrecto/no aplicado, un único enlace simulado con cupón correcto, curso archivado y edición empezada. Compara antes y después mensajes, conversaciones, pedidos, números y otras tablas comerciales.
- `test/ui/carruseles.spec.mjs`: crear desde el CRM, seleccionar Dermatología tras pedir descuento, repetir selección, accesibilidad y distribución en computadora y celular. Proveedores vacíos durante las pruebas.
- `test/mcp-conocimiento.test.mjs`: regresión del simulador compartido y de los acuerdos de precio existentes.

## Alcance pendiente

No se ha implementado en esta entrega el envío de carruseles, la aprobación por Meta ni el procesamiento de un clic recibido desde WhatsApp real. Esa activación requiere imágenes, validación del contrato vigente del proveedor y pruebas del adaptador antes de habilitarla. El 4444 sigue reservado para GlobalVet; este módulo no modifica su configuración.

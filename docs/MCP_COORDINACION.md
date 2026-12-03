# Coordinación y conciliación por MCP

Esta ampliación está preparada en local sobre la entrega de agenda. Mantiene 97 herramientas. El inventario de gestión pasa a 32 consultas y 38 operaciones. La conexión determina la marca. El servidor comprueba permisos y revisiones al aplicar cada cambio.

## Consultas

| Entidad de `consultar_gestion_crm` | Entrada | Resultado |
| --- | --- | --- |
| `sesiones` | `edicionId` opcional | Sesiones con fecha, estado y revisión, sin enlaces de clase |
| `asistencias` | `edicionId` opcional | Marcas existentes y notas. Una marca ausente en la lista significa que falta registro |
| `revisar_certificado` | `registroId` de inscripción | Nombre previsto, solicitud, asistencia, mínimo y motivo de inelegibilidad según el motor de certificados |
| `certificados_edicion` | `edicionId` | Revisión paginada de todas las inscripciones. La elegibilidad es individual y puede variar si cambia el saldo de créditos |
| `conciliar_pedido` | `registroId` de pedido | Compara pedido, venta, devoluciones e inscripción. Separa movimientos de otra moneda y advierte de diferencias |
| `conciliacion_edicion` | `edicionId` | Misma revisión por pedido, paginada. Los importes están en centavos. No comprueba depósitos ni modifica saldos |
| `permisos_equipo` | `registroId` de integrante | Consulta los permisos que reconoce el motor de roles en esa marca. No modifica accesos |
| `diagnostico_macro` | `registroId` de macro y opcionalmente `conversacionId` | Distingue plantilla ausente en la marca, archivada, en borrador, aprobada o macro sin plantilla. Compara curso, edición y canal. Ofrece hasta diez candidatas aprobadas sin sustituir nada |

En consultas por edición, continuar con `despuesDe` mientras haya `siguiente`. El filtro de edición también está disponible en `inscripciones`. Para una macro, revisar primero las diferencias, luego usar `simular_macro` para comprobar la oferta y el chat. Las candidatas deben revisarse por contenido.

## Cambios con vista previa

1. Consultar `capacidades_crm` para ver permisos y esquema. La autorización académica de lectura es explícita porque incluye nombres y notas. Se combina con `crm_manage`, `contacts`, `orders` y `editions`. Aplicar cambios académicos requiere además `academic_write`. La conciliación requiere `crm_manage`, `orders` y `finance_read`.
2. Preparar `registrar_asistencia` con `sessionId` y hasta cien entradas en `marks`. Cada entrada tiene `enrollmentId`, `status` y una nota opcional `note`. Los estados son `present`, `late`, `absent` y `excused`. Omitir la nota conserva la anterior. Sólo se admiten sesiones realizadas e inscripciones vigentes de esa edición. Al ejecutar se registra el evento normal de asistencia del CRM, que puede llegar a integraciones ya configuradas. El cambio puede afectar a la elegibilidad.
3. Para corregir un nombre, preparar `confirmar_nombre_certificado` con `enrollmentId` y `name`. La vista previa muestra el nombre anterior, el solicitado y el propuesto. Se bloquean cambios si ya hay certificado emitido.
4. Revisar la vista previa con la persona. Sólo tras su confirmación aplicar con la misma huella y referencia de operación. Si cambian los datos, preparar otra vista. Ninguna de estas operaciones emite certificados, solicita cobros ni envía WhatsApp.

## Límites

Las solicitudes de aliados pertenecen a toda la empresa y carecen de marca. Quedan fuera de una autorización por consultora. También quedan pendientes la edición de roles, las liquidaciones, la emisión o revocación de certificados y los envíos. El diagnóstico de macros no modifica la plantilla ni activa la macro.

## Validación local

Pasaron 900 pruebas del servidor. Las comprobaciones de sintaxis, codificación, formato y lint finalizaron sin errores, con las 48 advertencias anteriores. Las pruebas verifican aislamiento, permisos, correcciones obsoletas, solicitudes repetidas, diferencias de moneda y cambios de elegibilidad. Comparan certificados, créditos, mensajes, pedidos, números y movimientos antes y después de las operaciones con datos sintéticos.

Las 13 pruebas de vistas pasaron en Chrome. La prueba de Catálogo ahora espera a que el CRM monte el espacio del usuario antes de navegar. Se repitió cuatro veces en escritorio y cuatro en celular, todas satisfactorias.

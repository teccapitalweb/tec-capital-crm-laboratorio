# Gestión del CRM por MCP — 3 de diciembre de 2026

## Agenda, macros y horarios · ampliación local pendiente de publicación

El conector conserva 97 herramientas. Dentro de ellas, la gestión pasa de 29 a 36 operaciones y de 8 a 24 consultas. `capacidades_crm` devuelve los permisos de cada consulta y distingue la posibilidad de preparar una operación de la de aplicarla. El servidor vuelve a comprobar la cuenta administradora, la marca y los registros al atender la solicitud.

| Petición | Cómo resolverla por MCP | Efecto |
| --- | --- | --- |
| Busca media hora esta semana | Consultar `disponibilidad` con `desde`, `hasta` en milisegundos Unix y `duracionMin` | Hasta 25 opciones del administrador en intervalos de 15 minutos. Comprueba la duración completa, zona, festivos y empalmes personales, sin revelar otras agendas ni reservar. Máximo siete días por búsqueda. |
| Revisa o mueve una cita | Consultar `agenda` por intervalo o conversación. Preparar `crear_cita`, `editar_cita` o `cerrar_cita` | Al confirmar, guarda la cita o su estado. Puede haber avisos internos. La vista previa indica si cabe en horario. Bloquea empalmes nuevos y cambios con recordatorios pendientes. |
| Prepara una respuesta con seguimiento | `crear_macro` o `editar_macro`, con título y acciones completas. Consultar `macros` e `historial_macro` | Guarda apagada y conserva las versiones. Sólo edita macros apagadas. Para recuperar una versión se pueden reutilizar su título y acciones con la revisión actual. |
| Enséñame cómo se vería | Consultar `simular_macro` con `registroId` de macro y `conversacionId` | Muestra el texto de la plantilla aprobada para ese curso y canal, la asignación prevista y las acciones. No escribe en el chat, crea tareas ni entrega una autorización de ejecución. |
| ¿Abrimos el lunes festivo? | Consultar `horarios` con `en`. Preparar `actualizar_horario` con la revisión, los cambios y `probarEn` | Compara calendario actual y propuesto. Si se envían semana o festivos, cada lista sustituye a la anterior. Omitir una lista la conserva. Ejecutar modifica el horario vigente y mantiene reparto y objetivos. |
| Revisa la pauta | Consultar `pauta` y `decisiones_pauta`. Preparar `registrar_pauta` por edición y día | Guarda el acumulado de centavos y mensajes del día al confirmar. No contrata publicidad ni cambia campañas externas. |

También hay consulta por marca de equipo, inscripciones, estado de comprobantes, certificados, mensajes programados, solicitudes de canal, movimientos y comisiones. Las consultas omiten archivos de comprobantes, códigos de verificación, texto de envíos programados y credenciales.

### Permisos y prueba después del despliegue

- Agenda requiere `crm_manage`, `contacts` y `conversations`. Macros y horarios usan `crm_manage` y `config_drafts`. La simulación también necesita `contacts`, `conversations` y `editions`.
- Los dos permisos nuevos son opcionales y explícitos. `operations_write` permite aplicar el calendario o registrar pauta con los permisos base correspondientes. `finance_read` permite consultar comisiones y, junto con `orders`, movimientos. Ninguno permite liquidar ni cobrar.
- Para comprobar el despliegue sin cambios, leer `capacidades_crm`, `horarios`, `disponibilidad`, `agenda` y `macros`. Comprobar los permisos antes de consultar datos. Mantener las pruebas de escritura en la base temporal. Conservar el 4444 sólo para GlobalVet.
- Pendientes de cobertura completa quedan recordatorios y envíos, gestión de aliados de toda la empresa, altas y permisos del equipo, intervención en canales externos, emisión de certificados, conciliación y liquidaciones. Las funciones de consulta no conceden estas acciones.

## Entrega anterior publicada en 632d480

La revisión comparó las 90 herramientas anteriores de `server/mcp.mjs` con los servicios de CRM, catálogo, contactos, operación y los módulos de `server/modules`. Esta entrega añade siete herramientas: 97 en total. El registro cerrado de gestión permite 29 operaciones y la ejecución confirmada reutiliza las 12 acciones del módulo de propuestas. No equivale a exponer todas las rutas HTTP del CRM.

## Cobertura revisada

| Área del CRM | Antes | Con esta entrega |
| --- | --- | --- |
| Catálogo: cursos, aperturas, fechas, precio, cupo, sesiones | Consulta y edición con revisión; alta en borrador | Conservado; alta definitiva y publicación mediante propuesta confirmada |
| Flyers y carruseles | Listar, reemplazar archivo sin duplicar, guardar/probar borradores | Conservado; aprobar imagen mediante propuesta confirmada |
| Conocimiento, habilidades, evaluación y descuentos | Consultar, proponer, moderar y simular conversaciones | Conservado; no cambia el motor ni activa respuestas |
| Consultoras | Importar, revisar y corregir borradores sin duplicación | Conservado; el permiso administrativo de importación no autoriza gestionar otras marcas |
| Contactos | Buscar y leer | Alta/actualización por teléfono, edición con versión, atributos, etiquetas y consentimiento con origen |
| Listas y segmentos | Consultar, crear segmento y contar | Crear lista, editar nombre/descripción, añadir/quitar miembros, archivar y restaurar |
| Campos personalizados | Se podían usar, no administrar | Crear, editar, archivar y restaurar; conserva valores e historial |
| Conversaciones | Leer mensajes | Tomar, devolver a cola, cambiar prioridad y guardar nota interna |
| Ventas y seguimiento | Totales y pedidos de lectura | Crear/editar oportunidades, crear/completar/cancelar tareas; no crea pedidos ni confirma pagos |
| Recorridos | Borrador, validación y simulación | Pausa/archivo por gestión; publicar/activar por propuesta confirmada |
| Secuencias | Borrador y resultados | Apagar/archivar por gestión; encender por propuesta confirmada |
| Reglas | Borrador y prueba | Pausar/archivar por gestión; activar por propuesta confirmada |
| Accesos a clases | Preparar apagados | Encender sólo mediante propuesta confirmada |
| Promociones y textos | Preparar borradores | Activar promoción/publicar texto mediante propuesta confirmada |
| Plantillas Meta y difusiones | Preparar, validar y estimar | Conservado; esta entrega no añade envío, programación ni aprobación externa de Meta |
| Reportes, atención, ventas y salud WhatsApp | Nueve herramientas de cifras | Conservado; lectura con sus límites de privacidad |
| Agenda con recordatorios, pauta, aliados, macros y horarios operativos | No hay cobertura MCP completa | Pendiente: no se anuncia como implementado por esta ampliación |
| Pagos reales, devoluciones, comprobantes y conciliación | Pedidos de lectura y simulaciones | Las escrituras financieras siguen fuera de esta ampliación |
| Equipo, roles, credenciales, proveedores y teléfonos | Administración por pantalla | Se conserva el control existente; no se añade una ruta genérica para saltarse sus permisos |

## Herramientas nuevas

- `capacidades_crm`: devuelve el inventario real, el permiso disponible por herramienta y el esquema exacto de las 29 operaciones. Consultable con una conexión existente; no concede permisos.
- `consultar_gestion_crm`: ocho tipos de registros de la marca, con ids/revisiones y paginación. Datos personales requieren también `contacts`; chats, `conversations`.
- `preparar_operacion_crm`: valida esquema, permisos y marca y persiste una vista previa por 15 minutos. No aplica el cambio.
- `ejecutar_operacion_crm`: aplica la vista previa autorizada, con su id y huella. Comprueba de nuevo permisos, registros y versión.
- `ver_operacion_crm`: recupera el estado y resultado de una operación de la misma conexión sin repetirla.
- `revisar_propuesta`: muestra efecto, contenido, imagen, problemas y avisos actuales de una propuesta propia.
- `ejecutar_propuesta`: ejecuta esa propuesta sólo con `crm_publish`, los permisos anteriores de la entidad y la huella confirmada. Repetir una ejecución exitosa devuelve su resultado.

## Permisos y alcance

`crm_manage` habilita la gestión administrativa descrita; `contacts_write` y `contacts` son adicionales para las operaciones de escritura de contactos. `consent_write` se exige para registrar consentimiento; nunca permite levantar una baja existente. Las rutas y servicios originales vuelven a comprobar las facultades del administrador.

`crm_publish` es independiente. No se agrega a conexiones existentes: quien administra debe autorizarlo en OAuth. Tener el permiso no significa que la persona haya autorizado una activación concreta. Una solicitud de «todo en borrador» nunca se convierte en publicación.

La marca procede de la conexión. Los ids relacionados (incluidos miembros de listas, contacto, curso, apertura y responsable) se comprueban antes de ejecutar. Una cuenta administradora de toda la empresa no permite que una conexión de GlobalVet opere sobre OdonTeck. El permiso `consultora_drafts` conserva exclusivamente su excepción documentada de importación.

## Ejecución y recuperación

`mcp_commands` guarda solicitud, actor, marca, origen, referencia, huella, vencimiento y resultado. Una referencia repetida con datos distintos se rechaza. Una operación exitosa no se vuelve a aplicar. El paso a `executing` es atómico; dos llamadas simultáneas no ejecutan dos escrituras.

El contacto reutiliza la misma tubería de importación/validación de la API. La escritura y su resultado se confirman en una transacción. Los comandos que pasan por rutas asíncronas no mantienen transacciones abiertas: si el proceso cae después de una escritura y antes del resultado, quedan `executing` o `uncertain`. Se revisa el registro antes de crear otra operación; no se promete ejecución exactamente una vez ante ese corte.

Las publicaciones reutilizan validación, revisiones, avisos y auditoría de `mcp-proposals`. Las rutas HTTP con cookie siguen rechazando conectores; la ejecución MCP tiene una entrada separada con permiso explícito y origen propio. No hay proxy de URLs, SQL arbitrario ni acciones aportadas por el cliente.

## Verificación

Publicado en producción el 3 de diciembre de 2026 en el commit 632d480. La conexión OAuth anterior al despliegue no incluía `crm_manage`, `crm_publish`, `contacts_write` ni `consent_write`; la persona debe elegir los permisos nuevos una vez después del despliegue.

Resultado local: 898/898 pruebas de la suite general, 12/12 pruebas dirigidas del conector tras ajustar su resumen de permisos, y comprobaciones de sintaxis, codificación, lint y formato satisfactorias (48 advertencias preexistentes de lint, cero errores).

`test/mcp-management.test.mjs` recorre contactos, campos, listas, tareas, toma y devolución de chats, prioridad, notas internas, reglas, secuencias y recorridos con un servidor y base temporales. Comprueba OAuth, referencias repetidas, concurrencia, vencimiento, marca ajena, permiso antiguo, revisión obsoleta y cambios en chats de la misma oportunidad y publicación confirmada con reintento. Los registros de mensajes, pedidos y números se comparan antes/después.

La prueba de producción de esta entrega sólo debe consultar salud, inventario, permisos, flyers, carrusel y número de pruebas. Los casos de mutación se ejecutan en bases locales desechables. No activar borradores, enviar WhatsApp ni generar cobros para demostrar la ampliación. El número terminado en 4444 conserva su asignación exclusiva a GlobalVet.

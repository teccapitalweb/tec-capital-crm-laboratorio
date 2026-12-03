# Importación administrativa de consultoras en borrador

La conexión habitual sigue limitada a una marca. El permiso nuevo `consultora_drafts` es una excepción administrativa explícita para preparar las doce consultoras del lote CONTEXTO; no se concede a conexiones existentes ni al renovar OAuth. Exige que el creador siga siendo administrador activo y conserve `automation.manage` y `developer.keys.manage` en ámbito empresa.

Herramientas: `previsualizar_consultora` y `importar_consultora_borradores`. Entrada: `marca`, hasta cinco `recorridos` con `nombre`, `descripcion`, `clientRef` estable y `grafo`. La importación requiere la `huella` de la vista previa confirmada.

- GlobalVet queda excluida. No existe campo de número, configuración de Meta, publicación o activación.
- Alias reconocidos: Dermalisee/Dermalysse, Fisiotec/Fisioteck, IDCADEM/ICADEM, Zooorigen/Zoorigen y Odontec/OdonTeck. Dos marcas equivalentes producen conflicto, nunca una selección arbitraria.
- Crear una marca sólo añade su registro, automatización apagada y asistente apagado. No se generan respuestas demo aprobadas ni se asignan canales o números.
- Las marcas existentes conservan su configuración. Sólo se añaden recorridos borrador con inicio manual y sin versión publicada.
- `clientRef` se consulta dentro de la marca. Un reintento idéntico reutiliza; un nombre ocupado, contenido diferente, recorrido publicado/activo o revisión de vista previa distinta exige revisión y no sobrescribe.
- Cada marca y sus cinco recorridos se guardan en una transacción. Una validación fallida no deja alta parcial. La auditoría registra quién creó la marca y cada borrador.
- El importador deliberadamente admite un subconjunto de nodos sin referencias externas; excluye inscripción/cobro, secuencias, webhooks y plantillas de envío. No reemplaza el editor general.

## Publicación y carga

1. Obtener «Sí, publicar» para esta ampliación, después de revisar las pruebas.
2. Publicar sólo los archivos de esta ampliación, preservando cambios pendientes ajenos.
3. Autorizar explícitamente el nuevo permiso administrativo en una conexión de administración. No ampliar silenciosamente la conexión actual.
4. Ejecutar cada vista previa, comprobar las acciones y confirmar el contenido antes de importar. Repetir después para verificar reutilización y consultar los registros en el CRM.
5. Verificar 60 recorridos nuevos o reutilizados en estado draft, sin versiones publicadas. Comprobar que la configuración de GlobalVet y el número 4444 conserva el estado previo.

Preparación local no equivale a carga en producción. La configuración comercial, catálogos, políticas y asignaciones de asesor/contabilidad se revisan por marca antes de cualquier futura activación. Esta ampliación no activa esas funciones.

## Validación local del 3 de diciembre de 2026

- Rama aislada de publicación: `feat/mcp-consultoras-borradores`, basada en `f5b1dd5`; no incluye los cambios pendientes de lenguaje de asistencia de otro trabajo.
- Suite completa: 890/890; `npm run check` correcto, con las 48 advertencias de lint existentes y sin errores.
- Prueba HTTP de los doce paquetes reales, fuera del repositorio público: 60 recorridos guardados y reintentados sin duplicar, sin avisos de validación. Reutiliza Dermalysse y OdonTeck y crea las otras diez marcas apagadas.
- Prueba adicional de permisos, protección de GlobalVet incluso renombrada y entrega de imágenes: 12/12. Un fallo de tiempo de espera de imágenes en la primera ejecución del checkout mezclado no se reprodujo en la rama aislada ni en la prueba específica.
- El conector de producción sigue limitado a GlobalVet, sin `consultora_drafts`; la consulta de salud todavía muestra el número terminado en 4444 asociado a esa marca. No se hicieron cargas ni cambios en producción.

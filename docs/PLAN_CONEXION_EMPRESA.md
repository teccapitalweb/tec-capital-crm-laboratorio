# Conexión de empresa y «qué cambió hoy»

**Estado:** **publicado en `main` el 7 dic 2026** (commit `5507213`, con el «Sí, publicar» del dueño). Sin
esquema nuevo y sin pantalla nueva: sólo el conector de Claude. Bloque 3 del rumbo «IA y conector primero» (el 1 fue
la bandeja «Por aprobar», el 2 la puerta única de envíos). El dueño lo pidió el 7 dic 2026 («Sí, bloque 3»).

## Por qué

Una conexión del conector (una llave o un permiso con un clic) ve **una** marca. Con 16 consultoras, preguntar «¿qué
pasó hoy?» o «¿qué arranca esta semana?» obligaba a tener una conexión por marca y a repetir la pregunta en cada una.
La persona que hoy prepara los lanzamientos trabaja justo así: por **fecha de lanzamiento, cruzando todas las marcas**
(ver el análisis del 5 dic 2026). Y no había forma de pedir las conversaciones de un día.

## Qué hace

Una conexión sigue guardando una sola marca. Con un permiso nuevo, **«EMPRESA: leer TODAS mis marcas»**
(`company_read`), esa misma conexión además:

1. **Consulta otra marca con «marca».** 31 herramientas de consulta aceptan el dato `marca` (el id o el nombre, sin
   importar acentos ni mayúsculas; una parte del nombre vale desde tres letras si no hay duda): cursos, sesiones,
   pedidos, contactos, conversaciones, conocimiento, preguntas sin respuesta, recorridos, secuencias, accesos, cifras,
   salud de WhatsApp, plantillas, difusiones, reglas, imágenes y borradores del catálogo. La respuesta trae
   `marcaConsultada`, para que nadie atribuya los datos a la marca de la conexión. Sin `marca`, la de la conexión, como
   siempre.
2. **`marcas_de_la_empresa`**: qué marcas alcanza.
3. **`que_cambio_hoy`**: lo que pasó en un día, marca por marca (o en una): conversaciones nuevas y con movimiento,
   pedidos, pagos confirmados con su importe, inscripciones, comprobantes, cursos y aperturas creados o modificados
   (con su nombre), cambios de precio y de cupo, grupos que abrieron o empezaron, sesiones, respuestas del asistente
   nuevas o que pasaron a vigentes, plantillas, difusiones, bajas y avisos del número. Admite `fecha` (un día pasado,
   hasta 90 días atrás).
4. **`lanzamientos_de_la_semana`**: los grupos que arrancan en un rango (por omisión, de hoy a siete días; hasta 62),
   día por día y cruzando marcas: curso, inicio, docente, modalidad, precio y promoción vigente, cupo, inscritos contra
   el mínimo, sesiones cargadas y **lo que le falta** a cada uno (publicar, sesiones, imagen vigente, enlace del grupo,
   entrega de accesos, llegar al mínimo). Con `incluirBorradores`, también las aperturas sin publicar. Los inscritos
   siguen la regla de las demás cifras: 1 o 2 se dicen «menos de 3».
5. **Conversaciones por fecha**: `listar_conversaciones` acepta `desde`, `hasta` (días completos en la zona de la
   marca, por el último movimiento) y `pagina`, y dice el total y si hay más.

Las dos consultas nuevas sirven también **sin** el permiso: entonces sólo cuentan la marca de la conexión (y
`que_cambio_hoy` pide, como las demás cifras, que quien creó la conexión siga administrando la marca).

## Lo que garantiza

| Regla | Dónde |
| --- | --- |
| Sin el permiso, una conexión sólo ve su marca | `companyBrands` en `server/lib/mcp-company.mjs`: 403 antes de resolver «marca» |
| El permiso sólo vale mientras quien creó la conexión **administre la empresa** | Se comprueba en **cada** llamada (`access.can(…, { company: true })`): degradar o suspender a esa persona lo corta al instante. En la conexión con un clic, además, sólo administración puede concederlo (`grantable`) |
| El permiso de cada herramienta se sigue exigiendo | El despachador (`call` en `server/mcp.mjs`) revisa el permiso de la herramienta **antes** de mirar «marca»: sin `conversations` no hay conversaciones de ninguna marca |
| **Nada que modifique cruza marcas** | «marca» sólo existe en la lista cerrada `CROSS_BRAND` de herramientas de consulta; las que cambian, proponen, aprueban o prueban (pueden gastar IA) no lo aceptan y siguen atadas a la marca de la conexión. Fuera también `listar_audiencias` (al abrirse crea los segmentos de fábrica de la marca) y `listar_cursos_borrador` (los borradores son de cada conexión). Una prueba pide toda la lista para otra marca y comprueba que ninguna tabla cambia de tamaño |
| Una llave con el permiso **siempre caduca** | 180 días si no se dice otra cosa, como las llaves que escriben por la API (`mustExpire` en `server/integrations.mjs`) |
| No se abusa con fechas viejas | `que_cambio_hoy` retrocede hasta 90 días y lee una sola vez por consulta lo que no depende de la marca (primer suceso del día, inscripciones, cambios del catálogo, con tope) |
| Las marcas salen del acceso de la persona | `access.brandIds` de quien creó la conexión; no hay una lista escrita en el código |
| Las dos consultas de empresa no traen personas | Sólo cuentas, importes y nombres de cursos, aperturas y docentes; ni nombres de clientes, ni teléfonos, ni correos, ni textos de mensajes |
| La actividad queda en la marca consultada | La bitácora del conector anota la llamada en la marca que se pidió con «marca»; una consulta que recorre todas queda en la marca de la conexión. El conector sigue sin poder leerla |

Lo que pide datos personales (contactos, conversaciones, pedidos) sigue pidiendo **su** permiso: el de empresa no los
abre por sí solo.

## Cómo se usa

1. En **Ajustes → API y webhooks** (o al conectar con un clic), administración marca el permiso «EMPRESA: leer TODAS
   mis marcas» junto con los de consulta que quiera (cifras, aperturas, conversaciones…).
2. Desde Claude: «¿qué cambió hoy?», «¿qué lanzamos esta semana?», «las conversaciones de ayer de OdonTeck»,
   «los cursos de Bioterra».

Las conexiones que ya existen no cambian: no tienen el permiso hasta que se cree una nueva con él.

## Límites conocidos

- `que_cambio_hoy` no registra los cambios de recorridos, secuencias, reglas ni segmentos, ni lo que hizo cada persona
  del equipo (no hay un registro por marca de eso que sea seguro mostrar).
- El día se cuenta en la zona horaria de cada marca; «hoy» es el día de Ciudad de México.
- Modificar, proponer, probar y aprobar siguen siendo de la marca de la conexión: para trabajar en otra marca hace
  falta su propia conexión.
- La página de permiso de la conexión con un clic sigue diciendo que la conexión es de una marca; el permiso de empresa
  aparece como una casilla más, marcada como de datos personales y nunca premarcada.
- Una llave con el permiso se lista en la marca donde se creó: quien revisa las llaves de otra marca no la ve ahí.
- La fila de la cuenta de WhatsApp (de toda la empresa) nace la primera vez que alguien consulta la salud, los costos
  o las plantillas, también por el conector; no es un dato de ninguna marca.

## Dónde está

- `server/lib/mcp-company.mjs`: el permiso, la lista cerrada `CROSS_BRAND`, las tres herramientas y las fechas.
- `server/mcp.mjs`: el despachador resuelve «marca» (`company.keyFor`) y `listar_conversaciones` por fecha y página.
- `server/integrations.mjs`: el permiso `company_read` (de lectura) en el catálogo de permisos.
- `server/modules/mcp-oauth/module.mjs`: quién puede concederlo en la conexión con un clic.
- `server/lib/mcp-activity-labels.mjs`: los nombres de las tres herramientas en la actividad.

## Verificación

- `test/mcp-empresa.test.mjs`: la lista cerrada (todas de consulta; ninguna que modifique acepta «marca»), fechas; y
  de punta a punta con el servidor real: sin el permiso sólo la marca propia; con él, las marcas, «marca» por nombre o
  id, el permiso de cada herramienta, que un id de una marca no se ve con el nombre de otra, que un curso ajeno no se
  modifica, conversaciones por fecha y página, las cifras de `que_cambio_hoy` contra lo sembrado (sin datos
  personales), los lanzamientos con lo que le falta a cada grupo, **toda la lista pedida para otra marca sin que
  ninguna tabla cambie de tamaño**, que la API `/api/v1` de esa llave sigue en su marca, la caducidad, la actividad en
  la marca consultada y el corte al degradar o suspender a quien creó la llave.
- `test/mcp-oauth.test.mjs`: el permiso concedido con un clic alcanza las otras marcas; una conexión sin él, no.
- Una revisión de seguridad independiente dejó ocho puntos, todos corregidos con su prueba: `listar_audiencias`
  escribía en la otra marca (fuera de la lista), fechas viejas sin tope, `que_cambio_hoy` sin la regla de las demás
  cifras, la actividad de las consultas de empresa, «marca» por una parte del nombre sin decir cuál se consultó, los
  inscritos exactos, la caducidad y el resumen de otra marca que anunciaba cambios.
- El conector anuncia 102 herramientas (`test/mcp.test.mjs`, `test/mcp-management.test.mjs`).
- El 7 dic 2026, en la rama: `npm run check` sin errores, 949 de 949 pruebas del servidor y 135 de 135 de navegador.
- **Publicación (7 dic 2026):** comprobado sin sesión que `/api/health` sigue en el esquema `41+53.b41c6bbd`, `/crm`
  responde 200, `POST /mcp` sin llave responde 401 y el permiso `company_read` ya se anuncia en
  `/.well-known/oauth-protected-resource`.
- **Usado con una conexión real en producción (7 dic 2026):** el dueño creó la llave «CLAUDE EMPRESA» (marca de la
  conexión: GlobalVet; caduca hacia el 5 jun 2027) y quedó dada de alta en Claude Code como `crm-empresa`. Primera
  prueba, las tres con respuesta correcta: `marcas_de_la_empresa` listó las 13 marcas de quien la creó;
  `que_cambio_hoy` recorrió todas (ese día sólo GlobalVet tuvo movimiento: 3 borradores nuevos de conocimiento; las
  otras 12, sin cambios); y `lanzamientos_de_la_semana` devolvió 7 grupos de una marca, los 7 con pendientes (horario,
  enlace del grupo y entrega de accesos). Sólo cifras y nombres de cursos, como dice el contrato. **Ojo:** la llave se
  creó con todos los permisos, no sólo los de consulta; lo que modifica sigue sin cruzar marcas, pero conviene una de
  sólo lectura (decisión del dueño).
- **Falta:** usarla con `marca` en una consulta de otra consultora que ya tenga datos (hoy casi todas están vacías).

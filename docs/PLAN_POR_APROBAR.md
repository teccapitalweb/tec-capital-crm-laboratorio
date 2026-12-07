# Por aprobar: la bandeja única

**Estado:** **publicado en `main` el 5 dic 2026** (commit `83aebfc`; esquema `41+51.a6100ee8`; comprobado sin sesión: `/api/health` con el esquema nuevo, `/crm` 200, `/api/por-aprobar` 401, `/mcp` 401, la pantalla `por-aprobar` en `/screens/index.json`). Migración con nombre
`por-aprobar/0001-notes` (una tabla nueva, aditiva). Maqueta aprobada por el dueño el 5 dic 2026. Falta verla con
sesión en producción y probar el enlace desde la app de Claude.

## Para qué

El rumbo del 5 dic 2026 es «IA y conector primero»: se le pide el trabajo a Claude y una persona sólo revisa y aprueba.
Hasta hoy, lo que Claude dejaba listo quedaba repartido en cinco pantallas distintas (Propuestas del asistente,
Plantillas, Difusiones, Conocimiento, Certificados) y los comprobantes en el chat: había que saber dónde buscar. La
bandeja **Atención → Por aprobar** junta todo lo que espera un visto bueno, de todas las marcas que la persona puede
ver, con un contador en el menú y un enlace directo que el propio Claude entrega al terminar.

## Qué muestra

| Tipo                     | De dónde sale                                           | Qué se puede hacer desde la bandeja                                                                    |
| ------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Comprobante              | «Qué toca ahora» (pedido en revisión)                   | Abrir el chat, donde se valida como siempre (la bandeja no confirma pagos)                             |
| Propuesta del asistente  | `mcp-proposals` (pendientes)                            | Aprobar o Rechazar: la misma ruta y las mismas reglas de «Propuestas del asistente»                    |
| Plantilla de WhatsApp    | plantillas en borrador                                  | «Aprobar y mandar a Meta» (la ruta de enviar a aprobación de Plantillas)                               |
| Difusión                 | difusiones en borrador                                  | Sólo revisar: «Revisar y programar en Difusiones» abre su pantalla                                     |
| Nombre para la constancia | nombres propuestos por el cliente                       | Confirmar el nombre (administración o quien coordina esa apertura)                                     |
| Respuesta (conocimiento) | conocimiento en borrador                                | Aprobar o Archivar (sólo administración); «Por completar…» no se deja aprobar                          |

Cada tarjeta dice quién la dejó («Lo dejó Claude (conexión «…»)» cuando vino por el conector), un resumen, los datos
que importan, «Así le llega» con el texto tal como lo verá el cliente, los avisos (en rojo lo que impide aprobar, en
ámbar lo que conviene mirar, en verde lo que está en orden) y un enlace a su pantalla de siempre.

Toda acción pide confirmación y queda a nombre de quien la toca.

## Decisiones de diseño

- **La bandeja sólo junta; no decide.** El servidor arma cada tarjeta con la ruta de su módulo dueño
  (`actions[].call`) y la pantalla llama a esa ruta. Permisos, revisiones, auditoría y efectos siguen viviendo en el
  módulo de siempre: nada se puede aprobar aquí que no se pudiera aprobar allá, y las pantallas de siempre siguen
  funcionando igual (lo manual se conserva).
- **Alcance por marca y por rol.** Cada tipo se lista sólo para las marcas donde la persona tiene el permiso de ese
  tipo. Un asesor no ve el conocimiento en borrador; sí ve las propuestas de su marca (igual que en «Propuestas del
  asistente»), pero sin botones: decidirlas sigue siendo de quien tiene el permiso.
- **Sólo con sesión.** `/api/por-aprobar` rechaza llaves de la API y conexiones del conector (403). El asistente no
  puede leer la bandeja completa ni aprobar por ninguna vía.
- **Diferencias con la maqueta, a propósito:**
  - Una **difusión** no se programa desde aquí: programar es mandar mensajes a mucha gente y pide ver la audiencia,
    el costo y la hora en su pantalla (cuidado con Meta).
  - Una **plantilla** no tiene «Rechazar»: borrarla es definitivo. Se usa «Pedir cambio a Claude» o se abre Plantillas.
  - Los **carruseles** no aparecen: hoy no tienen un paso de aprobación.

## «Pedir cambio a Claude»

En propuestas, plantillas, difusiones y respuestas hay un botón para dejar una nota («hazla más corta y quita el
pie»). La nota:

- no aprueba ni cambia nada; queda en la tarjeta (bloque lila) y la fila se marca «Con nota»;
- la deja sólo quien puede decidir sobre esa tarjeta (es un encargo al asistente), y la quita quien la escribió,
  administración o quien puede decidirla; va en texto plano, sin caracteres invisibles ni de control;
- hay una sola nota abierta por tarjeta (una nueva reemplaza a la anterior); se puede quitar;
- si el borrador cambió después de la nota, la tarjeta lo dice («Esto cambió después de la nota: revísalo de nuevo»);
- se cierra sola cuando la tarjeta deja de estar pendiente.

El CRM **no puede despertar a Claude**: la nota la lee el asistente la próxima vez que trabaje con esa marca, con la
herramienta `pendientes_de_visto_bueno` (o una tarea programada que la consulte).

## El conector

- **`pendientes_de_visto_bueno`** (permiso `proposals`; sólo lee): lo que espera visto bueno en la marca de la llave
  —sólo lo que el asistente puede volver a escribir y lo que cubren sus permisos; nunca comprobantes ni nombres de
  personas— y la nota del equipo si la hay. La nota es un encargo sobre ese borrador, no una autorización.
- **`enlace_para_aprobar`**: `proponer_accion`, `crear_plantilla_whatsapp`, `crear_difusion_borrador` y
  `proponer_conocimiento` devuelven el enlace a su tarjeta (`<APP_ORIGIN>/crm#por-aprobar/<tipo>:<id>`) para que el
  asistente se lo dé a la persona. Sólo cuando el entorno tiene `APP_ORIGIN`.

## Corregir el mismo borrador (5 dic 2026)

**Estado:** **publicado en `main` el 5 dic 2026** (commit `b4a7227`; sin esquema nuevo; comprobado en producción con la llave real de GlobalVet: 99 herramientas, un borrador corregido en su lugar (revisión 2, «cambió después de la nota»), `/api/health` ok, `/crm` 200, `/api/por-aprobar` 401).

Al probar la bandeja en producción con el dueño, su nota «hazla más corta» sobre una respuesta llegó bien al asistente,
pero el conector sólo podía **crear otra** respuesta con la misma pregunta: quedaban dos tarjetas y había que descartar
la vieja a mano. Las plantillas y las difusiones ya se corregían en su lugar; el conocimiento no.

- **`corregir_conocimiento_borrador`** (permiso `knowledge`): cambia la pregunta, la respuesta, el tema o las variantes
  de una respuesta que **sigue en borrador**, con la revisión que el asistente leyó. La misma entrada sube de revisión
  y sigue esperando aprobación; lo que no se manda se conserva; el curso al que aplica no se mueve.
- **Nunca toca una respuesta aprobada** (409): editarla la devolvería a borrador y el asistente dejaría de usarla sin
  que nadie lo decidiera. Para cambiar una aprobada se propone una nueva, como siempre.
- Rechaza: otra marca (404), revisión vieja (409), sin cambios (400), precios en la respuesta (400).
- `pendientes_de_visto_bueno` devuelve ahora la **`revision`** de plantillas, difusiones y respuestas, para corregir
  sin una segunda consulta.
- En la bandeja, la tarjeta dice «Esto cambió después de la nota» y «Aprobar» lleva la revisión nueva: quien tenía la
  tarjeta abierta con la versión anterior recibe «cambió» en vez de aprobar algo que no leyó.

Código: `reviseDraft` en `server/replies.mjs` (comparte el guardado con la edición de siempre), la herramienta en
`server/mcp.mjs`, la revisión en `forConnector` (`server/modules/por-aprobar/module.mjs`). Pruebas en
`test/mcp-corregir-conocimiento.test.mjs`. Batería en la rama (5 dic 2026): 929 de 929 pruebas del servidor,
`npm run check` sin errores y la prueba de navegador de la bandeja en computadora y celular (el cambio no toca la
interfaz, así que no se repitió la batería completa de navegador).

## Descartar un borrador desde el conector (5 dic 2026)

**Estado:** **publicado en `main` el 5 dic 2026** (commits `8c7ca15` y `4026907`; sin esquema nuevo; comprobado en producción: la herramienta ofrece «aprobar», «descartar» y «archivar», una llave sin el permiso recibe el rechazo y nada cambia, `/api/health` ok, `/crm` 200, `/api/por-aprobar` 401). Falta usarlo con una llave que tenga el permiso.

El dueño preguntó si el asistente podía, desde el chat de Claude, aprobar la respuesta buena y descartar la que sobra.
Aprobar ya existía (`moderar_conocimiento`, con el permiso `knowledge_review` que se elige al crear la llave), pero esa
herramienta sólo aprobaba un borrador o archivaba una respuesta vigente: un borrador que sobraba había que descartarlo
en la pantalla.

- `moderar_conocimiento` acepta **`accion: "descartar"`**: retira un borrador que no se va a usar, con la revisión leída.
  Es lo mismo que «Descartar» en la bandeja y en Conocimiento. No sirve para una respuesta vigente (para eso sigue
  «archivar») ni se combina con `reemplaza`.
- Mismas condiciones que aprobar: el permiso `knowledge_review`, la marca de la llave y que quien creó la llave sea
  administración. Una llave sin ese permiso no puede aprobar ni descartar.
- **Regla de uso:** el asistente aprueba o descarta sólo la respuesta que la persona le pidió en ese momento, después
  de mostrarle el texto; nunca por decisión propia. La descripción de la herramienta lo dice.

La bandeja «Por aprobar» de la pantalla sigue siendo sólo con sesión: esto no la abre al conector.

Código: `moderateKnowledge` en `server/replies.mjs` y la herramienta en `server/mcp.mjs`. Pruebas en
`test/mcp-conocimiento.test.mjs`. Batería en la rama (5 dic 2026): 927 de 929 pruebas del servidor y `npm run check`
sin errores (el cambio no toca la interfaz). Las dos que fallan son una sola prueba intermitente y su prueba madre en
`test/mcp-management.test.mjs` («Agenda, macros, horario, pauta…»: la cola de atención cambia mientras se simula una
macro); falla igual en `main` sin este cambio (4 de 6 corridas en `c871aab`) y queda como pendiente aparte.

## Rediseño de la tarjeta y la lista (5 dic 2026)

El dueño vio la tarjeta de una plantilla en producción y pidió mejorarla («puede mejorar 100000 veces»); aprobó la
maqueta y pidió hacerlo «más pro» y pensar en la usabilidad. **Sólo interfaz** (`public/screens/por-aprobar/`), más una
frase del servidor; ninguna ruta, permiso ni acción cambia. **Publicado en `main` el 5 dic 2026** (commit `379c613`;
comprobado sin sesión: `/api/health` ok con el esquema `41+51.a6100ee8`, `/crm` 200, `/api/por-aprobar` 401, `/mcp` 401
y la pantalla servida ya trae la banda, el filtro por estado y el bloque «Al tocar»). Falta que el dueño la vea con su
sesión.

- **Un color y un icono por tipo**, el mismo en el punto del filtro, el sello de la fila y el bloque de la tarjeta:
  plantilla menta, conocimiento lila, difusión cielo, propuesta durazno, comprobante mantequilla, nombre de constancia
  rosa. La fila elegida se pinta con el color de su tipo.
- **La tarjeta en tres partes.** Banda de tinta arriba (tipo, marca, título, quién la dejó, «N de M» y las flechas);
  cuerpo en dos columnas cuando la tarjeta mide 660 px o más (a la izquierda «Así le llega» como un globo blanco sobre
  el color del tipo; a la derecha «Qué es», los datos, «Antes de decidir» con sus avisos y la nota para Claude); y un
  pie con los botones que siempre queda a la vista (en computadora el cuerpo se desplaza por dentro; en celular el pie
  se queda fijo abajo). Un comprobante o un nombre de constancia, que no tienen mensaje que enseñar, muestran sus datos
  en grande en el bloque de color.
- **En noche** la banda es carbón un paso más claro con texto marfil (una banda marfil de ese tamaño deslumbra); todo
  sale de los tokens, sin colores a mano.

Lo nuevo, dicho antes de construirlo (regla del dueño: no se inventa ninguna opción sin avisar):

1. **Pasar a la anterior o la siguiente** sin volver a la lista: las flechas de la banda y, con el foco dentro de la
   bandeja, las teclas ← y →.
2. **Al decidir, queda abierta la que sigue** (también en celular): aprobar varias seguidas ya no obliga a volver a la
   lista.
3. **«Al tocar «Aprobar»»**: un bloque que dice lo que hará el botón principal antes de tocarlo. Es el mismo texto de su
   confirmación (lo arma el servidor); para la plantilla ahora dice que se manda a revisión de Meta y que todavía no le
   llega a ningún cliente.
4. **Filtro por estado**, además del de tipo: «Todas», «Listas para decidir» y «Les falta algo» (sólo aparece cuando
   separa algo).
5. Un botón que no se puede usar todavía («Aprobar» de una respuesta «Por completar») **se ve apagado**; al tocarlo
   sigue diciendo por qué. Y la fila marca «Ya cambió» cuando Claude corrigió algo después de la nota.

Mientras se escribe la nota para Claude, los botones de decidir se esconden para que no compitan con «Guardar la nota».
Probado en `test/ui/por-aprobar.spec.mjs` (computadora y celular, con la auditoría de diseño) y a mano en el CRM local:
claro, noche, celular, y los seis tipos de tarjeta. `npm run check` sin errores; navegador 125 de 125 (corrida
completa); servidor 928 de 929: la que falló
(`test/metas.test.mjs`, «el pedido pagado cuenta como inscrito») no toca este cambio y pasa sola (3 de 3); queda anotada
como intermitente.

## Aprobar varias (5 dic 2026)

De las cinco ideas que se le propusieron al dueño tras el rediseño, eligió la primera: aprobar varias de una vez.
**Publicado en `main` el 5 dic 2026** (commit `6bbd5be`; comprobado sin sesión: `/api/health` ok con el esquema
`41+51.a6100ee8`, `/crm` 200, `/api/por-aprobar` 401, `/mcp` 401 y la pantalla servida ya trae «Aprobar varias»). Falta
que el dueño apruebe su primer lote real con su sesión. Sin esquema, rutas ni permisos nuevos.

- **Qué ve la persona.** Cuando en la lista hay dos o más que se pueden aprobar juntas, aparece el botón «Aprobar
  varias». Al tocarlo, cada una de ésas lleva una casilla y arriba queda una barra (se mantiene a la vista al
  desplazar) con «N elegidas», «Aprobar N», «Elegir todas» y «Salir». La tarjeta de la derecha sigue funcionando igual:
  se puede leer cada una mientras se eligen.
- **Una sola confirmación, con todo a la vista.** «Aprobar N» abre una ventana que enseña cada una completa: su tipo y
  marca, el título, el texto que verá el cliente (uno largo enseña su inicio y se despliega entero con «Ver
  completo»), lo que pasará al aprobarla y sus avisos. Nada se aprueba sin poder leerlo.
- **Se aprueban una por una.** No hay ruta que apruebe varias: la pantalla llama a la ruta de siempre de cada una, en
  serie, a nombre de quien aprueba y con lo mismo que manda la tarjeta (la revisión que la persona vio, los avisos que
  leyó). Si alguna cambió mientras tanto o ya no se puede, **no se aprueba** y al terminar se dice cuál y por qué; las
  demás sí quedan aprobadas.
- **Qué entra en un lote lo decide el servidor** (`actions[].batch` en `server/modules/por-aprobar/module.mjs`):
  respuestas del conocimiento, propuestas del asistente (en el orden del lote de Propuestas: primero las aperturas; un
  retiro como archivar un curso no entra en «Elegir todas» y se marca a mano) y nombres de constancia. **Fuera a
  propósito:** una plantilla va a Meta una por una (regla del dueño: con Meta, de a poco); difusiones y comprobantes
  nunca se aprobaron desde aquí (se programan y se validan en su pantalla); rechazar y descartar tampoco van por lote.
  Lo que tiene algo en rojo o no le toca a la persona no lleva casilla.

Probado en `test/por-aprobar.test.mjs` (qué botón lleva `batch` y cuál no) y en `test/ui/por-aprobar.spec.mjs`
(«aprobar varias con una sola confirmación», computadora y celular, con la auditoría de diseño); a mano en el CRM
local: cinco a la vez (una propuesta y cuatro respuestas), una que cambió a media confirmación (4 de 5 y el motivo),
celular y noche. `npm run check` sin errores; servidor 929 de 929 y navegador 127 de 127 (corridas completas).

## Cambios frecuentes a un toque (5 dic 2026)

Segunda de las cinco ideas, elegida por el dueño. **Publicado en `main` el 5 dic 2026** (commit `aec38b0`; comprobado
sin sesión: `/api/health` ok con el esquema `41+51.a6100ee8`, `/crm` 200, `/api/por-aprobar` 401, `/mcp` 401 y la
pantalla servida ya trae los botones). **Sólo interfaz** (`public/screens/por-aprobar/`): ni servidor, ni rutas, ni
esquema. Las frases las propuso el asistente y el dueño las publicó como estaban; falta que las use con su sesión.

Al tocar «Pedir cambio a Claude», sobre el cuadro de la nota aparecen unos botones con lo que más se pide cambiar a ese
tipo. Tocar uno **escribe la frase en la nota**; tocarlo otra vez la quita; se pueden juntar varios y seguir escribiendo
a mano. El botón queda marcado mientras su frase siga en el texto. No guardan nada: la nota se guarda con «Guardar la
nota», como siempre, y sigue sin aprobar ni cambiar nada. En celular van en una fila que se desliza.

Las frases (lista fija en la pantalla, `CAMBIOS`; opciones nuevas, dichas aquí):

- **Conocimiento:** Hazla más corta · Más cálida y cercana · Sin emojis · Agrega el siguiente paso al final · Quita lo
  que no esté confirmado.
- **Plantilla de Meta:** Hazla más corta · Menos vendedora, más informativa · Sin emojis · Quita el pie · Agrega un
  botón de respuesta.
- **Difusión:** Hazla más corta · Menos vendedora, más informativa · Sin emojis · Acota a quién le llega.
- **Propuesta:** Hazlo más corto · Más cálido y cercano · Sin emojis · Agrega el siguiente paso al final.

Probado en `test/ui/por-aprobar.spec.mjs` (poner, quitar y juntar con lo escrito a mano; computadora y celular, con la
auditoría de diseño) y a mano en el CRM local. `npm run check` sin errores; servidor 929 de 929 y navegador 127 de 127
(corridas completas). Siguiente paso posible, sin construir: que la lista se arme sola con lo
que el equipo más escribe en sus notas.

## «Antes / Ahora» (5 dic 2026)

Tercera de las cinco ideas, elegida por el dueño. **Publicado en `main` el 5 dic 2026** con su «Sí, publicar» (commits
`3f78b88` y, la segunda pasada, `b458a3b`; comprobado sin sesión: `/api/health` ok con el esquema `41+52.80d6257c`,
`/crm` 200, `/api/por-aprobar` 401, `/mcp` 401 y la pantalla servida ya trae «Ver en grande» y `diff.js`). **Trae un
cambio pequeño de esquema**: la migración con nombre `por-aprobar/0002-note-before` (aditiva: una columna,
`approval_notes.before_preview`). Falta que el dueño lo vea con su sesión en un caso real.

Qué resuelve: la persona deja una nota («Hazla más corta»), Claude corrige el borrador y la tarjeta sólo decía «Esto
cambió después de la nota: revísalo de nuevo». Había que acordarse de cómo estaba. Ahora, dentro de la nota, el bloque
**«Qué cambió»** enseña:

- una línea con el resumen («Quedó 47 % más corta (de 466 a 247 caracteres)»);
- **Antes**, con lo que se quitó tachado, y **Ahora**, con lo nuevo subrayado (se compara palabra por palabra);
- en una plantilla, cada parte por separado (cuerpo, «Encabezado», «Pie»: «No estaba» / «Se quitó») y los botones de
  antes y de ahora si cambiaron;
- la clave de lectura («Tachado: lo que se quitó. Subrayado: lo nuevo»).

Lo de la izquierda («Así le llega») no cambia: sigue siendo lo que se aprueba. Si lo que cambió no se ve en el mensaje
(por ejemplo, sólo el tema de una respuesta), lo dice: «El mensaje quedó igual que cuando se escribió la nota».

Cómo funciona:

- Al guardar la nota, el servidor guarda con ella **una copia de cómo se veía** el mensaje en ese momento (las partes y
  los botones de «Así le llega»; hasta 12 partes y 16 000 caracteres; si es más grande, no guarda copia). Es el mismo
  contenido que la persona ya tenía a la vista; vive en la fila de la nota (sin tabla nueva) y no sale por el conector
  (`pendientes_de_visto_bueno` sigue dando sólo el texto de la nota y si ya cambió).
- La bandeja manda ese «antes» **sólo cuando la cosa cambió después de la nota** (`note.before`); la comparación la hace
  la pantalla (`public/screens/por-aprobar/diff.js`: funciones puras, sin dependencias; con más de 900 palabras por lado
  no marca palabra por palabra y lo avisa).
- Una nota escrita **antes de este cambio** no tiene copia: en una respuesta del conocimiento el «antes» sale de su
  historial de versiones (`knowledge_versions`); en una plantilla o difusión se ve el aviso de siempre, sin «Antes /
  Ahora». Una copia ilegible tampoco rompe la bandeja.
- Vale para respuestas del conocimiento, plantillas y difusiones. Una propuesta no cambia en su lugar (se retira y se
  propone otra), así que ahí no aparece.

Nada de esto aprueba, envía ni cambia un borrador: sólo enseña. No hay rutas ni permisos nuevos. En celular el «antes»
y el «ahora» van enteros (sin desplazamiento por dentro).

Probado en `test/por-aprobar-diff.test.mjs` (las funciones de comparar), `test/por-aprobar.test.mjs` (la copia en una
plantilla, la nota sin copia o con copia ilegible y la migración sobre una base con la 0001),
`test/mcp-corregir-conocimiento.test.mjs` (la respuesta corregida por el conector y el «antes» sacado del historial) y
`test/ui/por-aprobar.spec.mjs` (computadora y celular, con la auditoría de diseño); a mano en el CRM local con una
respuesta y una plantilla inventadas. `npm run check` sin errores; servidor 934 de 934 y navegador 129 de 129 (corridas
completas).

### Segunda pasada (5 dic 2026, publicada junto con la primera)

El dueño lo vio en local («súper bien») y pidió mejorarlo más. Cuatro cosas, **sólo interfaz** (commit `b458a3b`);
opciones nuevas, dichas aquí:

- **«¿Hizo lo que pediste?»**: de la nota se revisa solo lo que se puede **contar**, sin IA y sin interpretar: «más
  corta» (cuánto bajó el texto), «sin emojis» (cuántos quedan), «quita el pie» (si todavía lo trae) y «agrega un botón»
  (de cuántos a cuántos). Cada punto sale con palomita o tache **y dicho en palabras** («Sin emojis: todavía tiene 2»).
  Lo que no se puede contar («más cálida», «menos vendedora», «agrega el siguiente paso»…) **no se juzga**, y lo dice:
  «Lo demás léelo tú». Función pura `checkRequests` en `diff.js`.
- **Cifras en corto**: bajo el resumen, lo que cambió de número («Emojis: de 3 a 0 · Botones: de 1 a 2»).
- **«Ver en grande»**: la misma comparación en una ventana ancha, antes y ahora lado a lado y enteros; su único botón
  es «Cerrar» (no aprueba nada). En celular va a pantalla completa, una debajo de otra.
- **La nota sube**: cuando lo suyo cambió después de la nota, la nota (con su «Qué cambió») es **lo primero** de la
  columna derecha, junto a «Así le llega»; mientras no cambie, sigue donde estaba.

Además, las marcas se leen mejor: una o dos palabras cortas iguales («y», «de la») atrapadas entre dos cambios se
marcan con ellos, en vez de quedar como retazos sueltos (nunca al principio ni al final del texto).

Probado en `test/por-aprobar-diff.test.mjs` (islas, contar emojis y la revisión de la nota, con lo que sí y lo que no) y
`test/ui/por-aprobar.spec.mjs` (la revisión, la nota arriba y «Ver en grande»; computadora y celular); a mano en el CRM
local, también en modo noche (las marcas usan `--mint` y `--peach`, que sí cambian de noche). `npm run check` sin
errores; servidor 937 de 937 y navegador 129 de 129 (corridas completas).

## «Probar antes de aprobar» (5 dic 2026)

Cuarta de las cinco ideas, elegida por el dueño. **Publicado en `main` el 5 dic 2026** con su «Sí, publicar» (commit
`2191906`; **sin esquema nuevo**; comprobado sin sesión: `/api/health` ok, `/crm` 200, `/api/por-aprobar` 401, la ruta
nueva de probar 401, `/mcp` 401 y la pantalla servida ya trae «Pruébala antes de aprobar»). Falta que el dueño lo pruebe
con su sesión en una respuesta real.

Qué resuelve: al aprobar una respuesta del conocimiento se confiaba en que el asistente la usaría cuando tocara, y a
veces no era así (otra respuesta aprobada ganaba, o la pregunta la contesta el catálogo). Ahora la tarjeta de una
respuesta en borrador trae, bajo «El asistente contestará», el bloque **«Pruébala antes de aprobar»**:

- Un cuadro con **la pregunta como la haría un cliente** (viene escrita la del borrador; se cambia por cualquier otra) y
  el botón **«Probar»** (o Enter).
- **El veredicto, en una frase**: «Sí la usaría» (y, si hoy contesta con otra respuesta aprobada, a cuál sustituiría);
  «Sí la usaría, pero el cliente leería lo mismo que hoy»; «No la usaría: gana otra respuesta ya aprobada, «…»»; «No la
  usaría: la contesta el catálogo o una regla»; «Aquí consultaría a la IA» (diciendo si esta respuesta estaría entre lo
  que le pasa); o «Así no la usaría: empieza con «Por completar»».
- **Lado a lado, «Hoy contesta» y «Si la apruebas»**, cada uno como globo con sus botones, y si pasa a una persona. Si
  las dos son iguales sale un solo globo: «Contesta lo mismo hoy y si la apruebas».

Es una **simulación**: no manda nada, no guarda nada y **no gasta IA** (nunca llama al proveedor; si el asistente la
consultaría, se dice y se enseña el texto que queda si la IA no ayuda). El borrador sigue en borrador, con su misma
revisión. Opciones nuevas, dichas aquí: el cuadro de la pregunta y el botón «Probar»; nada de lo que había se quita ni
cambia de lugar. Sólo aparece en las respuestas del conocimiento (una plantilla ya enseña su vista previa y un recorrido
tiene su simulador en Automatización) y sólo a quien puede aprobarlas (administración).

Cómo está hecho:

- `server/replies.mjs`: `test()` (el simulador de siempre) acepta, sólo desde el mismo proceso, `asApproved: <id>`: el
  plan se arma viendo ese borrador de la marca como aprobado dentro de un punto de guardado (`SAVEPOINT`) que **siempre
  se deshace**, y sin proveedor de IA. La ruta `POST /api/replies/test` no pasa esa opción: no se alcanza desde fuera.
- `server/modules/por-aprobar/module.mjs`: `POST /api/por-aprobar/knowledge/:id/try` con `{ text }` (hasta 500
  caracteres; 20 por minuto por persona). Sólo personas con sesión (una llave o el conector reciben 403, como el resto
  de la bandeja), sólo administración y sólo borradores de sus marcas (404 en cualquier otro caso). Corre el simulador
  dos veces (hoy y con el borrador aprobado) y devuelve `{ question, course, today, after, same, verdict }`; la tarjeta
  lleva `tryable`.
- `public/screens/por-aprobar/index.js` (`prueba()`), con sus estilos en `screen.css`. El resultado vive en memoria y
  se olvida si el borrador cambia.

Límites, dichos: la prueba es de **un mensaje suelto** en una conversación nueva (sin historial ni memoria del cliente);
una respuesta de toda la marca se prueba con el primer curso activo, y una ligada a un curso, con ese curso; y cuando el
asistente consultaría a la IA no se ve el texto final, porque la prueba no la llama.

Probado en `test/por-aprobar-probar.test.mjs` (la usaría, no la usaría, a cuál sustituiría, «Por completar», que nada
queda escrito —estado, revisión, fecha y versiones iguales—, 400, 403 con llave, 404 para una asesora, para otra marca y
para una ya aprobada) y `test/ui/por-aprobar.spec.mjs` (computadora y celular, con la auditoría de diseño); a mano en el
CRM local, también en celular y modo noche. `npm run check` sin errores; servidor 938 de 938 y navegador 131 de 131
(corridas completas).

## «Corregir ahora con IA» (5 dic 2026)

Quinta y última de las cinco ideas, elegida por el dueño. **Publicado en `main` el 5 dic 2026** con su «Sí, publicar»
(commit `fd4fa14`; **sin esquema nuevo**; comprobado sin sesión: `/api/health` ok, `/crm` 200, `/api/por-aprobar` 401, las dos rutas nuevas 401, `/mcp` 401 y la pantalla servida ya trae «Corregir ahora con IA»).
Falta verlo con la IA real: que el dueño lo pruebe con su sesión en una respuesta de verdad.

Qué resuelve: hasta hoy, pedir un cambio era dejar una nota y esperar a que Claude conectado la leyera. Ahora, al
escribir la nota de una **respuesta del conocimiento en borrador**, hay dos caminos:

- **«Guardar la nota»** (lo de siempre): queda para Claude conectado.
- **«Corregir ahora con IA»** (nuevo): la IA del propio CRM (la misma de «Siguiente paso») redacta en ese momento la
  nueva versión siguiendo lo que la persona pidió y la tarjeta la enseña como **«Propuesta de la IA · todavía sin
  guardar»**: el texto nuevo, lo que se pidió, tres botones y debajo «Qué cambiaría» (la misma comparación de «Antes /
  Ahora», con «¿Hizo lo que pediste?»).

Los tres botones de la propuesta:

- **«Usar esta versión»**: el **mismo borrador** se corrige en su lugar (con las reglas de siempre del conocimiento:
  sin precios, con la revisión que la persona vio) y **sigue en borrador esperando su aprobación**. Queda además la nota
  con lo que se pidió y cómo se veía antes, así la tarjeta muestra «Ya cambió» con su «Antes / Ahora», igual que cuando
  corrige Claude conectado (y Claude conectado ve `ya_cambio_despues`, para no corregir dos veces).
- **«Otra versión»**: pide una distinta; la IA recibe la que ya propuso para no repetirla. La anterior deja de valer.
- **«Descartar»**: la quita sin tocar nada.

Lo que NO hace, a propósito:

- **Nunca aprueba ni manda nada a los clientes.** La IA propone; la persona decide dos veces (usar la versión, y
  después aprobar la respuesta).
- **Proponer no guarda nada**: la propuesta vive en la memoria del servidor, a nombre de quien la pidió, media hora
  como mucho, y se usa una sola vez. Si el borrador cambió mientras tanto, ya no vale (409).
- **No inventa**: a la IA se le dice que cambie sólo lo pedido y que no agregue fechas, descuentos, formas de pago,
  enlaces ni promesas, y que conserve la primera línea «Por completar…» si el pedido no trae el dato. Lo que devuelve
  se revisa antes de enseñarlo: si trae un **precio**, viene vacío, es un JSON, quedó igual, demasiado corto o demasiado
  largo, **no se muestra** y se dice por qué.
- **No gasta sin que lo pidan**: sólo llama a la IA cuando la persona toca «Corregir ahora con IA» u «Otra versión».
  Cada propuesta es **una llamada** (hasta 700 tokens de salida, tipo `por-aprobar-fix`) que **cuenta contra el tope
  mensual**; al llegar al tope lo dice y no llama. Tope propio: 10 propuestas por minuto por persona. Una propuesta que
  se rechaza por las reglas de arriba también contó como llamada.
- **Sólo aparece si la IA del CRM está activa** (Claude con su clave). Con el motor simulado el botón no existe y la
  nota es la de siempre.
- **Sólo respuestas del conocimiento.** Plantillas de WhatsApp, difusiones y propuestas siguen con la nota para Claude
  conectado.

Opciones nuevas (dichas antes de construir): el botón «Corregir ahora con IA» en el formulario de la nota y el panel de
la propuesta con sus tres botones. No se quita ninguna: «Guardar la nota» sigue ahí.

Qué recibe la IA: el nombre de la marca, la pregunta, la respuesta en borrador y lo que la persona escribió. No recibe
conversaciones, contactos ni datos de clientes.

Cómo está hecho:

- `server/modules/por-aprobar/ai-fix.mjs`: las piezas puras (`buildSystem`, `buildUser`, `cleanAnswer`, `problemOf`).
- `server/modules/por-aprobar/module.mjs`: `POST /api/por-aprobar/knowledge/:id/fix` con
  `{ note, expectedRevision, again? }` devuelve `{ suggestion: { token, answer, note, revision } }` o
  `{ suggestion: null, detail }`; `POST …/fix/apply` con `{ token }` corrige con `replies.reviseDraft` (lo mismo que usa
  el conector) y deja la nota. La llamada a la IA (`aiProvider.act`) va fuera de cualquier transacción. Sólo personas
  con sesión (una llave o el conector reciben 403), sólo administración y sólo borradores de sus marcas (404). La
  tarjeta lleva `fixable`.
- `public/screens/por-aprobar/index.js` (`propuestaIA`, `corregirConIA`, `usarPropuesta`) y `screen.css`
  (`.pa-propuesta`).

Probado en `test/por-aprobar-ia.test.mjs` (con un Anthropic de mentira: propone sin guardar, lo mal devuelto no se
enseña, «Otra versión», la propuesta es de quien la pidió y de un solo uso, al usarla el borrador pasa a la revisión 2
y sigue en borrador con su nota y su «antes», revisión vieja 409, sin IA no existe, tope mensual) y en
`test/ui/por-aprobar.spec.mjs` (computadora y celular, con la IA simulada en el navegador y auditoría de diseño).
Comprobado a mano en un servidor local con una IA de mentira (computadora, celular y modo noche). 942/942 pruebas del
servidor, 133/133 de navegador y `npm run check` sin errores. **Falta verlo con la
IA real** (en producción responde Claude; el texto real puede tardar unos segundos).

## La bandeja se pone al día sola (7 dic 2026)

**Publicado en `main` el 7 dic 2026** con el «Sí, publicar» del dueño (commit `efc39c6`). Sin esquema, rutas ni
permisos nuevos. Comprobado sin sesión tras el despliegue: `/api/health` ok (esquema `41+52.80d6257c`, el de siempre),
`/crm` 200, `/api/por-aprobar` 401, `POST /mcp` 401 y la pantalla servida es idéntica byte a byte a la del commit.

**El hueco.** Con la bandeja abierta, lo que el asistente dejaba o corregía por el conector no aparecía hasta recargar
la página, y el contador del menú tampoco se movía. Las propuestas, las plantillas, las difusiones y los accesos sí
avisaban en vivo; las **respuestas del conocimiento** (lo más frecuente: 12 de 13 pendientes el día que se midió) y los
**nombres para la constancia** no, porque nacen y cambian en otros módulos que no anuncian nada.

**Cómo se arregló.** Un segundo reloj del módulo, el **vigía** (`watch`, cada 3 s; 300 ms en pruebas), compara una
firma barata por marca: cuántas respuestas en borrador hay, su último cambio y la suma de sus revisiones, y cuántos
nombres de constancia pendientes hay con su último cambio (dos consultas con `GROUP BY`, sin armar tarjetas). Si la
firma de una marca cambió, emite el aviso de siempre `por_aprobar.changed` con sólo el id de la marca, que llega
únicamente a quien puede ver esa marca. La primera pasada tras arrancar sólo toma nota. Así se cubren todas las
puertas de una vez (el conector, Catálogo → Conocimiento, el chat, otra pestaña) sin tocar el motor de respuestas.

**En la pantalla.** Una recarga pedida por un aviso en vivo ya **no repinta si la lista llegó igual**: se compara lo
recibido con lo que se ve (sin la hora del servidor). Eso evita el repintado de más cuando el aviso lo provocó la
propia persona al decidir, y que un aviso sin cambios le mueva el lugar. Si esa recarga falla por la red, la pantalla
se queda como estaba en vez de mostrar el error. El contador del menú se refresca con cualquier aviso, como antes.

**Límites.** Tarda hasta 3 s (no es instantáneo). El aviso no dice qué cambió: la pantalla vuelve a pedir la lista. Los
comprobantes siguen sin entrar en la bandeja, así que el vigía no los mira. Con una nota abierta o una decisión en
curso la pantalla no recarga (regla anterior): lo nuevo aparece con el siguiente aviso o al cerrar la nota y volver.

**Probado.** `test/por-aprobar-en-vivo.test.mjs` (servidor real y dos WebSocket: avisa al proponer, al corregir y al
aprobar; calla si nada cambió; a quien no ve la marca no le llega) y `test/ui/por-aprobar.spec.mjs` («lo que deja el
asistente aparece solo, sin recargar»: la fila nueva aparece, el contador sube, la tarjeta abierta sigue abierta y la
página no se recargó; computadora y celular). Batería completa en la rama (7 dic 2026): 943 de 943 del servidor, 135
de 135 de navegador y `npm run check` sin errores. Antes de publicar se repitieron las 943 del servidor y la revisión
sobre el mismo commit. **Falta verlo con sesión en producción.**

## Contador, aviso y enlace directo

- **Contador en el menú.** Una pantalla puede declarar `nav.badge` en su `screen.json` (una ruta GET propia que
  responde `{total}`); `public/kit/nav-extras.js` pinta el número junto a su botón, lo repone tras cada redibujo del
  menú y lo actualiza cada minuto, al volver a la pestaña y poco después de cualquier aviso en vivo.
- **Campanita.** El reloj del módulo (cada minuto) deja un aviso «Por aprobar · <Marca>: …» a quien puede aprobar
  cuando el asistente deja algo nuevo (últimas 24 h; las respuestas de conocimiento van agrupadas por marca y día).
- **Enlace directo.** `/crm#<pantalla>` abre esa pantalla nueva al entrar (sólo pantallas registradas y del rol de la
  persona; el fragmento no viaja al servidor). `/crm#por-aprobar/<tipo>:<id>` deja abierta esa tarjeta.

## Revisión de seguridad (5 dic 2026)

Una revisión independiente del bloque no halló fugas entre marcas ni forma de que el conector apruebe. Dejó ocho
puntos, todos corregidos con su prueba donde aplica:

1. «Aprobar y mandar a Meta» manda la revisión que la persona leyó (`expectedRevision`, nuevo y opcional en la ruta de
   enviar a aprobación de Plantillas): si el asistente cambió la plantilla mientras tanto, responde 409 y no sale.
2. `pendientes_de_visto_bueno` sólo devuelve las propuestas de la misma llave o conexión (como `listar_propuestas`).
3. La nota la deja quien puede decidir; la cierra su autor, administración o quien puede decidir; se sanea.
4. El contador cuenta con las mismas condiciones y topes que la lista (propuestas «aprobando» incluidas), y una nota no
   se cierra sola mientras su propuesta está «aprobando».
5. La referencia de reintento se valida, se vuelve a mirar dentro de la transacción y no sirve para otra tarjeta.
6. Topes de frecuencia en las lecturas y antes de armar la bandeja al anotar; «quién lo dejó» se busca por la cosa
   (índice `mcp_activity_entity_writes`); el menú pide su número como mucho cada 4 s.
7. El reloj no recorre al equipo por un aviso ya dado; el aviso de conocimiento va por el día (en México) de la última
   escritura del asistente y dice cuántas respuestas hay por aprobar; los nombres van saneados.
8. `forConnector` exige la marca de la llave.

## Dónde está

- `server/modules/por-aprobar/` (`module.mjs`, `repo.mjs`): `GET /api/por-aprobar`, `GET /api/por-aprobar/count`,
  `POST /api/por-aprobar/notes`, `POST /api/por-aprobar/notes/:id/close`,
  `POST /api/por-aprobar/knowledge/:id/try` («Probar antes de aprobar»),
  `POST /api/por-aprobar/knowledge/:id/fix` y `…/fix/apply` («Corregir ahora con IA»; piezas puras en
  `ai-fix.mjs`); reloj de avisos.
- `server/migrations/named/por-aprobar/0001-notes.mjs`: tabla `approval_notes` y el índice
  `mcp_activity_entity_writes` sobre la actividad del conector.
- `server/migrations/named/por-aprobar/0002-note-before.mjs`: columna `approval_notes.before_preview` («Antes /
  Ahora»); `public/screens/por-aprobar/diff.js`: la comparación.
- `server/modules/wa-templates/module.mjs`: `expectedRevision` opcional al enviar una plantilla a aprobación.
- `server/lib/approval-link.mjs`, `server/lib/mcp-approvals.mjs`; una línea en `server/mcp.mjs`,
  `server/lib/mcp-config.mjs` y `server/lib/mcp-proposals.mjs` para el enlace.
- `public/screens/por-aprobar/` (pantalla), `public/kit/nav-extras.js` (contador y enlace directo),
  `server/app/screens.mjs` (valida `nav.badge`).

## Verificación

- `test/por-aprobar.test.mjs`: contenido de la bandeja, alcance por marca y rol, 401/403, contador, notas
  (validación, repetición, reemplazo, cierre), la herramienta del conector con llaves de distinto alcance, decidir por
  la ruta de cada tarjeta, avisos y cierre automático de la nota, y el enlace con `APP_ORIGIN`.
- `test/ui/por-aprobar.spec.mjs` (computadora y celular): enlace directo, contador, nota escapada, nota para Claude,
  aprobar con confirmación y auditoría de diseño.
- Batería completa en la rama (5 dic 2026): 928 de 928 pruebas del servidor, 125 de 125 de navegador y
  `npm run check` sin errores.
- A mano en el CRM local de demostración: lista y tarjeta como la maqueta, aprobar baja el contador, celular.

## Lo que falta

- Probar el enlace que entrega el conector desde la app de Claude normal (las herramientas nuevas se ven al reconectar).

Hecho el 5 dic 2026: el dueño la vio con sesión en producción (contador en 13, igual que el conector), dejó una nota
desde la bandeja y el asistente la leyó con `pendientes_de_visto_bueno` usando la llave real de GlobalVet;
`proponer_conocimiento` devolvió el enlace directo a la tarjeta.
- Siguientes bloques del rumbo «IA primero» (aprobar por lote desde la bandeja, que una tarea programada lea las
  notas): se acuerdan con el dueño.

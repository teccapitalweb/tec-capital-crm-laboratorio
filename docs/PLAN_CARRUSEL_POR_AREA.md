# Menú por áreas y carrusel de cursos

**Estado:** **publicado en `main` el 10 dic 2026** con el «Sí, publícalo» del dueño (commit `32b6645`; Railway en SUCCESS, migración aplicada, `/api/health` ok con el esquema `41+56.08ee2cab`). Migración con nombre `course-areas/0001-areas` (aditiva: tabla `course_areas`). El mismo día se pusieron las áreas de GlobalVet (Mascotas 8, Bovinos y granja 4, Reptiles y exóticos 3, Laboratorio 3; «Laboratorio y diagnóstico» no cabía en 24 letras) y se probó en WhatsApp real: lista de áreas, lista de cursos del área y ficha al tocar el curso, entregadas y leídas. Después, con los dos flyers de reptiles reaprobados, **el carrusel de «Reptiles y exóticos» llegó en WhatsApp real** (Meta lo aceptó, entregado y leído). El arreglo del punto 6 se publicó el mismo día (commit `0151a1a`). Probado con un Meta de mentira; **sin probar contra Meta de verdad** (el carrusel interactivo es nuevo para el CRM).

## Por qué

En la prueba con teléfonos propios del 10 dic 2026, el «Hola» al número de GlobalVet (que atiende toda la marca) recibía la lista de sus 18 cursos de golpe. El dueño preguntó si acompañarla con una imagen o un carrusel; se propuso lo más claro para vender: **primero el área, después sólo los cursos de esa área con su flyer, después la ficha**. Aprobó la maqueta («Sí, maqueta» → «Sí, constrúyelo»).

## Qué hace

1. **Áreas de cursos** (Ventas → Áreas de cursos): una persona de administración escribe el área de cada curso de la marca («Mascotas», «Bovinos y granja»…, hasta 24 letras, el largo de un renglón de lista de WhatsApp). A la derecha, «Así le llega» con la lista de áreas y lo que pasa al tocar cada una (carrusel, lista o ficha directa). El resto del equipo la ve. Avisa si la marca no tiene un número que atienda toda la marca y qué cursos no tienen flyer aprobado.
2. **El saludo pregunta el área.** En un número que atiende toda la marca y con el curso todavía por elegir, si la marca tiene **dos áreas o más** (y no más de nueve), el asistente contesta «¿Qué área te interesa?» como **lista para tocar** de WhatsApp (un renglón por área con cuántos cursos tiene y «Ver todos» al final). El texto que guarda el CRM lleva las mismas opciones numeradas, así que escribir «2» o «mascotas» también funciona. Los cursos sin área van en «Otros cursos», al final. Desde el 10 dic 2026 la lista lleva encabezado («Cursos de GlobalVet») y, si la marca usa emojis, un emoji por área según su nombre (🐶 Mascotas, 🐄 Bovinos y granja, 🦎 Reptiles y exóticos, 🧪 Laboratorio, 📋 Ver todos); cada renglón dice cuántos cursos tiene y los primeros que caben en 72 letras («8 cursos · Dermatología veterinaria, Esterilización quirúrgica y más»). WhatsApp no admite imágenes ni colores en una lista. Las reglas viven en `public/kit/shared/area-menu.js`, que usan el asistente y la vista previa de la pantalla.
3. **Al tocar un área** llegan sus cursos:
   - como **carrusel** (de 2 a 10 tarjetas) si cada curso tiene su flyer aprobado y vigente para WhatsApp: cada tarjeta con el flyer, el nombre, la fecha de inicio y el botón «Ver curso»;
   - como **lista para tocar** si a alguno le falta flyer (Meta exige imagen en todas las tarjetas);
   - con **un solo curso**, ese curso queda elegido y llega su ficha.
   «Ver todos» manda la lista completa de siempre, sin volver a saludar.
4. **«Ver curso»** (o el renglón de un curso) elige ese curso y llega su ficha de siempre (con su flyer, una vez por curso y atención). El botón lleva el id `course:<id>`; el CRM no lo confunde con «ver cursos».
5. **Plan B.** Si Meta rechaza el carrusel (o no acepta subir una de sus imágenes), sale una vez la lista de esos cursos para tocar. Un fallo de red se reintenta como cualquier mensaje.
6. **Volver a tocar un área de una lista anterior** (aunque ya hayan llegado otros mensajes) también vale: se toma la última lista de áreas de esa atención. Sólo cuenta el toque; escribir el nombre del área sin la lista a la vista se lee como siempre. Lo encontró el dueño en WhatsApp real el 10 dic 2026.
7. **Si no entiende** la respuesta al menú de áreas, vuelve a preguntar el área; a la segunda pasa a una persona, como con la lista de cursos. Mostrar los cursos del área cuenta como avance (la cuenta empieza de nuevo).

Sin áreas, o en el laboratorio (sin número real), **nada cambia**: el saludo sigue siendo la lista de todos los cursos.

## Piezas

- `server/lib/course-areas.mjs`: agrupa (`areaGroups`), lee la elección (`pickArea`, `tappedId`), elige el flyer de cada tarjeta (`cardFlyer`: el aprobado y vigente de la edición, nunca uno de demostración en una marca real) y arma lo que sale (`areaMenuInteractive`, `areaInteractive`). Sólo lee.
- `server/replies.mjs`: `route()` lee el renglón o botón tocado y la elección de área; `planOrThrow` arma el menú (intención nueva `choose_area`, fuente `area_choices`) y los cursos del área (fuente `area_pick`); `commit` guarda el interactivo en `messages.interactive`.
- `server/reply-copy.mjs`: `areaQuestion`, `chooseArea`, `areaCourses`, `areaCarousel`, `areaList`.
- `server/whatsapp.mjs` (`outbound`): lee las imágenes de las tarjetas de la biblioteca; si falta alguna, sale la lista.
- `server/connectors.mjs` (`send`): sube cada imagen a Meta y manda `interactive.type = "carousel"` con `quick_reply` por tarjeta (`carouselFits` valida los límites de Meta), con la lista como plan B.
- Módulo `server/modules/course-areas/` (`GET /api/course-areas`, `PUT /api/course-areas/:brandId` con `expectedVersion`; sólo administración guarda) y pantalla `public/screens/areas-de-cursos/`.

## Límites conocidos

- El carrusel ya se vio en WhatsApp real (10 dic 2026). Falta comprobar en un caso real el toque de «Ver curso» de una tarjeta (`button_reply` con el id); si Meta rechaza el carrusel, el plan B manda la lista.
- El paso «¿Qué curso te interesa?» de los **recorridos** todavía pregunta con la lista de todos los cursos; sólo el saludo del asistente usa las áreas.
- El conector todavía no lee ni asigna áreas: se eligen en la pantalla.
- El orden de las áreas es por número de cursos (y después por nombre); no se elige a mano.

## Pruebas

`test/carrusel-por-area.test.mjs` (de punta a punta con un Meta de mentira: menú, carrusel con imágenes subidas, «Ver curso», área de un curso, «Ver todos», no entendió, plan B cuando Meta rechaza y lista cuando falta un flyer) y `test/ui/areas-de-cursos.spec.mjs` (la pantalla en computadora y celular).

## Saludo más cálido y la lista con fechas (10 dic 2026)

El dueño vio en WhatsApp real el saludo «👋 ¡Hola! Soy el asistente de GlobalVet. ¿Qué área te interesa?» y la lista
con nombres de cursos cortados, dijo que «se ve muy seco» y aprobó una maqueta. Sin esquema nuevo; **publicado en `main` el 10 dic 2026** con el «Sí, publícalo» del dueño (commit `b99c735`; Railway en SUCCESS, `/api/health` ok con el esquema `41+57.6c776825`, `/crm` 200, `/mcp` 401; falta verlo en WhatsApp real):

- **Saludo** (`areaGreeting`/`areaQuestion` en `server/reply-copy.mjs`): por su nombre si su perfil lo trae (si no,
  «¡Hola!»), «Qué gusto saludarte», quién lo atiende, cuántos cursos hay y cuándo arranca el próximo (del catálogo:
  `nextStart` en `server/lib/course-areas.mjs`, sólo aperturas por venir; si no hay fecha, no se dice) y «👇 Toca
  *Elegir área* y te enseño sus cursos». El texto que guarda el CRM añade «¿Qué área te interesa?» y las áreas numeradas.
- **Lista** (`public/kit/shared/area-menu.js`): encabezado «🎓 Cursos de …», pie «Escríbeme tu duda cuando quieras»,
  botón «Elegir área», sección «Elige tu área», cada área con «N cursos · el próximo inicia el 14 dic» (si no hay fecha,
  los cursos que caben, como antes) y al final «🎓 Ver los N cursos» · «Todo el catálogo de …». Escribir «los 18
  cursos» también abre todos.
- La vista previa de Ventas → Áreas de cursos enseña el mismo saludo (sin el nombre, que sólo se sabe en el chat).

## Imagen de bienvenida (10 dic 2026)

**publicado en `main` el 10 dic 2026** con el «Sí, publícalo» del dueño (commit `0cff039`; Railway en SUCCESS con ese commit, la migración aplicada, `/api/health` ok con el esquema `41+58.88a2a61e`, `/crm` 200, `/api/course-areas` 401 y la pantalla servida trae la tarjeta; falta que el dueño suba su imagen y verlo en WhatsApp real).

El dueño pidió acompañar el saludo con una imagen promocional («tenemos 18 cursos»), generada por él. WhatsApp no deja poner imagen dentro de una lista (el encabezado de una lista sólo admite texto), así que la imagen sale como **mensaje aparte justo antes** del saludo con la lista de áreas.

- **Dónde se elige:** Ventas → Áreas de cursos, tarjeta «Imagen de bienvenida»: «Sin imagen» y una tarjeta por cada imagen JPG o PNG de la biblioteca de la marca; con un toque queda elegida (se guarda al momento) y ahí mismo se puede subir una nueva. «Así le llega» la enseña sobre el saludo. Sólo administración la cambia; el resto del equipo la ve.
- **Cuándo sale:** sólo en un saludo nuevo con el menú de áreas (no al volver a preguntar el área) y **una vez al día por conversación**: un «Hola» repetido vuelve a dar el menú sin la misma imagen. Sin imagen elegida, nada cambia.
- **Orden:** la imagen se guarda primero y el CRM ya espera su margen tras un archivo (`WA_MEDIA_GAP_MS`) antes de mandar la lista, así llegan en orden. La imagen va sola, sin texto.
- **Qué acepta:** JPG o PNG de hasta 5 MB (lo que WhatsApp acepta como imagen) y de la biblioteca de esa marca; si el archivo deja de servir, no sale.
- **Piezas:** migración con nombre `course-areas/0002-welcome-image` (tabla `course_area_settings`: `brand_id`, `welcome_file_id`, `updated_by`, `updated_at`); `welcomeChoices`, `welcomeFile`, `welcomeSetting` y `welcomeFor` en `server/lib/course-areas.mjs`; `out.welcomeImageFileId` en la rama de áreas de `server/replies.mjs` y el mensaje aparte al guardar la respuesta (referencia `automation:<id>:welcome`); ruta `PUT /api/course-areas/:brandId/welcome-image` (`{fileId | null, expectedVersion}`) y `welcome`/`welcomeChoices` en `GET /api/course-areas`; la tarjeta y la vista previa en `public/screens/areas-de-cursos/`.
- **Pruebas:** `test/carrusel-por-area.test.mjs` (versión vigente, rechaza un PDF, la imagen sale primero y sola, después la lista; no se repite el mismo día; quitarla) y `test/ui/areas-de-cursos.spec.mjs` (subir, ver la vista previa y quitar; computadora y celular).

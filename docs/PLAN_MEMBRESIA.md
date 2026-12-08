# Membresía: la ficha del club de cada marca

**Estado:** **publicado en `main` el 8 dic 2026** con el «Sí, publicar» del dueño (commit `ee6b1f2`; comprobado tras el despliegue: Railway en SUCCESS, la migración aplicada, `/api/health` ok con el esquema `41+54.1785a4a8`, `/crm` 200, `/api/membresia` 401, `/mcp` 401, la pantalla `membresia` en `/screens/index.json` y sin errores al arrancar). Migración con nombre `membresia/0001-brand-membership`. Módulo `server/modules/membresia/`, pantalla `public/screens/membresia/`. Servidor 964 de 964, navegador 139 de 139 y `npm run check` sin errores. **Nace apagada y vacía en todas las marcas:** mientras nadie la llene y la encienda, el asistente contesta exactamente igual que antes.

## Por qué

Casi todas las consultoras tienen, además de sus cursos en vivo, un **club o membresía** (plataforma con cursos grabados). El 8 dic 2026 el dueño pidió que el asistente la ofrezca como una promoción más («si te interesa, tenemos esta plataforma con ciertos cursos»), primero sólo como análisis; con el inventario hecho aprobó la propuesta («Sí, constrúyela»).

No cabe como conocimiento aprobado: ahí no se permiten precios, y la membresía sin precio no sirve. Tampoco conviene copiar el precio de una página: en el inventario una misma marca tenía tres cifras distintas publicadas. Por eso es una **ficha que llena una persona**, con su propio interruptor.

## Qué hace

Pantalla **Ventas → Membresía**. Se elige la marca (cada una con su estado: Encendida, Apagada o Sin llenar) y se llena su ficha:

- **Nombre** de la membresía y **enlace** donde se ve (los dos obligatorios para encenderla).
- **En una frase**, qué es.
- **Precio** al mes y al año (opcionales).
- **Qué incluye**, hasta seis renglones.
- **Descuento en cursos en vivo** para quien tiene la membresía (0 a 90 %).
- **Prueba o registro gratis**, si lo hay.
- El **interruptor** «El asistente la menciona».

A la derecha, **«Así lo dice el asistente»**: el texto exacto, armado por el servidor con el tono y los emojis de la marca, para cada momento; cambia mientras se escribe y no guarda nada hasta tocar «Guardar». Debajo, cuándo la menciona, cuándo no, y cuántas veces la mencionó en los últimos 30 días.

Administración escribe; el resto del equipo la ve sin poder cambiarla.

## Cuándo la menciona y cuándo no

Una sola vez por conversación, pegada al final de la respuesta de siempre, en estos momentos:

| Momento | Ejemplo de lo que escribe la persona |
| --- | --- |
| Dice que lo va a pensar | «Lo voy a pensar» |
| Dice que está caro | «Está muy caro» |
| No puede a esa hora | «No puedo a esa hora, trabajo de noche» |
| Pregunta por las grabaciones | «¿Queda grabado?» |
| Pregunta por otros cursos | «¿Qué otros cursos tienen?» |
| Ya compró y da las gracias | «Muchas gracias» con un pedido pagado o en revisión |

Nunca la menciona:

- en el saludo, el precio, el temario, las fechas ni la inscripción (no se distrae a quien va a comprar);
- cuando la respuesta termina en una pregunta (se espera lo que conteste);
- cuando la conversación pasa a una persona, cuando se arma un pedido, cuando el asistente no supo contestar o cuando la respuesta la redacta la IA;
- cuando el mensaje cambió de curso o el asistente ofrece la lista para elegir uno (en un número que atiende toda la marca, la lista de cursos es para elegir, no para vender otra cosa);
- por segunda vez en la misma conversación;
- como envío masivo: no existe ningún envío de la membresía, sólo acompaña una respuesta que ya iba a salir.

## De dónde salen los datos

Sólo de la ficha (`brand_memberships`, una fila por marca). El asistente no lee ninguna página ni la plataforma del club. Un renglón vacío no sale: sin precio no se dice precio, sin descuento no se dice descuento.

La cuenta de menciones y el «una sola vez» se leen de `reply_log`: la respuesta que la lleva guarda la fuente `{ "type": "membership", "moment": …, "revision": … }`. Sólo cuenta lo que de verdad se le envió a la persona: una sugerencia sin enviar no la gasta, y si una persona del equipo ya mandó un mensaje con el enlace de la membresía (por ejemplo, en nivel «Sugerir»), el asistente ya no la repite.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Tabla de la ficha | `server/migrations/named/membresia/0001-brand-membership.mjs` (registrada en `registry.mjs`) |
| Lectura, validación y momentos (`membershipOf`, `cleanMembership`, `membershipMoment`, `endsAsking`, `membershipMentioned`) | `server/lib/membership.mjs` |
| El texto que recibe la persona (`membership`) | `server/reply-copy.mjs` |
| El enganche en el motor (al final de `planOrThrow`) | `server/replies.mjs` |
| «No puedo a esa hora» como objeción de tiempo | `server/lib/sales-replies.mjs` (`TIME_OBJECTION`) |
| Rutas `GET /api/membresia`, `PUT /api/membresia/:brandId`, `POST /api/membresia/preview` | `server/modules/membresia/module.mjs` |
| Pantalla | `public/screens/membresia/{screen.json,index.js,screen.css}` |
| Pruebas | `test/membresia.test.mjs` (puras y servidor de punta a punta), `test/ui/membresia.spec.mjs` (computadora y celular, con auditoría de diseño), `test/real-mode.test.mjs` (el texto sin palabras de laboratorio), `test/sales-replies.test.mjs` (las frases nuevas) |

## Reglas y cuidados

- **Alcance por marca:** cada quien ve sólo las fichas de sus marcas; guardar la de otra marca responde 404. Escribir es sólo de administración (403 para el resto, 401 sin sesión).
- **Bloqueo optimista:** se guarda con `expectedRevision`; un cambio ajeno responde 409 y pide recargar.
- **El enlace** debe ser `https` a un sitio público: se rechazan usuario y contraseña en la dirección, direcciones numéricas y `localhost`.
- **No se enciende a medias:** sin nombre y enlace responde 400 y dice qué falta.
- **Sin palabras de laboratorio:** la ficha rechaza «simulado», «de prueba» y similares, y el texto pasa por el mismo filtro del modo real.
- Apagarla **conserva la ficha**; sólo deja de mencionarse.
- En el simulador de respuestas (`/api/replies/test`) se ve la mención siempre que toque, sin gastar el «una sola vez» de nadie.
- Queda en el registro de auditoría quién guardó y quién encendió.

## Límites conocidos

- El **descuento para socios sólo se dice**: el CRM no sabe quién tiene membresía ni lo aplica al cobrar. Lo aplica una persona.
- No hay mensaje aparte después de la compra: la mención «ya compró» sale cuando la persona escribe (da las gracias), no por iniciativa del CRM.
- En un número que atiende **toda la marca**, la pregunta por «otros cursos» no la lleva (ahí se ofrece la lista para elegir curso).
- El conector de Claude todavía no lee ni llena la ficha: se llena en la pantalla.
- Escribir es de administración; no hay un permiso propio en el catálogo de Roles.
- El precio es el que la persona escribió: si el club lo cambia, hay que cambiarlo aquí.
- Probado con el motor de pruebas y el Meta de mentira; **sin probar en WhatsApp real**.

## Pendiente del dueño

- El precio real del club de GlobalVet (al mes y al año) y si sigue el descuento en cursos en vivo, para llenar la primera ficha. No se carga ningún precio copiado de una página.

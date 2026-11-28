# Toda la pantalla: el marco sin tarjetas flotantes

**Estado:** **publicado en `main` el 28 nov 2026** (commits `fd33ed1` y `7b2d438`; comprobado sin sesión: `/api/health` ok, `/crm` 200, la hoja servida trae la sección 16). Sólo interfaz (sección 16 de `public/tinta-vistas.css`); sin esquema, rutas ni cambios de marcado. Ninguna opción cambia.

## Por qué

El 28 nov 2026, tras publicar «Más aire», el dueño mandó recortes del CRM en producción: el menú lateral como tarjeta flotante con margen, la franja de pestañas de canal con cuatro píldoras gigantes y un hueco en el borde derecho. Pidió que «realmente ocupe toda la pantalla», aunque se pierda un poco de estética. Maqueta Antes/Después aprobada el mismo día.

## Qué cambia (computadora y tableta, desde 681 px)

- **El marco llega a los bordes.** Se va el margen de 14 px alrededor del menú y su esquina redondeada; la lista de conversaciones y el chat pierden la tarjeta blanca con esquinas y el hueco entre ellos: ahora son tres paneles separados por una línea fina (`--line`), a todo lo ancho y alto.
- **Las pestañas de canal se encogen.** De cuatro píldoras de 52 px a todo lo ancho, a un selector en una línea (40 px de alto, texto normal, distintivo de canal de 26 px, contador al lado). Mismos colores por canal y la activa en tinta.
- **Menú y lista más angostos.** El menú pasa de 252 a 220 px (200 hasta 1100 px de ancho; 84 plegado, como antes) y la lista de 330 a 340 px fijos sin márgenes, así que el chat gana el resto.
- **Barra superior más baja** (52 px) y las páginas de contenido (`.content-page`, `.k-page`) con 22 px de margen en vez de 30.
- **Celular (hasta 680 px): sin cambios**; ya iba a pantalla completa.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Marco, pestañas de canal, lista y chat a los bordes | `public/tinta-vistas.css`, sección 16 |
| Pruebas | las de siempre del chat y del marco (`test/ui/atencion.spec.mjs`, `test/ui/vistas.spec.mjs`), sin cambios: las pestañas siguen con su contador y la activa en tinta |

## Límites conocidos

- Las pantallas que traen su propio marco interior (por ejemplo las del kit con `k-card`) conservan sus tarjetas por dentro; aquí sólo cambia el marco exterior.
- El menú claro y el oscuro se ven igual de pegados al borde; si el dueño prefiere una línea de separación en el menú oscuro, es una regla.

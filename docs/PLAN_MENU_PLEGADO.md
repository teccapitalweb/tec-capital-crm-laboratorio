# Menú plegado a iconos (pulido)

Pendiente anotado por el dueño el 30 nov 2026: el menú lateral en modo sólo‑iconos
(`tc-menu-compact`) tenía «unos detallitos» visuales por pulir. Maqueta Antes/Después
aprobada; sólo interfaz (CSS), ninguna opción cambia. **Publicado en `main` el 1 dic 2026**
(commit `8710bd3`; comprobado sin sesión: `/api/health` ok, `/crm` 200, `/mcp` 401, el
paquete servido `estilos.*.css` trae la regla que muestra todos los iconos y el separador
de 44 × 1 px).

## Qué estaba mal (Antes)

Con los grupos plegados, en modo iconos sólo se veían los iconos de un grupo y debajo
una **pila de rayitas sueltas**: los títulos de los grupos colapsados, cada uno con su
guion (`::after` de 18 × 3 px) y sin iconos debajo. Además el elemento seleccionado se
pintaba como una **píldora ancha** que se salía del cuadro del icono.

## Qué cambió (Después)

Sólo CSS, en la sección 14 de `public/tinta-vistas.css`, dentro del bloque
`@media (min-width: 851px)` del modo compacto:

- **Se ven todos los iconos.** En modo iconos los grupos no se pliegan: se anula el
  ocultamiento de `polish.css` (`.nav-group.collapsed > button:not(.nav-group-title){display:none}`)
  con una regla de mayor especificidad (`.workspace.menu-compact …`). Así, con un toque
  se llega a cualquier pantalla y **no se pierde ninguna opción** (regla del dueño).
- **Separadores finos y parejos.** El título de cada grupo pasa de una rayita corta
  (18 × 3 px) a una **línea de 44 × 1 px** entre iconos. El primer grupo (Atención) no
  lleva separador arriba: su título se oculta para no dibujar una línea pegada al logo.
- **El seleccionado es un cuadro redondeado prolijo.** Cada icono es un **cuadro de
  44 × 44 px** centrado (`border-radius: 13px`, `padding: 0`, `margin: 0 auto`); el
  activo llena ese cuadro en lima (oscuro) o tinta (claro), sin salirse.

La insignia de contador (`ops-counter`) y la zona de abajo (Cliente/Equipo, tema,
plegar, avatar) se conservan.

## Comprobación

- `npm run check`: 0 errores.
- `test/ui/tinta.spec.mjs` y `test/ui/atencion.spec.mjs`: 11/11 (computadora y celular,
  con la auditoría de los dos temas).
- A mano en un servidor local (`tc-menu-compact=1`): todos los grupos a la vista con
  separadores finos y el seleccionado como cuadro lima (oscuro) y cuadro tinta (claro);
  el riel hace scroll cuando hay muchos grupos.

Archivos: sólo `public/tinta-vistas.css` (sección 14). No toca `app.js`, `polish.css`
ni ningún esquema. La experiencia del cliente no cambia.

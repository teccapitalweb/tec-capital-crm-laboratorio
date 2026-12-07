# Relevo del 7 de diciembre de 2026

Para quien continúe el trabajo desde **otra instalación** (otra computadora u otro sistema operativo) sin la sesión
anterior. Léelo completo antes de tocar nada. El repositorio es público: aquí no hay llaves, accesos ni datos de
personas, y no deben añadirse.

## En una línea

Producción está sana y al día en `main`. Hay **un bloque terminado y sin publicar** en la rama
`feat/conexion-empresa` (la conexión de empresa del conector). Lo único que le falta es el **«Sí, publicar»** del dueño.

## Qué hay en producción

- Rama `main`, commit `55b9bc2`, esquema `41+53.b41c6bbd`. Railway despliega `main` solo.
- Publicado el 7 dic 2026:
  - «Por aprobar» se pone al día sola (`efc39c6`; [PLAN_POR_APROBAR.md](PLAN_POR_APROBAR.md)).
  - Puerta única de envíos (`d8a920d`, migración `send-gate/0001-gate`;
    [PLAN_PUERTA_DE_ENVIOS.md](PLAN_PUERTA_DE_ENVIOS.md)).
- Comprobar sin sesión, antes y después de cualquier publicación:
  `https://crm-laboratorio-production.up.railway.app/api/health` (dice el esquema), `/crm` responde 200, y
  `POST /mcp` sin llave responde 401.

## Lo que está a medias: bloque 3, «Conexión de empresa y qué cambió hoy»

- **Rama:** `feat/conexion-empresa`, subida a GitHub. Sale de `main` (`55b9bc2`), así que publicarla es un avance
  directo, sin mezclar nada.
- **Qué hace y qué garantiza:** [PLAN_CONEXION_EMPRESA.md](PLAN_CONEXION_EMPRESA.md). En corto: un permiso nuevo
  (`company_read`, «EMPRESA: leer TODAS mis marcas») con el que una conexión del conector, que sigue siendo de una
  marca, además **consulta** las otras marcas de quien la creó: `marca` en 31 herramientas de consulta,
  `marcas_de_la_empresa`, `que_cambio_hoy`, `lanzamientos_de_la_semana` y `listar_conversaciones` por fecha. Nada que
  modifique cruza marcas.
- **Sin esquema nuevo y sin pantalla nueva.** Lo único visible es una casilla más de permiso al crear una llave
  (Operación → Sistema → API) y en la página de permiso de la conexión con un clic.
- **Verificado el 7 dic 2026 en la rama:** `npm run check` sin errores, 949 de 949 pruebas del servidor y 135 de
  135 de navegador (`npm run test:ui`). Una revisión de seguridad independiente dejó ocho puntos, todos corregidos con su
  prueba (lista en el plan).
- **No verificado:** el uso con una conexión real en producción (no se puede hasta publicar).

### Para retomarlo

```sh
git clone https://github.com/teccapitalweb/tec-capital-crm-laboratorio.git
cd tec-capital-crm-laboratorio
git switch feat/conexion-empresa
npm ci --ignore-scripts
npm run check
npm test
npx playwright install chromium   # sólo la primera vez en una instalación nueva
npm run test:ui
```

Con Node.js 24. Las pruebas no necesitan `.env` ni llaves.

### Para publicarlo (sólo cuando el dueño escriba «Sí, publicar»)

1. `git fetch origin` y comprobar que `main` no se movió: `git merge-base --is-ancestor origin/main HEAD` debe
   terminar sin error. Si se movió, trae `main` a la rama, vuelve a correr todo y pregunta antes de seguir.
2. `git push origin feat/conexion-empresa:main` (avance directo; nunca con `--force`).
3. Esperar el despliegue y comprobar sin sesión: `/api/health` sigue en el esquema `41+53.b41c6bbd` (este bloque no lo
   cambia), `/crm` 200, `POST /mcp` 401.
4. Marcar el bloque como publicado, con el commit, en [PLAN_CONEXION_EMPRESA.md](PLAN_CONEXION_EMPRESA.md),
   [ESTADO_ACTUAL.md](ESTADO_ACTUAL.md), [PLAN_MCP_CLAUDE.md](PLAN_MCP_CLAUDE.md) y `CLAUDE.md` (índice 4I y la nota de
   «Lo siguiente»), y subir ese cambio de documentos.
5. Para **usarlo**: las conexiones que existen no tienen el permiso. El dueño crea una llave nueva en Operación →
   Sistema → API marcando «EMPRESA: leer TODAS mis marcas» junto con los permisos de consulta (aperturas, cifras,
   conversaciones…) y la da de alta en Claude. Primera prueba: `marcas_de_la_empresa`, `que_cambio_hoy` y
   `lanzamientos_de_la_semana`. La llave caduca a los 180 días.

## Trabajo de otras sesiones que NO está en ninguna rama

Dos carpetas tenían cambios sin guardar que no son de este bloque. No se tocaron ni se subieron a este repositorio
(no se sabe si están terminados); quedaron copiados como parche en el **respaldo privado** (carpeta
`trabajo-sin-guardar/`, cada una con su `LEEME.txt`):

| Rama | Tema | Estado |
| --- | --- | --- |
| `fix/ausencias-lenguaje-natural` | El asistente entiende avisos de ausencia en lenguaje natural (`PLAN_LENGUAJE_ASISTENCIA.md` y una auditoría de contexto de GlobalVet, ambos sólo en el parche) | A medias; revisar con el dueño antes de aplicarlo |
| `feat/qa-contexto-conversacion` | Piloto local del carrusel por WhatsApp (relevo propio dentro del parche) | A medias; nunca se publicó |

Antes de aplicar cualquiera de los dos: leer su `LEEME.txt`, aplicar el parche sobre el commit base que indica,
correr las pruebas y contarle al dueño qué trae.

## Dónde está lo que no es código

Nada de esto vive en este repositorio (es público):

- **Respaldo privado** del dueño en GitHub (`crm-laboratorio-respaldo-privado`, de la misma cuenta): la memoria de
  Claude del proyecto, la voz del resumen hablado, los datos de análisis (`data/`), el trabajo a medias y las guías
  `RESTAURAR.md` (paso a paso en una instalación nueva), `COMO_TRABAJAMOS.md` (cómo trabaja el dueño) e
  `INVENTARIO.md`. El guion `restaurar.ps1` devuelve cada cosa a su lugar. **Empieza por `RESTAURAR.md`.**
- **Llaves y accesos:** no están en ningún repositorio. Si el dueño no trae su copia local, se crean llaves nuevas del
  conector en Operación → Sistema → API y se revocan las viejas.
- La memoria de Claude se guarda en una carpeta cuyo nombre sale de la ruta del proyecto: si cambia el usuario o la
  carpeta, `restaurar.ps1` calcula la nueva.

## Reglas que no cambian

Están completas en `CLAUDE.md`; las que más importan al retomar:

- **Publicar sólo con el «Sí, publicar» del dueño**, cada vez. Un elogio o un «súbelo» a GitHub no es permiso para
  cambiar producción.
- **Maqueta antes** de cualquier cambio visible, y no se pierde ni se inventa ninguna opción.
- Lo nuevo va en `server/modules/`, `server/lib/` y `public/screens/`; migraciones sólo con nombre y aditivas; las
  pruebas no afirman un número de esquema.
- En Meta, máximo cuidado y de a poco: nada que arriesgue el número.
- De los chats reales nunca se copian nombres ni teléfonos, ni al chat ni al repositorio.
- El dueño habla español, lee poco y dicta: respuestas cortas, claras, con qué cambió, qué se comprobó y qué falta; y
  un resumen hablado al terminar (está en el respaldo privado).

## Lo que sigue

Rumbo «IA y conector primero» (el dueño pide las cosas a Claude y sólo aprueba en un lugar). Bloques 1 y 2 publicados,
3 construido. Siguen, en este orden salvo que el dueño diga otra cosa:

4. **Neuronas:** la ficha completa del curso para la IA (docente, sesiones dadas y pendientes, modalidad, temario,
   cupo, promoción, tono), respuestas de la IA con botones y flyer, y el método de ventas del equipo como habilidades.
5. **Gasto:** tope por marca, caché, modelo económico para lo simple, guardar resultados y no pagar borradores que se
   descartan.
6. **Aprender solo:** rutina semanal que deja todo en «Por aprobar» y una base común de respuestas para las marcas.
7. **Menú de 34 a 9 entradas:** lo manual resguardado en pestañas, sin perder opciones (la maqueta ya se mostró).

Pendientes sueltos: una tarjeta de la puerta de envíos en la pantalla de salud del número (con maqueta primero);
«Difusiones: interruptor y ajustes en su propia pantalla»; la prueba de `resumen-diario` que falla si corre a las 23 h
de Ciudad de México.

Pendientes del dueño: ver «Por aprobar» actualizarse sola con su sesión en producción; probar «Corregir ahora con IA»;
decidir si GlobalVet acepta pago directo con tarjeta; la puerta de envíos sigue sin probarse contra Meta de verdad (el
primer bloqueo real y la primera baja hecha desde un WhatsApp).

# Empezar en limpio

**Estado:** **publicado en `main` el 7 dic 2026** (commit `d172425`, con el «Sí, publicar» del dueño; comprobado sin sesión: `/api/health` ok con el esquema `41+53.b41c6bbd` de siempre, `/crm` 200, `/api/limpieza` 401, `/mcp` 401 y la pantalla `limpieza` en `/screens/index.json`). Sin esquema nuevo.

## Para qué

El dueño lo pidió así: dejar una marca «como si apenas vamos a abrir», sin los registros falsos de las pruebas, conservando sólo los números reales (o sólo el suyo). Hasta hoy no había forma: ni una pantalla ni el conector borran contactos, conversaciones o pedidos.

Pantalla **Ajustes → Empezar en limpio** (sólo administración). Borra los contactos de prueba de **una marca** con todo lo suyo y conserva a los que la persona elige. **No toca** el catálogo (cursos, aperturas, horarios, imágenes), el conocimiento, los recorridos, las plantillas, las secuencias, los ajustes, el equipo ni las otras marcas.

## Cómo se usa

1. **Elegir la marca** (si hay más de una).
2. **¿A quién conservas?** Una fila por contacto, con de dónde vino (WhatsApp real, simulador, chat de prueba, equipo probando, sin chat), los últimos cuatro dígitos de su teléfono, si pidió no recibir promociones y cuántos chats, mensajes, pedidos e inscripciones tiene. Cada contacto, la primera vez que aparece, viene marcado si escribió desde un WhatsApp real (tiene identidad de WhatsApp, con o sin teléfono, o un chat por un número real). Atajos: «Sólo WhatsApp real», «A nadie», «A todos».
3. **Ver qué se borra.** El servidor **ejecuta la limpieza dentro de una transacción y la deshace**: la cuenta que se enseña es exacta (contactos, conversaciones, mensajes, archivos, pedidos, inscripciones, intereses, perfiles de cliente y «otros registros ligados», con el detalle por tabla plegado), **con el nombre de cada contacto que se va**, más los lugares que vuelven a cada apertura. Si mientras tanto llegó alguien que todavía no aparecía en la lista, la pantalla vuelve a la lista y lo avisa: nadie se borra sin haber sido visto.
4. **Confirmar** escribiendo el nombre de la marca. Si la marca **puede tener clientes de verdad** (modo real encendido, un número real de WhatsApp conectado o chats que llegaron por él) hay que marcar además «Sé que … ya atiende clientes reales».
5. **Borrar definitivamente.** Antes se guarda una copia completa de la base; al terminar la pantalla dice qué se borró y dónde quedó la copia.

## Cuidados

- **Sólo administración y sólo con sesión.** Las rutas viven en `/api/limpieza`: una llave de la API o el conector (MCP) nunca llegan ahí. Alcance por marca con `requireBrand`.
- **No corre mientras algo escribe en la marca:** una demostración o una jornada simulada en marcha, una difusión saliendo o una importación de contactos a medias. Hay que esperar o terminarla.
- **Clientes de verdad:** no se prohíbe (GlobalVet ya tiene el modo real encendido y es la marca que el dueño quiere limpiar), pero se avisa en la lista y el servidor exige `acknowledgeReal: true` además del nombre.
- **Bajas:** quien pidió no recibir promociones lo dice en su fila y en la revisión. Si se borra, esa baja deja de estar anotada en el CRM (la que la persona fijó en su propio WhatsApp sigue valiendo en la puerta de envíos, que no se toca).
- **Vista previa con sello.** Borrar exige el sello (`previewToken`) de la vista previa que la persona vio. Si entró un mensaje o cambió algo entre medias, el servidor responde `stale_preview` y hay que volver a revisar. Nada se borra «a ciegas».
- **Copia antes de borrar.** `VACUUM INTO backups/limpieza-<fecha>/laboratorio.sqlite`, con comprobación de integridad y `manifest.json`; si la copia falla, no se borra nada. Los archivos de los mensajes borrados **se mueven** de `uploads/` a `backups/limpieza-<fecha>/uploads/`. Cada copia se guarda **al menos 14 días**; pasado ese plazo quedan las tres más recientes (así limpiar varias marcas el mismo día no se lleva la copia de la primera). Siguen en el mismo volumen (igual que los respaldos automáticos): vigilar el espacio.
- **Lo de otra marca no se toca.** Un cliente que también tiene chat en otra marca conserva su perfil y ese chat; sólo se va lo de la marca limpiada. Un perfil de cliente se borra únicamente cuando ya no le queda nada en ninguna marca; las cuentas del equipo nunca.
- **Los lugares vuelven.** Una inscripción borrada devuelve su lugar a la apertura (sin pasar del cupo) y deja un evento «limpieza» en el historial de cupo.
- **Queda registro:** `audit` (`limpieza.apply`) y el manifiesto de la copia. No se tocan la bitácora (`audit`), la actividad del conector, las solicitudes de la API ni el registro de la puerta de envíos.
- **Si algo falla después de borrar** (mover archivos, anotar la copia), la limpieza ya hecha no se convierte en error: el registro en `audit` se escribe primero.
- **Tope:** 30 vistas previas por minuto y 10 intentos de borrar cada 10 minutos por persona; hasta 20 000 contactos conservados.

## Cómo está hecho

- **Motor** `server/lib/purge.mjs` (`createPurge`). Parte de los contactos de la marca que no se conservan y de las conversaciones de la marca cuyo cliente no es el de un contacto conservado, y sigue las llaves foráneas hacia abajo hasta cerrar el conjunto. Cada llave que apunta a algo borrable está **clasificada a mano** en una de cuatro listas: `CASCADE` (la fila hija se va), `NULLIFY` (se queda y pierde la referencia), `USER_OWNED` y `PERSON_OWNED` (lo que es del perfil y se va con él). Si aparece una llave sin clasificar (por ejemplo, una tabla nueva), **la limpieza se niega** (`purge_unclassified`) en lugar de adivinar.
- **Guardas** dentro de la transacción, antes de borrar: ninguna fila marcada es de otra marca ni de un contacto conservado, y la conversación de toda fila marcada se borra también (ni una conservada ni una de otra marca) (`purge_crossed`); después, `PRAGMA foreign_key_check` no puede traer nada nuevo (`purge_incomplete`). Cualquiera de las dos deshace todo.
- **Columnas sueltas** (sin llave foránea) que guardan ids borrados se limpian aparte: historial de atributos y de consentimiento del contacto, filas de importación, fusiones, eventos de dominio de esas entidades (y de las personas que se van) con sus entregas, y los avisos del equipo sin conversación que nombran algo borrado. La cuenta guardada de las listas (`audiences.member_count`) se recalcula.
- **Módulo** `server/modules/limpieza/` (`module.mjs`, `repo.mjs`): `GET /api/limpieza?brand=`, `POST /api/limpieza/preview`, `POST /api/limpieza/apply`.
- **Pantalla** `public/screens/limpieza/` (Tinta; computadora, celular y noche por tokens).
- **Pruebas:** `test/limpieza.test.mjs` (el candado: toda llave hacia algo borrable está clasificada; y de punta a punta en un servidor con personas inventadas: permisos, vista previa que no cambia nada, nombre y sello, lo que se conserva, la otra marca intacta, lugares devueltos, archivo movido, copia, ninguna llave rota, y la casilla del modo real) y `test/ui/limpieza.spec.mjs` (computadora y celular con la auditoría de diseño; **nunca borra**, porque las pruebas de navegador comparten una sola base).

## Al añadir una tabla nueva

Si una migración nueva crea una tabla con llave foránea hacia contactos, conversaciones, mensajes, pedidos o cualquier otra tabla que la limpieza borra, la prueba del candado falla y dice cuál: hay que añadir esa llave a `CASCADE` o `NULLIFY` en `server/lib/purge.mjs` (o a `USER_OWNED` / `PERSON_OWNED` si es del perfil).

## Recuperar algo borrado

No hay botón de deshacer. La copia `backups/limpieza-<fecha>/` trae la base completa de un instante antes y los archivos movidos. Para rescatar algo se abre esa copia **en un entorno aislado** (ver «Respaldos y recuperación» en [OPERACION_Y_PRUEBAS.md](OPERACION_Y_PRUEBAS.md)); restaurarla encima de producción pierde todo lo posterior a la limpieza y es una decisión del dueño.

## Revisión independiente (7 dic 2026)

Antes de pedir la publicación, otra sesión revisó el motor, el módulo y la pantalla con sondas sobre bases temporales. **El motor aguantó:** no halló forma de borrar filas de otra marca, de un contacto conservado ni del equipo; la vista previa no cambia nada y el sello coincide con lo que se aplica. Lo que sí halló, todo corregido con su prueba: clientes de WhatsApp real sin teléfono conocido se tomaban por chats de prueba (ya no: cuenta la identidad de WhatsApp o el chat por un número real); un contacto que llegaba mientras se revisaba quedaba «se borra» sin haberse visto (ahora se propone a cada contacto por separado, la revisión nombra a quién se va y la pantalla regresa si hay alguien no visto); las copias se rotaban entre todas las marcas (ahora, 14 días como mínimo); la cuenta de las listas quedaba vieja; dos limpiezas en el mismo segundo chocaban; un fallo después de borrar dejaba la limpieza sin registro; la casilla sólo miraba el interruptor del modo real; y sólo las simulaciones frenaban la limpieza.

## Límites conocidos

- **Quedan a propósito:** la bitácora (`audit`), la actividad del conector, el registro de la puerta de envíos, los archivos CSV de importaciones anteriores y la bandeja de avisos de Meta (`webhook_inbox`, que se borra sola a los 30 días) pueden conservar datos de contactos borrados.
- **Comisiones:** si se borra una venta cuya comisión ya se liquidó, el total de esa liquidación deja de cuadrar con sus partidas. Con datos de prueba no importa; en una marca con ventas reales, conservar a esos contactos.
- **Difusiones:** el conteo de «enviados hoy» de la marca baja al borrar destinatarios, así que el tope diario queda más holgado durante 24 horas.
- **Tamaño:** la limpieza trabaja de forma síncrona (ensayo, comprobación y borrado, más la copia). Pensada para marcas con pocos contactos antes de abrir; no se midió con miles.
- Un cliente borrado que tenga el chat abierto conserva su conexión hasta recargar; ya no puede hacer nada con ella.

## Fuera a propósito

- Borrar un solo contacto desde su ficha, o borrar por el conector.
- Limpiar varias marcas de una vez.
- Tocar el catálogo o los contenidos (eso se edita en sus pantallas).

## Primer uso real

**Usada en producción el 7 dic 2026** por el dueño con su sesión, en GlobalVet: se fueron 17 contactos de prueba (25 conversaciones, 168 mensajes, 6 pedidos, 1 inscripción) y se conservaron los 5 de WhatsApp real; comprobado después por el conector (5 contactos, 6 conversaciones, 6 pedidos; 18 cursos, 18 aperturas, 67 respuestas aprobadas y los recorridos intactos) y `/api/health` ok.

## Falta

- Las demás marcas, cuando el dueño quiera: la corre **él** con su sesión, eligiendo a quién conserva. El asistente no la ejecuta en producción.

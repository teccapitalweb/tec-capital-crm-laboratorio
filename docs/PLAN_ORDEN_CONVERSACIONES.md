# Conversaciones: distribución adaptable

Estado: corrección del 2 dic 2026, rama `fix/conversaciones-distribucion`. Publicación autorizada por el dueño; verificar el despliegue de este commit antes de atribuirlo a producción.

Problema observado: el encabezado recortaba chips con `overflow: hidden`, y a partir de 1500 px el estado de atención competía por ancho con las herramientas. El desplazamiento horizontal de las herramientas tenía la barra oculta. En celular las filas explícitas de la rejilla no coincidían con las áreas del chat abierto.

Antes de implementar se creó y renderizó una maqueta HTML local con datos ficticios, fuera del repositorio. Se conserva Tinta: tipografía, tokens, píldoras, colores y comportamiento de las acciones.

## Inventario conservado

- Lista: búsqueda, canales, filtros Todas/Pendientes/Mías/Cerradas y Qué toca ahora.
- Encabezado: persona, canal, búsqueda, ficha, estado Abierta/Pendiente/Resolver.
- Contexto: curso/edición, etapa, resumen, ventana de WhatsApp, anuncio si existe y Ver más.
- Atención: estado de automatización, asesor, Tomar chat/Reactivar reglas y cerrar.
- Materiales: Flyer, Temario, Precio, Fechas, Biblioteca, Respuestas, Cobrar, Más; Equipo, Etiquetas, Recordarme y Mi firma al desplegar.
- Compositor: adjuntar, ampliar, programar, agendar cita y enviar. Franjas de pagos, citas y materiales conservadas.

## Cambio

Sólo CSS en `public/tinta-vistas.css`: atención en su propia fila; herramientas con salto de línea; chips sin recorte; lista de 280 a 340 px en escritorio; celular con filas explícitas correctas y herramientas en cuatro columnas. No cambia rutas, lógica, textos comerciales ni estado de conversaciones.

La maqueta es orientativa: la implementación conserva las etiquetas y todos los controles originales, sin añadir acciones ficticias.

## Verificación

Antes de publicar: 884/884 pruebas del servidor, 121/121 de navegador y `npm run check` correctos (48 avisos de lint preexistentes, cero errores). La suite de navegador incluye escritorio y celular, temas, materiales, respuesta citada y todas las pantallas del equipo.

`test/ui/atencion.spec.mjs` conserva las pruebas existentes de acciones, paleta y visibilidad, y añade medidas a 1920, 1536, 1280, 1024, 390 y 375 px: cero desbordamiento horizontal, fila de atención independiente, Ver más y Enviar dentro de la ventana. Capturas generadas con datos locales ficticios. Los proveedores externos permanecen desactivados en las pruebas.

El dueño autorizó esta publicación con «si publicar». Sin cambios de esquema, pagos ni conexiones externas.

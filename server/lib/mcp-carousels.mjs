import { createRouteCaller } from './mcp-call.mjs';
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = { type: 'string' };
const card = obj({ courseId: str, editionId: str }, ['courseId', 'editionId']);
const fields = {
  titulo: { type: 'string', maxLength: 100 },
  mensaje: { type: 'string', maxLength: 1000 },
  tarjetas: { type: 'array', minItems: 2, maxItems: 10, items: card },
};
const tool = (name, title, description, inputSchema, readOnlyHint = true) => ({
  name,
  scope: 'config_drafts',
  annotations: { title, readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description,
  inputSchema,
});
export const CAROUSEL_TOOLS = [
  tool(
    'listar_carruseles',
    'Consultar carruseles en borrador',
    'Lista los carruseles guardados de esta marca. Cada tarjeta incluye image con el flyerId, fileId, archivo y estado del flyer existente de Catálogo, o null si falta uno para esa edición. La vista previa prioriza los borradores y los marca como no listos para enviar. No requiere volver a subirlo. Los avisos indican si sólo sirve como referencia para revisión. No son plantillas aprobadas ni envíos activos.',
    obj({}),
  ),
  tool(
    'guardar_carrusel_borrador',
    'Guardar tarjetas de cursos en borrador',
    'Crea o corrige un carrusel de cursos de ESTA marca. No activa ni envía. Usa ids de curso y edición del catálogo; reutiliza automáticamente sus flyers existentes, sin subirlos ni duplicarlos. Para editar manda carruselId y revision; para crear, clientRef. Devuelve avisos, tarjetas y revisión.',
    obj({ ...fields, carruselId: str, revision: { type: 'integer' }, clientRef: str }, [
      'titulo',
      'mensaje',
      'tarjetas',
    ]),
    false,
  ),
  tool(
    'probar_carrusel',
    'Probar selección de tarjetas y contexto',
    'Reproduce hasta diez turnos con el motor real en una transacción revertida. Cada turno es un mensaje de alumno/asesor o cardIndex (desde 0). Conserva el historial del descuento. Nunca envía, cobra ni consulta IA.',
    obj(
      {
        carruselId: str,
        revision: { type: 'integer' },
        cursoInicialId: str,
        turnos: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: obj({
            cardIndex: { type: 'integer', minimum: 0, maximum: 9 },
            rol: { type: 'string', enum: ['alumno', 'asesor'] },
            mensaje: { type: 'string', maxLength: 2000 },
            accion: { type: 'string', enum: ['generar_enlace'] },
            cuponSimuladoCentavos: { type: 'integer', minimum: 100 },
          }),
        },
      },
      ['carruselId', 'revision', 'cursoInicialId', 'turnos'],
    ),
  ),
];
const UUID = '[a-f0-9-]{36}';
export function createCarouselTools({ module, actorOf }) {
  const { call } = createRouteCaller({
    module,
    routes: [
      ['carousels', 'GET', /^\/api\/carousels$/],
      ['carousels', 'POST', /^\/api\/carousels$/],
      ['carousels', 'PUT', new RegExp('^/api/carousels/' + UUID + '$')],
      ['carousels', 'POST', new RegExp('^/api/carousels/' + UUID + '/simulate$')],
    ],
  });
  return {
    run: {
      listar_carruseles(key) {
        return call(actorOf(key), 'carousels', 'GET', '/api/carousels', undefined, { brand: key.brand_id });
      },
      guardar_carrusel_borrador(key, a) {
        return call(
          actorOf(key),
          'carousels',
          a.carruselId ? 'PUT' : 'POST',
          '/api/carousels' + (a.carruselId ? '/' + a.carruselId : ''),
          {
            brandId: key.brand_id,
            title: a.titulo,
            body: a.mensaje,
            cards: a.tarjetas,
            ...(a.carruselId ? { expectedRevision: a.revision } : { clientRef: a.clientRef }),
          },
        );
      },
      probar_carrusel(key, a) {
        return call(actorOf(key), 'carousels', 'POST', '/api/carousels/' + a.carruselId + '/simulate', {
          brandId: key.brand_id,
          expectedRevision: a.revision,
          initialCourseId: a.cursoInicialId,
          turns: a.turnos,
        });
      },
    },
  };
}

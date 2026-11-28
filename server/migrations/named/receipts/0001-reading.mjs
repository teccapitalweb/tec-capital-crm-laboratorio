// Comprobante leído por la IA (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md).
//
//   receipts.reading_status   NULL = todavía no se intentó; 'working' = en proceso; 'done' = `reading` trae lo leído y
//                             su comparación con el pedido; 'off' = la IA no está activa (se valida a mano, como hoy);
//                             'failed' = la IA falló o no pudo leer la imagen
//   receipts.reading          JSON {status, legible, amount, currency, date, method, ref4, checks[], verdict, note,
//                             suggestedReason, model, at}. Nunca lleva el nombre del titular ni cuentas completas.
// Aditiva: las filas existentes quedan en NULL; el código anterior la ignora.
import { addColumn } from '../../named.mjs';

export default {
  name: 'receipts/0001-reading',
  after: [],
  up(db) {
    addColumn(db, 'receipts', 'reading_status', 'TEXT');
    addColumn(db, 'receipts', 'reading', 'TEXT');
  },
};

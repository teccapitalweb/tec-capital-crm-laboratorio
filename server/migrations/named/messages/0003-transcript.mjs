// Notas de voz transcritas (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md).
//
//   messages.transcript_status   NULL = no es una nota de voz; 'pending' = esperando al servicio de voz a texto;
//                                'working' = en proceso; 'done' = `text` es la transcripción; 'unclear' = no se
//                                entendió (se le pidió repetir); 'failed' = el servicio falló; 'none' = sin proveedor
//                                (el audio se guarda para oírlo y se pide por escrito)
//   messages.transcript_meta     JSON {model, seconds, at, error?, editedBy?, editedAt?, original?}
// Aditiva: las filas existentes quedan en NULL; el código anterior la ignora.
import { addColumn } from '../../named.mjs';

export default {
  name: 'messages/0003-transcript',
  after: [],
  up(db) {
    addColumn(db, 'messages', 'transcript_status', 'TEXT');
    addColumn(db, 'messages', 'transcript_meta', 'TEXT');
  },
};

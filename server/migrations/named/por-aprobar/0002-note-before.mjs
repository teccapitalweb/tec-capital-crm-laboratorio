// «Antes / Ahora» (docs/PLAN_POR_APROBAR.md): la nota «Pedir cambio a Claude» guarda cómo se veía el borrador cuando la
// persona la escribió, para enseñarle después qué cambió.
//
//   approval_notes.before_preview   JSON con la vista previa de ese momento ({blocks:[{label,text}], buttons:[texto]}), o NULL
//                           (notas anteriores a esta migración, o una vista previa demasiado grande para guardarse).
//
// Es texto de borradores del equipo o del asistente (una respuesta, una plantilla): no guarda datos de clientes.
// Aditiva: una columna que admite NULL; las notas que ya existían quedan como estaban.
export default {
  name: 'por-aprobar/0002-note-before',
  after: ['por-aprobar/0001-notes'],
  up(db) {
    db.exec('ALTER TABLE approval_notes ADD COLUMN before_preview TEXT;');
  },
};

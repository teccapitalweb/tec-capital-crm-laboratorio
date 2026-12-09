// Aviso de venta caliente en «Qué toca ahora» (docs/PLAN_AVISO_VENTA_CALIENTE.md): la lista busca, por conversación, el
// último aviso de tipo «hot». Sin este índice cada conversación recorrería toda la tabla de avisos.
export default {
  name: 'que-toca/0001-hot-index',
  after: [],
  up(db) {
    db.exec('CREATE INDEX notifications_by_conversation ON notifications(conversation_id,kind,created_at)');
  },
};

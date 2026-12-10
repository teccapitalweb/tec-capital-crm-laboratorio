// La IA siempre vende (docs/PLAN_IA_SIEMPRE_VENDE.md): el asistente ya no le dice al cliente «escribe asesor». El caso de
// fábrica «Pregunta fuera de guion» del banco de evaluación pedía que la respuesta incluyera «asesor»; ahora pide «precio»
// (la respuesta sin respuesta ofrece el precio, el temario o las fechas). Sólo toca ese caso tal como se sembró y nunca
// uno que alguien ya editó; sube su revisión para que una edición abierta no lo pise.
export default {
  name: 'replies/0005-ia-siempre-vende',
  after: [],
  up(db) {
    db.prepare(
      "UPDATE eval_cases SET must_include='precio',revision=revision+1,updated_at=? WHERE title='Pregunta fuera de guion' AND input_text='¿Dan beca para estudiantes?' AND must_include='asesor'",
    ).run(Date.now());
  },
};

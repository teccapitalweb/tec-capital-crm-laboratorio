// Aviso de venta caliente en vivo (docs/PLAN_AVISO_VENTA_CALIENTE.md): cuando server/operations.mjs crea un aviso de tipo
// «hot» (el cliente dudó), este reloj lo anuncia por el WebSocket como `hot_lead.alert` para que el CRM abierto de esa
// persona muestre el recuadro emergente (public/kit/hot-alert.js) en cualquier pantalla. No guarda nada ni tiene rutas:
// el aviso ya quedó en «Mis avisos» y en «Qué toca ahora»; esto sólo lo hace visible al instante.
//
// El sobre llega a quien puede ver esa conversación (nunca al cliente) y lleva el id de la persona a quien va; el navegador
// sólo lo muestra si es para quien tiene la sesión abierta.
export default {
  name: 'aviso-caliente',
  create(host) {
    const { db } = host;
    let cursor = Date.now(); // al arrancar no se repiten los avisos viejos
    let seen = new Set();
    return {
      async handle() {
        return false;
      },
      tick() {
        const rows = db
          .prepare(
            "SELECT n.id,n.user_id,n.conversation_id,n.title,n.created_at FROM notifications n WHERE n.kind='hot' AND n.created_at>=? AND n.conversation_id IS NOT NULL ORDER BY n.created_at,n.id LIMIT 100",
          )
          .all(cursor - 2000); // un margen por si dos avisos caen en el mismo milisegundo que el cursor
        const next = new Set();
        for (const n of rows) {
          next.add(n.id);
          if (seen.has(n.id)) continue;
          host.realtime.emit('hot_lead.alert', {
            conversationId: n.conversation_id,
            data: { notificationId: n.id, userId: n.user_id, title: n.title },
          });
        }
        if (rows.length) cursor = Math.max(cursor, rows.at(-1).created_at);
        seen = next;
      },
    };
  },
  timers: [{ name: 'anunciar', everyMs: 1000, testEveryMs: 200, run: api => api.tick() }],
};

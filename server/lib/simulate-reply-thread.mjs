import { randomUUID } from 'node:crypto';
import { conversationQuote } from './agreed-price.mjs';

// El plan lee el historial y el catálogo de SQLite. Proyectamos sólo los turnos ficticios que necesita:
// nunca llamamos a commit(), al proveedor, a createOrder() ni al despachador de canales. Todo es
// síncrono hasta el rollback, incluso si falla un turno; ningún trabajo puede observar estas filas.
export function simulateReplyThread({ db, catalogue, plan, flows }, course, messages) {
  if (messages.length > 10 || messages.some(m => typeof m !== 'string' || !m.trim() || m.length > 2000))
    throw Object.assign(new Error('Usa hasta diez mensajes no vacíos, de hasta 2000 caracteres cada uno.'), {
      status: 400,
    });
  const id = randomUUID(),
    customer = randomUUID(),
    number = randomUUID(),
    at = Date.now();
  db.exec('SAVEPOINT mcp_reply_thread');
  try {
    db.prepare(
      `INSERT INTO users(id,username,name,password_hash,role,test_number,created_at,last_seen)
      SELECT ?,?,'Alumno de prueba','!','customer',COALESCE(MAX(test_number),100000)+1,?,? FROM users`,
    ).run(customer, customer, at, at);
    const edition = catalogue.info(course.id).edition.id;
    db.prepare(
      'INSERT INTO wa_numbers(phone_number_id,brand_id,course_id,multi,created_at,updated_at) VALUES(?,?,?,1,?,?)',
    ).run(number, course.brand_id, course.id, at, at);
    db.prepare(
      `INSERT INTO conversations(id,customer_id,brand_id,course_id,edition_id,wa_number,channel,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'whatsapp',?,?)`,
    ).run(id, customer, course.brand_id, course.id, edition, number, at, at);
    const current = db.prepare('SELECT * FROM conversations WHERE id=?');
    const insert = db.prepare(
      'INSERT INTO messages(id,conversation_id,sender_kind,text,client_ref,created_at) VALUES(?,?,?,?,?,?) RETURNING id,seq,text,created_at',
    );
    const turns = [];
    let estado = 'bot';
    for (const raw of messages) {
      const mensaje = raw.trim();
      const c = current.get(id);
      let respuesta = null,
        intencion = null,
        motivo = null,
        solicitariaPedido = false,
        derivaAlEquipo = false;
      if (estado === 'bot') {
        const trigger = insert.get(randomUUID(), id, 'customer', mensaje, randomUUID(), at);
        const p = plan(c, trigger, { simulateAutomaticPayments: true });
        if (p.move)
          db.prepare('UPDATE conversations SET course_id=?,edition_id=? WHERE id=?').run(
            p.move.courseId,
            p.move.editionId,
            id,
          );
        intencion = p.intent;
        motivo = p.reason;
        derivaAlEquipo = Boolean(p.handoff);
        solicitariaPedido = Boolean(p.order);
        if (p.needsProvider) estado = 'requiere_ia';
        else {
          respuesta = p.reply.replace('{{pedido}}', '[pedido simulado, sin enlace]');
          const bot = insert.get(randomUUID(), id, 'automation', respuesta, randomUUID(), at);
          db.prepare(
            `INSERT INTO reply_log(id,conversation_id,brand_id,trigger_message_id,reply_message_id,intent,mode,action,reply_text,sources,reason,created_at,skill_decision)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            randomUUID(),
            id,
            c.brand_id,
            trigger.id,
            bot.id,
            p.intent,
            p.mode,
            p.handoff ? 'escalated' : 'replied',
            respuesta,
            JSON.stringify(p.sources),
            p.reason,
            at,
            JSON.stringify(p.skillDecision || null),
          );
          if (p.flow) flows?.apply(id, p.flow);
          if (p.handoff) estado = 'esperando_asesor';
          else if (p.order) estado = 'pedido_simulado';
        }
      }
      const actual = current.get(id);
      turns.push({
        mensaje,
        cursoId: actual.course_id,
        curso: catalogue.info(actual.course_id, actual.edition_id).course.title,
        respuesta,
        intencion,
        estado,
        derivaAlEquipo,
        solicitariaPedido,
        motivo,
        precioPorConfirmar: Boolean(conversationQuote(db, actual)?.needsTotal),
      });
    }
    return { cursoInicialId: course.id, pagosAutomaticosSimulados: true, turnos: turns };
  } finally {
    db.exec('ROLLBACK TO mcp_reply_thread; RELEASE mcp_reply_thread');
  }
}

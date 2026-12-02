import { randomUUID } from 'node:crypto';
import { conversationQuote, conversationQuotes } from './agreed-price.mjs';

function advisorLink(db, catalogue, quoteProblem, c, agent) {
  // La misma secuencia de cotizaciones que usa Pagos excluye las del curso anterior.
  // Una cotización más antigua tampoco puede autorizar este turno del asesor.
  const last = Array.from(conversationQuotes(db, c)).at(-1);
  if (last?.seq !== agent.seq || !Number.isSafeInteger(last.quote?.total) || last.quote.total <= 0)
    return { motivo: 'Falta el importe confirmado por el asesor para el curso actual.' };
  const ctx = catalogue.info(c.course_id, c.edition_id);
  const currencies = agent.text.toUpperCase().match(/\b(?:MXN|USD|EUR|COP|PEN|D[ÓO]LAR(?:ES)?|EUROS?)\b/g) || [];
  if (currencies.some(code => (code.startsWith('D') ? 'USD' : code.startsWith('EUR') ? 'EUR' : code) !== ctx.currency))
    return { motivo: 'La cotización debe coincidir con la moneda de la edición.' };
  const total = last.quote.total;
  if (ctx.reason || total > ctx.priceCents)
    return { motivo: ctx.reason || 'La tarifa de estudiante supera el precio vigente del curso.' };
  const problem = quoteProblem(c, total, ctx.currency, ctx.priceCents - total, 'full');
  if (problem) return { motivo: problem };
  return {
    motivo: 'Tarifa confirmada para el curso actual. Se proyectó el descuento en el enlace de prueba.',
    enlace: {
      url:
        'https://simulador.invalid/pago/' +
        encodeURIComponent(c.edition_id) +
        '/' +
        total +
        '-' +
        encodeURIComponent(ctx.currency),
      cursoId: c.course_id,
      edicionId: c.edition_id,
      importeCentavos: total,
      moneda: ctx.currency,
    },
  };
}

// El plan lee el historial y el catálogo de SQLite. Proyectamos sólo los turnos ficticios que necesita:
// nunca llamamos a commit(), al proveedor, a createOrder() ni al despachador de canales. Todo es
// síncrono hasta el rollback, incluso si falla un turno; ningún trabajo puede observar estas filas.
export function simulateReplyThread({ db, catalogue, plan, flows, quoteProblem }, course, messages) {
  const script = messages.map(m => (typeof m === 'string' ? { rol: 'alumno', mensaje: m } : m));
  if (
    !script.length ||
    script.length > 10 ||
    script.some(
      m =>
        !m ||
        !['alumno', 'asesor'].includes(m.rol) ||
        typeof m.mensaje !== 'string' ||
        !m.mensaje.trim() ||
        m.mensaje.length > 2000 ||
        Object.keys(m).some(k => !['rol', 'mensaje'].includes(k)),
    )
  )
    throw Object.assign(
      new Error('Usa hasta diez mensajes no vacíos con rol alumno o asesor, de hasta 2000 caracteres cada uno.'),
      {
        status: 400,
      },
    );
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
    const enlacesSimulados = [];
    let esperaTarifa = false;
    let estado = 'bot';
    for (const { rol, mensaje: raw } of script) {
      const mensaje = raw.trim();
      const c = current.get(id);
      let respuesta = null,
        intencion = null,
        motivo = null,
        solicitariaPedido = false,
        derivaAlEquipo = false;
      if (estado === 'pedido_simulado' && enlacesSimulados.length) {
        motivo = 'El enlace de prueba ya se emitió. La simulación ha terminado.';
      } else if (rol === 'asesor' && (estado === 'bot' || estado === 'esperando_asesor')) {
        const agent = insert.get(randomUUID(), id, 'agent', mensaje, randomUUID(), at);
        estado = 'esperando_asesor';
        if (esperaTarifa) {
          const result = advisorLink(db, catalogue, quoteProblem, c, agent);
          motivo = result.motivo;
          if (result.enlace) {
            enlacesSimulados.push(result.enlace);
            respuesta =
              'Enlace de prueba por ' +
              (result.enlace.importeCentavos / 100).toFixed(2) +
              ' ' +
              result.enlace.moneda +
              ': ' +
              result.enlace.url;
            solicitariaPedido = true;
            esperaTarifa = false;
            estado = 'pedido_simulado';
          }
        } else motivo = 'El asesor intervino en el chat.';
      } else if (rol === 'alumno' && estado === 'bot') {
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
          if (p.handoff) {
            estado = 'esperando_asesor';
            esperaTarifa = Boolean(conversationQuote(db, current.get(id))?.needsTotal);
          } else if (p.order) estado = 'pedido_simulado';
        }
      }
      const actual = current.get(id);
      turns.push({
        rol,
        mensaje,
        cursoId: actual.course_id,
        curso: catalogue.info(actual.course_id, actual.edition_id).course.title,
        respuesta,
        intencion,
        estado,
        derivaAlEquipo,
        solicitariaPedido,
        motivo,
        precioPorConfirmar: esperaTarifa || Boolean(conversationQuote(db, actual)?.needsTotal),
      });
    }
    return { cursoInicialId: course.id, pagosAutomaticosSimulados: true, turnos: turns, enlacesSimulados };
  } finally {
    db.exec('ROLLBACK TO mcp_reply_thread; RELEASE mcp_reply_thread');
  }
}

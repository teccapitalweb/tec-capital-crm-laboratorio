import { randomUUID } from 'node:crypto';
import { couponAmounts, LIMITS } from '../coupons.mjs';
import { conversationQuote, conversationQuotes } from './agreed-price.mjs';

function advisorPrice(db, catalogue, c, agent) {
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
  return { total, motivo: 'Precio confirmado para el curso actual. Falta preparar el cobro.' };
}

function tryLink(c, ctx, total, couponCents, quoteProblem) {
  if (!total) return { motivo: 'Falta confirmar el precio para el curso actual.' };
  let amount = ctx.priceCents;
  if (couponCents) {
    try {
      amount = couponAmounts(amount, 'amount', couponCents).finalCents;
    } catch (error) {
      if (error.status !== 409) throw error;
      return { motivo: error.message };
    }
  }
  const intento = { importeCentavos: amount, descuentoCentavos: couponCents, moneda: ctx.currency };
  const problem = ctx.reason || quoteProblem(c, amount, ctx.currency, couponCents, 'full');
  if (problem || total !== amount) return { intento, motivo: problem || 'El importe difiere de la tarifa confirmada.' };
  return {
    intento,
    motivo: 'El cobro coincide con la tarifa confirmada.',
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
        Object.keys(m).some(
          k =>
            !['rol', 'mensaje', 'accion', 'cuponSimuladoCentavos', 'seleccionCursoId', 'seleccionEdicionId'].includes(
              k,
            ),
        ) ||
        ((m.seleccionCursoId !== undefined || m.seleccionEdicionId !== undefined) &&
          (m.rol !== 'alumno' ||
            m.accion !== undefined ||
            typeof m.seleccionCursoId !== 'string' ||
            typeof m.seleccionEdicionId !== 'string')) ||
        (m.accion !== undefined && (m.rol !== 'asesor' || m.accion !== 'generar_enlace')) ||
        (m.cuponSimuladoCentavos !== undefined &&
          (m.accion !== 'generar_enlace' ||
            !Number.isSafeInteger(m.cuponSimuladoCentavos) ||
            m.cuponSimuladoCentavos < LIMITS.minAmountCents)),
    )
  )
    throw Object.assign(
      new Error(
        'Usa hasta diez mensajes no vacíos con rol alumno o asesor, de hasta 2000 caracteres cada uno. Sólo el rol asesor puede generar_enlace y aplicar un cupón simulado en centavos (mínimo 100).',
      ),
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
    let tarifaConfirmada = null;
    let estado = 'bot';
    for (const {
      rol,
      mensaje: raw,
      accion,
      cuponSimuladoCentavos = 0,
      seleccionCursoId,
      seleccionEdicionId,
    } of script) {
      let mensaje = raw.trim();
      const c = current.get(id);
      let selected = null;
      if (seleccionCursoId !== undefined) {
        selected = db
          .prepare(
            'SELECT c.* FROM courses c JOIN editions e ON e.course_id=c.id WHERE c.id=? AND c.brand_id=? AND c.active=1 AND e.id=? AND e.brand_id=c.brand_id',
          )
          .get(seleccionCursoId, course.brand_id, seleccionEdicionId);
        if (!selected) throw Object.assign(new Error('La tarjeta no pertenece a esta marca.'), { status: 404 });
        const selectedInfo = catalogue.info(selected.id, seleccionEdicionId);
        if (selectedInfo.reason) throw Object.assign(new Error(selectedInfo.reason), { status: 409 });
        // No free-form payload can impersonate a different card. The motor still handles the course change.
        mensaje = 'Quiero cambiar al curso ' + selected.title;
        if (c.course_id !== selected.id && estado !== 'pedido_simulado') {
          estado = 'bot';
          tarifaConfirmada = null;
        }
      }
      let respuesta = null,
        intencion = null,
        intentoCobro = null,
        motivo = null,
        solicitariaPedido = false,
        derivaAlEquipo = false;
      if (estado === 'pedido_simulado' && enlacesSimulados.length) {
        motivo = 'El enlace de prueba ya se emitió. La simulación ha terminado.';
      } else if (selected && c.course_id === selected.id && c.edition_id === seleccionEdicionId) {
        motivo = 'La tarjeta ya está seleccionada; se conserva el contexto y no se repite la acción.';
      } else if (accion === 'generar_enlace') {
        const ctx = catalogue.info(c.course_id, c.edition_id);
        const result = tryLink(c, ctx, tarifaConfirmada, cuponSimuladoCentavos, quoteProblem);
        motivo = result.motivo;
        intentoCobro = { ...result.intento, bloqueado: !result.enlace };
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
          estado = 'pedido_simulado';
        }
      } else if (rol === 'asesor' && ['bot', 'esperando_asesor', 'precio_confirmado'].includes(estado)) {
        const agent = insert.get(randomUUID(), id, 'agent', mensaje, randomUUID(), at);
        const hasCurrentQuote = Array.from(conversationQuotes(db, c)).at(-1)?.seq === agent.seq;
        if (esperaTarifa || tarifaConfirmada !== null || hasCurrentQuote) {
          const result = advisorPrice(db, catalogue, c, agent);
          motivo = result.motivo;
          const last = Array.from(conversationQuotes(db, c)).at(-1);
          // Un saludo o una cotización para otro curso dejan vigente el acuerdo anterior.
          if (last?.seq === agent.seq) tarifaConfirmada = result.total ?? null;
          esperaTarifa = tarifaConfirmada === null;
          estado = esperaTarifa ? 'esperando_asesor' : 'precio_confirmado';
        } else {
          estado = 'esperando_asesor';
          motivo = 'El asesor intervino en el chat.';
        }
      } else if (rol === 'alumno' && estado === 'bot') {
        const trigger = insert.get(randomUUID(), id, 'customer', mensaje, randomUUID(), at);
        const p = plan(c, trigger, { simulateAutomaticPayments: true });
        if (selected && p.move?.courseId !== selected.id)
          throw Object.assign(new Error('No se pudo resolver la tarjeta sin ambigüedad. Revisa el catálogo.'), {
            status: 409,
          });
        if (selected && p.move.editionId !== seleccionEdicionId)
          throw Object.assign(new Error('La edición de la tarjeta cambió. Actualiza el borrador.'), { status: 409 });
        if (p.move && p.move.courseId !== c.course_id) tarifaConfirmada = null;
        if (p.move)
          db.prepare('UPDATE conversations SET course_id=?,edition_id=? WHERE id=?').run(
            p.move.courseId,
            p.move.editionId,
            id,
          );
        intencion = p.intent;
        // El simulador no consulta a la IA: se dice cuando en el chat real la IA leería antes el mensaje.
        motivo = p.reason + (p.needsReader ? ' En el chat real, antes de esta respuesta la IA leería el mensaje.' : '');
        // El equipo interviene si el cliente pidió una persona o por un aviso por dentro mientras la IA sigue atendiendo
        // (docs/PLAN_IA_SIEMPRE_VENDE.md).
        derivaAlEquipo = Boolean(p.handoff || p.task);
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
          if (p.handoff || p.task) {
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
        tarifaConfirmadaCentavos: tarifaConfirmada,
        intentoCobro,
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

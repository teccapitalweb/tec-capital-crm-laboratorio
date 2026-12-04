// Cierre de la venta en el chat (docs/PLAN_CIERRE_DE_VENTA.md): una franja sobre el compositor que aparece sólo cuando hay
// algo que hacer o que saber. Con un comprobante por revisar: verlo, validar el pago o avisar que no es válido. Con el
// pago ya confirmado: si los accesos del curso salieron, y el botón para enviarlos o reenviarlos. Sólo para el equipo.
// Validar usa las rutas de pagos de siempre; aquí no se confirma nada por cuenta propia. Acciones con el prefijo «sale-».
window.createSaleUI = function ({ api, esc, icon, toast, setView, showModal, closeModal, refresh }) {
  const $ = s => document.querySelector(s);
  const cache = new Map(); // conversationId -> lo que respondió /api/course-access/conversations/:id
  let rejecting = null; // conversationId con el motivo abierto
  let busy = false;
  const when = t =>
    new Date(t).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const button = (action, label, primary = false) =>
    `<button type="button" class="btn${primary ? ' primary' : ''}" data-action="${action}" ${busy ? 'disabled' : ''}>${esc(label)}</button>`;

  // Nombre que la persona pidió por el chat para su constancia (docs/PLAN_RESPUESTAS_DE_VENTA.md): se confirma en Certificados.
  const certName = d =>
    d.certificateName?.name
      ? `<small>Nombre que pidió para su constancia: ${esc(d.certificateName.name)} · ${d.certificateName.status === 'confirmed' ? 'confirmado' : 'por confirmar en Certificados'}</small>`
      : '';
  // Lo que la IA leyó del comprobante (docs/PLAN_NOTAS_DE_VOZ_Y_COMPROBANTE.md): monto, fecha, forma y referencia, cada uno
  // en verde si coincide con el pedido y en rojo si no. Sólo lee: confirmar sigue siendo de la persona. Sin IA, no se pinta nada.
  const VERDICT = {
    match: ['Los datos visibles coinciden con el pedido', 'good'],
    mismatch: ['El monto no coincide', 'bad'],
    check: ['Hay datos que contabilidad debe revisar', 'warn'],
    unreadable: ['No se alcanza a leer', 'warn'],
  };
  function readingBox(d) {
    const r = d.receipt?.reading;
    if (!r || r.status === 'off') return '';
    if (r.status === 'working' || r.status === 'pending')
      return `<div class="sale-read sale-read-wait">${icon('scan-eye')}<span>La IA está leyendo el comprobante…</span></div>`;
    if (r.status === 'failed')
      return `<div class="sale-read sale-read-wait">${icon('scan-eye')}<span>La IA no pudo leer el comprobante${r.reason ? ' (' + esc(r.reason) + ')' : ''}. Revísalo a mano.</span>${d.receipt.canReview ? button('sale-read-retry', 'Reintentar') : ''}</div>`;
    const [title, tone] = VERDICT[r.verdict] || VERDICT.unreadable;
    const cells = (r.checks || [])
      .map(
        c =>
          `<div class="sale-cell ${c.ok === true ? 'good' : c.ok === false ? 'bad' : ''}"><small>${esc(c.label)}</small><b>${esc(c.value || '—')}</b><span>${c.ok === true ? '✓ ' : c.ok === false ? '✗ ' : ''}${esc(c.detail || '')}</span></div>`,
      )
      .join('');
    return `<div class="sale-read ${tone}" data-verdict="${esc(r.verdict || '')}"><div class="sale-read-head"><span class="sale-read-ia">${icon('scan-eye')} Leído por la IA</span><b>${esc(title)}</b></div><div class="sale-read-grid">${cells}</div>${r.note ? `<small class="sale-read-note">${esc(r.note)}</small>` : ''}</div>`;
  }
  function review(d) {
    const o = d.order,
      r = d.receipt,
      ready = d.access?.state === 'ready',
      verdict = r.reading?.status === 'done' ? r.reading.verdict : null;
    const access = ready
      ? 'Al confirmar, recibe su confirmación y sus accesos.'
      : 'Al confirmar, recibe su confirmación. Este curso todavía no envía accesos solo.';
    const hint =
      r.hold ||
      (o.realMode ? 'Contabilidad verifica el abono en la cuenta y registra la referencia bancaria.' : access);
    const ask =
      r.canReview && verdict && verdict !== 'match' ? button('sale-reject-prefill', 'Pedir comprobante correcto') : '';
    const confirmButton = o.realMode
      ? o.canMarkPaid
        ? button('sale-markpaid', 'Conciliar pago en banco', true)
        : ''
      : r.canReview && !r.hold
        ? button('sale-accept', ready ? 'Confirmar pago y mandar accesos' : 'Confirmar pago', true)
        : '';
    return `<div class="sale-strip sale-review" role="group" aria-label="Comprobante por revisar">
      <div class="sale-what">${icon('receipt')}<span><b>Comprobante por revisar</b><small>${esc(o.reference)} · ${esc(o.amountLabel)} · ${esc(o.courseTitle)}</small><small>${esc(hint)}</small>${certName(d)}</span></div>
      <div class="sale-actions"><a class="btn" href="${esc(r.url)}" target="_blank" rel="noopener">Ver comprobante</a>${ask}${confirmButton}${r.canReview ? button('sale-reject', 'No es válido') : ''}</div>
      ${readingBox(d)}
      ${
        rejecting === d.id
          ? `<div class="sale-reason"><label for="sale-reason">¿Por qué no es válido? La persona recibe este motivo.</label><input id="sale-reason" type="text" maxlength="300" autocomplete="off" placeholder="Ej.: el importe no coincide con el pedido"><span>${button('sale-reject-send', 'Avisar a la persona', true)}${button('sale-reject-close', 'Cancelar')}</span></div>`
          : ''
      }
    </div>`;
  }
  // Pedido vivo (docs/PLAN_COBRAR_DESDE_EL_CHAT.md): lo que antes sólo se veía en Operación → Pagos, como tarjeta sobre
  // el cuadro de texto: importe, plan, promoción, hasta cuándo vence y quién lo creó; Copiar enlace, Reenviar (el mismo
  // enlace, no otro pedido), Registrar pago (el formulario de Pagos, sólo administración y marca real) y Cancelar.
  const HOW = {
    transfer: 'Transferencia',
    deposit: 'Depósito bancario',
    cash: 'Efectivo en oficina',
    terminal: 'Terminal de la marca',
    other: 'Otro',
  };
  function pending(d) {
    const o = d.order,
      bits = [
        o.planLabel,
        o.promotionName,
        o.couponCode ? 'cupón ' + o.couponCode + (o.discountLabel ? ' (−' + o.discountLabel + ')' : '') : null,
      ]
        .filter(Boolean)
        .join(' · '),
      who = o.source === 'bot' ? 'lo generó el asistente' : o.createdByName ? 'lo creó ' + o.createdByName : null,
      when2 = o.expiresAt
        ? o.expiresAt > Date.now()
          ? 'vence el ' + when(o.expiresAt)
          : 'venció el ' + when(o.expiresAt)
        : null;
    return `<div class="sale-strip sale-order" role="group" aria-label="Pedido en espera de pago">
      <div class="sale-what">${icon('receipt')}<span><b>Pedido ${esc(o.reference)} · ${esc(o.amountLabel)} <em class="sale-chip">${esc(o.statusLabel)}</em></b><small>${esc([bits, when2, who].filter(Boolean).join(' · '))}</small>${certName(d)}</span></div>
      <div class="sale-actions">${button('sale-copy', 'Copiar enlace')}${button('sale-resend', 'Reenviar')}${o.canMarkPaid ? button('sale-markpaid', 'Registrar pago') : ''}${o.canCancel ? button('sale-cancel', 'Cancelar') : ''}</div>
    </div>`;
  }
  function paid(d) {
    const a = d.access || {},
      o = d.order;
    let title = 'Pago confirmado · accesos en el chat',
      detail = a.last ? when(a.last.at) : '',
      action = a.canSend ? button('sale-send', 'Reenviar accesos') : '',
      tone = 'sale-done';
    if (!a.sent && a.state === 'empty') {
      title = 'Pago confirmado · este curso todavía no tiene accesos escritos';
      detail = a.canManage
        ? 'Escríbelos y vuelve aquí para enviarlos.'
        : 'Pide a administración que los escriba en Accesos.';
      action = a.canManage ? button('sale-config', 'Escribir accesos', true) : '';
      tone = 'sale-missing';
    } else if (!a.sent) {
      title = 'Pago confirmado · accesos sin enviar';
      detail =
        a.problem ||
        (a.canSend
          ? 'El acceso está pendiente. Puedes enviarlo desde aquí.'
          : a.last?.reasonLabel || 'Todavía no se le han enviado.');
      action = a.canSend
        ? button('sale-send', 'Enviar accesos', true)
        : a.problem && a.canManage
          ? button('sale-config', 'Revisar accesos', true)
          : '';
      tone = 'sale-missing';
    }
    return `<div class="sale-strip ${tone}" role="group" aria-label="Accesos del curso">
      <div class="sale-what">${icon(a.sent ? 'key-round' : 'triangle-alert')}<span><b>${esc(title)}</b><small>${esc(o.reference)} · ${esc(o.courseTitle)}${detail ? ' · ' + esc(detail) : ''}</small>${certName(d)}</span></div>
      <div class="sale-actions">${action}</div>
    </div>`;
  }
  function paint(id) {
    const box = $('#conv-sale');
    if (!box || box.dataset.id !== id) return;
    const d = cache.get(id);
    let out = '';
    if (d?.order?.status === 'review' && d.receipt) out = review({ ...d, id });
    else if (d?.order?.status === 'paid' && d.order.recent && d.enrollment?.status === 'enrolled') out = paid(d);
    else if (d?.order && (d.order.status === 'pending' || d.order.status === 'review')) out = pending(d);
    if (d?.order?.surplus && !d.order.surplus.refund) {
      const s = d.order.surplus;
      const amount = new Intl.NumberFormat('es-MX', { style: 'currency', currency: s.currency }).format(
        s.excessCents / 100,
      );
      const hint = s.reconciled
        ? 'Saldo a favor pendiente de devolución: ' + amount + '.'
        : 'Si transfirió el importe anterior, la diferencia es ' + amount + '.';
      out += `<div class="sale-strip"><span>${esc(hint)}</span><button type="button" class="btn" data-action="pay-detail" data-id="${esc(d.order.id)}">Revisar excedente</button></div>`;
    }
    if (box.innerHTML === '' && out === '') return;
    const reason = $('#sale-reason')?.value;
    box.innerHTML = out;
    if (reason !== undefined && $('#sale-reason')) $('#sale-reason').value = reason;
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7 } });
  }
  async function load(id) {
    try {
      cache.set(id, await api('/api/course-access/conversations/' + id));
    } catch {
      if (!cache.has(id)) cache.set(id, null);
    }
    paint(id);
  }
  function mount(c) {
    const box = $('#conv-sale');
    if (!box) return;
    box.dataset.id = c.id;
    if (rejecting && rejecting !== c.id) rejecting = null;
    if (cache.has(c.id)) paint(c.id);
    load(c.id);
  }
  async function run(id, work) {
    if (busy) return;
    busy = true;
    paint(id);
    try {
      await work();
    } catch (e) {
      toast(e.message || 'No se pudo completar.');
    } finally {
      busy = false;
      await load(id);
    }
  }
  async function action(name) {
    const id = $('#conv-sale')?.dataset.id,
      d = id ? cache.get(id) : null;
    if (!d?.order) return;
    if (name === 'sale-reject') {
      rejecting = id;
      paint(id);
      $('#sale-reason')?.focus();
      return;
    }
    if (name === 'sale-reject-close') {
      rejecting = null;
      paint(id);
      return;
    }
    if (name === 'sale-reject-prefill') {
      // el motivo que sugiere la lectura de la IA (monto, fecha o imagen ilegible), listo para revisarlo y mandarlo
      rejecting = id;
      paint(id);
      const input = $('#sale-reason');
      if (input) {
        input.value = d.receipt?.reading?.suggestedReason || '';
        input.focus();
      }
      return;
    }
    if (name === 'sale-read-retry' && d.receipt) {
      await run(id, async () => {
        await api('/api/receipt-reading/receipts/' + d.receipt.id + '/retry', { method: 'POST', body: {} });
        toast('La IA vuelve a leer el comprobante.');
      });
      return;
    }
    if (name === 'sale-config') {
      setView('accesos');
      return;
    }
    if (name === 'sale-copy') {
      const link = location.origin + (d.order.link || '');
      try {
        await navigator.clipboard.writeText(link);
        toast('Enlace copiado.');
      } catch {
        prompt('Copia el enlace del pedido:', link);
      }
      return;
    }
    if (name === 'sale-resend') {
      if (!confirm('¿Reenviar el cobro del pedido ' + d.order.reference + '? Le llega otra vez por este chat.')) return;
      await run(id, async () => {
        await api('/api/conversations/' + id + '/orders', { method: 'POST', body: { resend: true } });
        toast('Cobro reenviado.');
        await refresh?.();
      });
      return;
    }
    if (name === 'sale-cancel') {
      const reason = prompt(
        '¿Por qué se cancela el pedido ' + d.order.reference + '? La persona recibe este motivo por el chat.',
        '',
      );
      if (reason === null) return;
      if (reason.trim().length < 5) return toast('Escribe el motivo (mínimo 5 letras).');
      await run(id, async () => {
        await api('/api/payments/orders/' + d.order.id + '/cancel', {
          method: 'POST',
          body: { reason: reason.trim() },
        });
        toast('Pedido cancelado.');
        await refresh?.();
      });
      return;
    }
    if (name === 'sale-markpaid' && showModal) {
      // el mismo formulario de Operación → Pagos (módulo real-mode): cómo pagó, referencia y nota; queda quién y cuándo
      showModal(
        'Registrar pago · ' + d.order.reference,
        `<form id="sale-markpaid-form" class="form-grid"><input type="hidden" name="receiptId" value="${esc(d.receipt?.id || '')}"><input type="hidden" name="orderId" value="${esc(d.order.id)}"><input type="hidden" name="revision" value="${esc(String(d.order.revision))}"><p class="crm-hint">Pedido ${esc(d.order.reference)} · ${esc(d.order.amountLabel)} · ${esc(d.order.courseTitle)}. Márcalo pagado sólo cuando el dinero ya está en la cuenta de la marca; queda registrado quién, cuándo, cómo y con qué referencia.</p><label class="field">Cómo pagó<select name="how" required>${Object.entries(
          HOW,
        )
          .map(([k, v]) => `<option value="${k}">${v}</option>`)
          .join(
            '',
          )}</select></label><label class="field">Importe recibido (${esc(d.order.currency)})<input name="received" type="number" step="0.01" min="0.01" required></label><label class="field">Referencia del pago<input name="reference" required minlength="3" maxlength="80" placeholder="Folio, número de operación o recibo" autocomplete="off"></label><label class="field">Nota (opcional)<input name="note" maxlength="300"></label><button type="submit" class="btn primary">Marcar como pagado</button></form>`,
      );
      return;
    }
    if (name === 'sale-accept' && d.receipt) {
      if (
        !confirm(
          '¿Confirmar el pago del pedido ' +
            d.order.reference +
            ' por ' +
            d.order.amountLabel +
            '? Se inscribe a la persona y se le avisa por el chat.',
        )
      )
        return;
      await run(id, async () => {
        await api('/api/payments/receipts/' + d.receipt.id + '/accept', { method: 'POST', body: { note: '' } });
        toast(
          d.access?.state === 'ready'
            ? 'Pago validado. Revisa el estado del envío en el chat.'
            : 'Pago validado e inscripción hecha.',
        );
      });
      return;
    }
    if (name === 'sale-reject-send' && d.receipt) {
      const reason = ($('#sale-reason')?.value || '').trim();
      if (reason.length < 5) {
        toast('Escribe el motivo (mínimo 5 letras): la persona lo recibe.');
        $('#sale-reason')?.focus();
        return;
      }
      await run(id, async () => {
        await api('/api/payments/receipts/' + d.receipt.id + '/reject', { method: 'POST', body: { reason } });
        rejecting = null;
        toast('Se le avisó que el comprobante no es válido.');
      });
      return;
    }
    if (name === 'sale-send' && d.enrollment) {
      if (d.access?.sent && !confirm('¿Reenviar los accesos a esta persona? Los recibirá otra vez en este chat.'))
        return;
      await run(id, async () => {
        await api('/api/course-access/enrollments/' + d.enrollment.id + '/send', {
          method: 'POST',
          body: { clientRef: crypto.randomUUID() },
        });
        toast('Accesos registrados en el chat. Revisa ahí el estado del envío.');
      });
    }
  }
  // Envío del formulario «Registrar pago» abierto desde la tarjeta (lo llama el despachador de formularios de app.js).
  async function submit(form, input) {
    if (form.id !== 'sale-markpaid-form') return false;
    await api('/api/real-mode/orders/' + input.orderId + '/paid', {
      method: 'POST',
      body: {
        how: input.how,
        receiptId: input.receiptId || undefined,
        receivedCents: Math.round(Number(input.received) * 100),
        reference: (input.reference || '').trim(),
        note: (input.note || '').trim(),
        expectedRevision: Number(input.revision),
        clientRef: crypto.randomUUID(),
      },
    });
    closeModal?.();
    toast('Pago registrado: la persona recibe su confirmación.');
    const id = $('#conv-sale')?.dataset.id;
    if (id) await load(id);
    await refresh?.();
    return true;
  }
  return { mount, action, submit };
};

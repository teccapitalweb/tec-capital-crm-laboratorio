import { fail } from '../app/http.mjs';
import { PERMISSIONS } from './permissions.mjs';

export function academicService({ db, coordination, certificates, access }) {
  const unavailable = () => fail(404, 'Registro no disponible en esta marca.');
  const enrollment = (brand, id) => {
    const row = db
      .prepare(
        'SELECT en.* FROM enrollments en JOIN editions e ON e.id=en.edition_id AND e.brand_id=en.brand_id JOIN contacts c ON c.id=en.contact_id AND c.brand_id=en.brand_id JOIN orders o ON o.id=en.order_id AND o.brand_id=en.brand_id WHERE en.brand_id=? AND en.id=?',
      )
      .get(brand, id);
    if (!row) throw unavailable();
    return row;
  };
  function revisar_certificado(brand, id) {
    const en = enrollment(brand, id);
    const edition = db.prepare('SELECT * FROM editions WHERE id=? AND brand_id=?').get(en.edition_id, brand);
    const policy = certificates.settings(brand);
    const result = certificates.eligibility(en, edition, policy);
    const request = db
      .prepare('SELECT requested_name,status FROM certificate_name_requests WHERE order_id=? AND brand_id=?')
      .get(en.order_id, brand);
    return {
      marca: brand,
      inscripcionId: id,
      nombre: certificates.holderFor(en),
      solicitud: request ?? null,
      sesionesRealizadas: result.held,
      asistencias: result.attended,
      porcentaje: result.pct,
      minimo: policy.min_attendance_pct,
      elegible: result.eligible,
      motivo: result.reason,
      yaEmitido: !!result.certificate,
      soloConsulta: true,
    };
  }
  function confirm(user, brand, input, preview) {
    const en = enrollment(brand, input.enrollmentId);
    return certificates.confirmHolderName(user, en.id, { name: input.name }, preview ? 'preview' : 'connector');
  }
  function attendance(user, brand, input, preview) {
    const session = db
      .prepare(
        'SELECT s.* FROM edition_sessions s JOIN editions e ON e.id=s.edition_id AND e.brand_id=s.brand_id WHERE s.brand_id=? AND s.id=?',
      )
      .get(brand, input.sessionId);
    if (!session) throw unavailable();
    if (session.status !== 'done') throw fail(409, 'Sólo se admite asistencia de sesiones realizadas.');
    if (!input.marks.length) throw fail(400, 'Indica al menos una inscripción.');
    const seen = new Set();
    const changes = input.marks.map(m => {
      const en = enrollment(brand, m.enrollmentId);
      if (en.edition_id !== session.edition_id || en.status !== 'enrolled')
        throw fail(409, 'La inscripción debe estar vigente en esta edición.');
      if (seen.has(en.id)) throw fail(400, 'Inscripción repetida.');
      seen.add(en.id);
      const old = db
        .prepare('SELECT status,note,marked_at FROM attendance WHERE session_id=? AND enrollment_id=?')
        .get(session.id, en.id);
      return {
        anterior: old ?? null,
        nuevo: { enrollmentId: en.id, status: m.status, note: (m.note ?? old?.note ?? '').trim() },
      };
    });
    if (!preview) coordination.markAttendance(session, { marks: changes.map(x => x.nuevo) }, user);
    return { sesionId: session.id, cambios: changes, aplicado: !preview };
  }
  function permisos_equipo(brand, id) {
    const user = db
      .prepare("SELECT id,name,role FROM users WHERE id=? AND disabled=0 AND role IN ('admin','agent')")
      .get(id);
    if (!user || !access.brandIds(user).includes(brand)) throw unavailable();
    return {
      marca: brand,
      integrante: user,
      permisosEnMarca: Object.keys(PERMISSIONS).filter(p => access.can(user, p, brand)),
      soloConsulta: true,
    };
  }
  function conciliar_pedido(brand, id) {
    const o = db.prepare('SELECT status,currency,amount_cents FROM orders WHERE brand_id=? AND id=?').get(brand, id);
    if (!o) throw unavailable();
    const rows = db
      .prepare('SELECT currency,kind,amount_cents FROM ledger_entries WHERE brand_id=? AND order_id=?')
      .all(brand, id);
    const issues = [];
    if (rows.some(x => x.currency !== o.currency))
      issues.push('Hay movimientos en otra moneda. Se excluyen de los totales.');
    const same = rows.filter(x => x.currency === o.currency);
    const sales = same.filter(x => x.kind === 'sale');
    const refunds = same.filter(x => x.kind === 'refund');
    const sum = xs => xs.reduce((n, x) => n + x.amount_cents, 0);
    const sold = sum(sales),
      returned = -sum(refunds);
    if (o.status === 'paid' && (sales.length !== 1 || sold !== o.amount_cents))
      issues.push('El pedido pagado debe tener una venta por el importe del pedido.');
    if (o.status !== 'paid' && same.length) issues.push('Hay movimientos en un pedido sin estado pagado.');
    if (refunds.some(x => x.amount_cents >= 0) || returned > sold)
      issues.push('Revisa los importes de las devoluciones.');
    const en = db.prepare('SELECT status FROM enrollments WHERE brand_id=? AND order_id=?').get(brand, id);
    if (o.status === 'paid' && !en) issues.push('Falta la inscripción del pedido pagado.');
    if (o.status !== 'paid' && en?.status === 'enrolled') issues.push('Hay una inscripción vigente sin pedido pagado.');
    return {
      marca: brand,
      pedidoId: id,
      estado: o.status,
      moneda: o.currency,
      pedidoCentavos: o.amount_cents,
      ventasCentavos: sold,
      devolucionesCentavos: returned || 0,
      netoCentavos: sold - returned,
      inscripcion: en?.status ?? null,
      observaciones: issues,
      alcance: 'Sólo registros internos del CRM. No verifica depósitos bancarios ni modifica pagos.',
    };
  }
  return { attendance, confirm, revisar_certificado, permisos_equipo, conciliar_pedido };
}

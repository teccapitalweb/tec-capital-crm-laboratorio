import { reportsStudentDocument, studentDocument } from '../../lib/student-document.mjs';
import { discountAudience } from '../../lib/discount-policy.mjs';
import { requestedStudentRate } from '../../lib/agreed-price.mjs';
import { skillTrace } from '../../lib/reply-skills.mjs';

export default {
  name: 'student-document',
  create({ db, dispatch, services }) {
    dispatch?.register('student-document', {
      order: 10,
      inbound(c, m) {
        // Un menú o una regla de venta no debe adelantar la inscripción mientras falta la nueva tarifa.
        const reportedOnly = !m.attachment_id;
        if (reportedOnly && !reportsStudentDocument(m.text)) {
          if (
            (discountAudience(m.text, () => false) === 'estudiante' || requestedStudentRate(db, c, m.seq)) &&
            services.replies.needsStudentRequote(c, m, services.replies.routeCourse(c, m))
          )
            return { planOptions: { noFlow: true } };
          return null;
        }
        if (services.contacts.isOptOutText(m.text) || !studentDocument(db, c, m.id, reportedOnly)) return null;
        const { title } = db
          .prepare('SELECT title FROM courses WHERE id=? AND brand_id=?')
          .get(c.course_id, c.brand_id);
        services.replies.commit(c, m, {
          mode: services.replies.settings(c.brand_id).mode,
          intent: 'price',
          confidence: 1,
          reply: reportedOnly
            ? 'Te paso con un asesor para que localice la credencial en el chat y te confirme el precio de estudiante para ' +
              title +
              '.'
            : 'Recibí tu archivo. Te paso con un asesor para que revise tu credencial y te confirme el precio de estudiante para ' +
              title +
              '.',
          sources: [
            {
              type: reportedOnly ? 'student_document_reported' : 'student_document',
              studentDocumentCourse: c.course_id,
              messageId: m.id,
            },
          ],
          skillDecision: skillTrace(
            'tarifa_por_perfil',
            'derivar',
            reportedOnly ? 'documento_reportado' : 'documento_recibido',
          ),
          handoff: true,
          flow: { end: true },
          reason: reportedOnly
            ? 'El alumno refiere haber enviado su credencial. El asesor debe localizarla antes de confirmar la tarifa.'
            : 'Documento escolar recibido en el chat; el asesor revisa el archivo y confirma la tarifa del curso.',
        });
        return { done: true };
      },
    });
    return {};
  },
};

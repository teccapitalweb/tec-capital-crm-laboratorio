// Respuestas flojas de la octava ronda de pruebas del flujo de GlobalVet del 11 dic 2026
// (docs/PLAN_RESPUESTAS_DE_VENTA.md, «Respuestas flojas de la octava ronda»), con casos vecinos que no cambian:
//  · «¿Quién es la doctora que lo da?» dice el docente de la apertura (antes iba a la IA con otra respuesta de respaldo).
//  · «¿Sirve para dueños de mascotas o sólo veterinarios?» contesta con la ficha del curso cuando ésta nombra ese perfil.
//  · «Regreso de vacaciones el 20» contesta con la grabación, sin un «Sí.» suelto (antes volvía a mandar la ficha).
//  · «¿Hacen cursos presenciales?» usa lo aprobado de modalidad, igual que «¿es presencial?».
// Las preguntas del conocimiento son las de la marca; las respuestas, cortas e inventadas, sin datos de nadie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './helpers/server.mjs';
import { call, openDb, registerAdmin } from './helpers/crm.mjs';

test('respuestas flojas de la octava ronda', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-flujo8-'));
  const code = randomUUID();
  const server = await startServer({ dir, env: { ADMIN_INVITE_CODE: code, AI_PROVIDER: '' } });
  const db = openDb(dir);
  t.after(async () => {
    db.close();
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { origin } = server;
  const admin = await registerAdmin(origin, code);
  db.prepare("UPDATE knowledge_entries SET status='archived' WHERE brand_id='globalvet'").run();
  let at = Date.now();
  const knowledge = (topic, question, answer, course = null) =>
    db
      .prepare(
        "INSERT INTO knowledge_entries(id,brand_id,course_id,topic,question,variants,answer,status,created_at,updated_at) VALUES(?,'globalvet',?,?,?,'[]',?,'approved',?,?)",
      )
      .run(randomUUID(), course, topic, question, answer, at, (at += 1000));
  knowledge(
    'recording',
    '¿Si no puedo asistir, queda grabado?',
    'Sí. Cada sesión se graba y la grabación se comparte con el grupo al terminar.',
  );
  knowledge(
    'modality',
    '¿El curso es en línea o presencial?',
    'Las sesiones son en vivo por Google Meet, con el ponente en tiempo real.',
  );
  knowledge(
    'requirements',
    '¿Puedo tomarlo si soy estudiante o no soy veterinario?',
    'Sí. Nuestros cursos están pensados para veterinarios, estudiantes y técnicos.',
  );
  knowledge(
    'general',
    '¿Para quién es este curso y qué voy a aprender?',
    'Es para productores, criadores y dueños de aves de traspatio. Nivel básico.',
    'aves',
  );
  knowledge(
    'certificate',
    '¿El certificado tiene validez oficial?',
    'Al terminar recibes un certificado digital con código QR y folio.',
  );
  db.prepare("UPDATE editions SET instructor='MVZ Docente de Prueba' WHERE course_id='aves'").run();
  const sim = async text =>
    (await call(origin, '/api/replies/test', { cookie: admin, body: { brandId: 'globalvet', text, courseId: 'aves' } }))
      .result;

  // ---- el docente: su nombre del catálogo, no la validez del certificado
  const doctora = await sim('quien es la doctora que lo da? tiene experiencia?');
  assert.match(doctora.reply, /lo imparte \*MVZ Docente de Prueba\*/, doctora.reason);
  assert.doesNotMatch(doctora.reply, /certificado/, doctora.reply);
  const quien = await sim('quien da el curso?');
  assert.match(quien.reply, /MVZ Docente de Prueba/, 'quién da el curso sigue igual');
  const soy = await sim('soy doctora, me sirve?');
  assert.doesNotMatch(soy.reply ?? '', /lo imparte/, 'decir que es doctora no pregunta por el docente');

  // ---- para quién es: la ficha del curso cuando nombra el perfil que se pregunta
  const duenos = await sim('sirve para dueños de mascotas o solo veterinarios?');
  assert.match(duenos.reply, /dueños de aves de traspatio/, duenos.reason);
  const estudiantes = await sim('es para medicos veterinarios o tambien estudiantes?');
  assert.match(
    estudiantes.reply,
    /veterinarios, estudiantes y técnicos/,
    'si la ficha no nombra el perfil, sigue la general',
  );

  // ---- vacaciones o viaje: la grabación, sin «Sí.» suelto ni la ficha otra vez
  const vacaciones = await sim('me interesa pero es el 18 de enero y regreso de vacaciones el 20');
  assert.match(vacaciones.reply, /^¡Sin problema! Cada sesión se graba/, vacaciones.reason);
  assert.doesNotMatch(vacaciones.reply, /Inicio|Precio/, vacaciones.reply);
  const grabado = await sim('si no puedo asistir queda grabado?');
  assert.match(grabado.reply, /^Sí\. Cada sesión se graba/, 'la pregunta por la grabación sigue igual');
  const interesa = await sim('hola quiero informacion del curso');
  assert.match(interesa.reply, /Inicio/, 'pedir información sigue dando la ficha');

  // ---- presenciales: lo aprobado de modalidad
  const presenciales = await sim('hacen cursos presenciales?');
  assert.match(presenciales.reply, /Google Meet/, presenciales.reason);
  const presencial = await sim('es presencial?');
  assert.match(presencial.reply, /Google Meet/, '«¿es presencial?» sigue igual');
});

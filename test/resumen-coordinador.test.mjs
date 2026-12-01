// Resumen del coordinador (IA) (server/lib/coordinator-summary.mjs): las funciones que arman los datos ciertos y el
// prompt son puras. Se comprueba que sólo usan lo que trae la ficha (sin inventar), que cuentan bien inscritos y accesos,
// que nombran a quienes les faltan accesos y de dónde vinieron, y que un objeto JSON no se toma como informe. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryFacts, buildSystem, buildUser, sanitize, looksLikeJson } from '../server/lib/coordinator-summary.mjs';

const ficha = {
  edition: {
    courseTitle: 'Plan sanitario para aves',
    name: 'Edición general',
    runLabel: 'Abierta',
    starts_at: Date.UTC(2026, 10, 28),
    min_students: 8,
    missing: 3,
    group_url: '',
  },
  enrollments: [
    { status: 'enrolled', delivered: true, seller: 'Dirección de prueba', contact_name: 'Paola Méndez' },
    { status: 'enrolled', delivered: true, seller: 'Asistente', contact_name: 'Michael Torres' },
    { status: 'enrolled', delivered: false, seller: 'Laura', contact_name: 'Rosa Lira' },
    { status: 'enrolled', delivered: false, seller: 'Laura', contact_name: 'Ana Villarreal' },
    { status: 'enrolled', delivered: true, seller: 'Dirección de prueba', contact_name: 'Carlos Gómez' },
    { status: 'cancelled', delivered: false, seller: 'Laura', contact_name: 'Pedro Baja' },
  ],
  sessions: [{ status: 'scheduled' }, { status: 'cancelled' }],
};

test('los datos del resumen salen sólo de la ficha (sin inventar)', () => {
  const f = summaryFacts(ficha);
  assert.equal(f.enrolled, 5); // la baja no cuenta
  assert.equal(f.withAccess, 3);
  assert.deepEqual(f.withoutAccessNames, ['Rosa', 'Ana']); // sólo el primer nombre, sólo los que faltan y están inscritos
  assert.equal(f.byAssistant, 1); // Michael llegó por el bot
  assert.deepEqual([...f.sellers].sort(), ['Dirección de prueba', 'Laura']); // sin «Asistente», sin repetir
  assert.equal(f.hasGroup, false);
  assert.equal(f.sessionsScheduled, 1); // la cancelada no cuenta
  assert.equal(f.missing, 3);
});

test('el turno del usuario enlista los datos ciertos y nada más', () => {
  const f = summaryFacts(ficha);
  const u = buildUser(f, 'sábado 28 de noviembre de 2026');
  assert.match(u, /Plan sanitario para aves · Edición general/);
  assert.match(u, /Inicio: sábado 28 de noviembre de 2026/);
  assert.match(u, /Inscritos: 5 de 8 del mínimo \(faltan 3 para abrir el grupo\)/);
  assert.match(u, /Con sus accesos: 3 de 5/);
  assert.match(u, /Les faltan sus accesos: Rosa, Ana/);
  assert.match(u, /llegó por el asistente/);
  assert.match(u, /Enlace del grupo de WhatsApp: todavía sin cargar/);
  assert.match(u, /Sesiones programadas: 1/);
});

test('sin mínimo definido y con el grupo cargado lo dice bien', () => {
  const f = summaryFacts({
    ...ficha,
    edition: { ...ficha.edition, min_students: 0, missing: 0, group_url: 'https://chat.whatsapp.com/x' },
  });
  const u = buildUser(f, '');
  assert.match(u, /Inscritos: 5 \(sin mínimo definido\)/);
  assert.doesNotMatch(u, /Inicio:/); // sin fecha no se inventa el renglón
  assert.match(u, /Enlace del grupo de WhatsApp: cargado/);
});

test('el sistema fija las reglas y no mete datos de negocio', () => {
  const s = buildSystem('GlobalVet');
  assert.match(s, /apoyo del coordinador académico de GlobalVet/);
  assert.match(s, /Usa SÓLO los datos que te doy/);
  assert.match(s, /Nunca inventes/);
});

test('un objeto JSON no es un informe; sanitize recorta y quita comillas', () => {
  assert.equal(looksLikeJson('{"answer":"x"}'), true);
  assert.equal(looksLikeJson('Vas 5 de 8 inscritos.'), false);
  assert.equal(sanitize('  «Hola»  '), 'Hola');
});

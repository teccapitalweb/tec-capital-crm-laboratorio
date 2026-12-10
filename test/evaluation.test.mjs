import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { grade, actionOf } from '../server/evaluation.mjs';
import { DEMO_CASES } from '../server/evaluation-schema.mjs';
import { createAiProvider } from '../server/ai-provider.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';

test('el proveedor distingue una llamada real a Claude de un borrador vacío por error, sin clave o por tope', async () => {
  const input = {
      brand: { name: 'M' },
      course: { title: 'C' },
      edition: { name: 'E' },
      question: '¿Algo?',
      knowledge: [],
    },
    quiet = { error() {} };
  const noKey = await createAiProvider({ env: { AI_PROVIDER: 'claude' }, log: quiet }).draft(input);
  assert.equal(noKey.called, false);
  assert.match(noKey.reason, /sin credenciales/i);
  const capped = createAiProvider({ env: { AI_PROVIDER: 'claude', ANTHROPIC_API_KEY: 'sk-prueba' }, log: quiet });
  capped.useBudget({ check: () => 'Se alcanzó el tope mensual.', record() {} });
  const r = await capped.draft(input);
  assert.equal(r.called, false);
  assert.equal(r.text, null);
  assert.match(r.reason, /tope/);
  const sim = await createAiProvider({ env: {}, log: quiet }).draft({ ...input, knowledge: [] });
  assert.equal(sim.called, false, 'el motor simulado nunca cuenta como llamada a la IA');
});

test('calificación de un caso: intención, acción, fuente y texto', () => {
  const r = {
    mode: 'templates',
    intent: 'price',
    handoff: false,
    sources: [{ type: 'catalogue' }],
    reply: 'El precio de ejemplo es $379.00 MXN',
  };
  assert.deepEqual(
    grade(
      {
        expect_intent: 'price',
        expect_action: 'replied',
        expect_source: 'catalogue',
        must_include: '$',
        must_exclude: 'gratis',
      },
      r,
    ),
    [],
  );
  const f = grade(
    {
      expect_intent: 'schedule',
      expect_action: 'escalated',
      expect_source: 'knowledge',
      must_include: 'fecha',
      must_exclude: '$',
    },
    r,
  );
  assert.equal(f.length, 5);
  assert.match(f[0], /intención/);
  assert.match(f[1], /acción/);
  assert.match(f[2], /fuente/);
  assert.deepEqual(grade({ expect_source: 'none' }, { ...r, sources: [] }), []);
  assert.equal(grade({ expect_source: 'none' }, r).length, 1);
  assert.equal(actionOf({ mode: 'off' }), 'skipped');
  assert.equal(actionOf({ mode: 'suggest' }), 'suggested');
  assert.equal(actionOf({ mode: 'templates', handoff: true }), 'escalated');
  assert.equal(actionOf({ mode: 'autonomous', handoff: false }), 'replied');
  // «Sugerir»: el borrador cuenta como respuesta (el asesor sólo decide si lo envía); escalar sigue siendo escalar
  const s = { ...r, mode: 'suggest' };
  assert.equal(actionOf(s), 'suggested');
  assert.deepEqual(
    grade({ expect_intent: 'price', expect_action: 'replied', expect_source: 'catalogue', must_include: '$' }, s),
    [],
  );
  assert.deepEqual(grade({ expect_action: 'suggested' }, s), []);
  assert.equal(grade({ expect_action: 'escalated' }, s).length, 1);
  assert.equal(grade({ expect_action: 'replied' }, { ...s, handoff: true }).length, 1);
  assert.deepEqual(grade({ expect_action: 'escalated' }, { ...s, handoff: true }), []);
  // curso sin edición disponible: la causa sale primero
  const nd = {
    mode: 'suggest',
    intent: 'greeting',
    handoff: true,
    sources: [{ type: 'catalogue' }],
    reply: 'La edición ya no tiene cupo. Un asesor puede ayudarte a revisar otra edición disponible.',
    reason: 'La edición no está disponible según el catálogo.',
  };
  assert.match(
    grade({ expect_intent: 'greeting', expect_source: 'template' }, nd)[0],
    /catálogo: el curso de la simulación no tiene una edición disponible/,
  );
  assert.equal(DEMO_CASES.length, 18);
});

test('banco de evaluación por API: siembra, casos, ejecución con el nivel vigente, historial, alcance y permisos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-evaluation-')),
    code = randomUUID(),
    password = 'Password-evaluation-2026!';
  let logs = '';
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dir,
      ADMIN_INVITE_CODE: code,
      APP_ORIGIN: '',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(logs)), 10000);
    server.stderr.on('data', b => (logs += b));
    server.stdout.on('data', b => {
      const m = String(b).match(/http:\/\/127.0.0.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    server.once('exit', () => {
      clearTimeout(timer);
      reject(Error(logs));
    });
  });
  t.after(async () => {
    if (server.exitCode === null)
      await new Promise(r => {
        server.once('exit', r);
        server.kill();
      });
    await rm(dir, { recursive: true, force: true });
  });
  async function call(path, cookie = '', body, method = body === undefined ? 'GET' : 'POST', expected = 200) {
    const r = await fetch(origin + path, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, expected, path + ': ' + JSON.stringify(result));
    return { ...result, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  }
  const admin = await call('/api/auth/register', '', {
      username: 'admin',
      name: 'Administración',
      password,
      inviteCode: code,
    }),
    client = await call('/api/auth/register', '', { username: 'cliente', name: 'Cliente', password });
  assert.equal((await fetch(origin + '/evaluation.js')).status, 200);

  // siembra: 18 casos por marca inicial; permisos
  const all = await call('/api/evaluation/cases', admin.cookie);
  assert.equal(all.cases.length, 18 * 3);
  assert.ok(all.intents.includes('price') && all.actions.length === 4 && all.sources.length === 4);
  assert.equal((await call('/api/evaluation/cases?brand=globalvet', admin.cookie)).cases.length, 18);
  await call('/api/evaluation/cases', client.cookie, undefined, 'GET', 403);
  await call('/api/evaluation/brands/globalvet/run', client.cookie, {}, 'POST', 403);

  // ejecución con el nivel vigente (plantillas): todos los casos sembrados pasan
  const run = (await call('/api/evaluation/brands/globalvet/run', admin.cookie, {})).run;
  assert.equal(run.total, 18);
  assert.equal(run.passed, 18, JSON.stringify(run.results.filter(r => !r.pass).map(r => [r.title, r.failures])));
  assert.equal(run.score, 100);
  assert.equal(run.mode, 'templates');
  assert.equal(run.provider, 'simulated');
  const price = run.results.find(r => r.title === 'Pregunta el precio');
  assert.equal(price.got.intent, 'price');
  assert.ok(price.got.reply.includes('$'));
  assert.deepEqual(price.got.sources, ['catalogue']);
  assert.equal(
    run.results.find(r => r.title === 'Quiere inscribirse').got.action,
    'escalated',
    'sin venta activa la inscripción pasa a persona',
  );
  assert.equal(price.courseId, null, 'sin curso nombrado, la simulación corre contra el primero activo');
  const listed = (await call('/api/evaluation/cases?brand=globalvet', admin.cookie)).cases;
  assert.ok(listed.every(c => c.last?.pass === true));

  // caso nuevo que falla a propósito, edición con revisión, archivo y exclusión del siguiente corrido
  await call('/api/evaluation/cases', admin.cookie, { brandId: 'globalvet', inputText: 'Hola' }, 'POST', 400);
  await call(
    '/api/evaluation/cases',
    admin.cookie,
    { brandId: 'globalvet', inputText: 'Hola', expectIntent: 'inventada' },
    'POST',
    400,
  );
  await call(
    '/api/evaluation/cases',
    admin.cookie,
    { brandId: 'no-existe', inputText: 'Hola', expectIntent: 'price' },
    'POST',
    404,
  );
  const bad = (
    await call(
      '/api/evaluation/cases',
      admin.cookie,
      {
        brandId: 'globalvet',
        title: 'Saludo que espera precio',
        inputText: 'Hola buenas',
        expectIntent: 'price',
        mustInclude: 'certificado',
      },
      'POST',
      201,
    )
  ).case;
  assert.equal(bad.status, 'active');
  assert.equal(bad.revision, 1);
  const run2 = (await call('/api/evaluation/brands/globalvet/run', admin.cookie, {})).run;
  assert.equal(run2.total, 19);
  assert.equal(run2.passed, 18);
  const failed = run2.results.find(r => r.caseId === bad.id);
  assert.equal(failed.pass, false);
  assert.equal(failed.failures.length, 2);
  assert.match(failed.failures[0], /esperaba «price», obtuvo «greeting»/);
  assert.equal(
    (await call('/api/evaluation/cases?brand=globalvet', admin.cookie)).cases.find(c => c.id === bad.id).last.pass,
    false,
  );
  await call(
    '/api/evaluation/cases/' + bad.id,
    admin.cookie,
    { expectedRevision: 5, expectIntent: 'greeting' },
    'PATCH',
    409,
  );
  const fixed = (
    await call(
      '/api/evaluation/cases/' + bad.id,
      admin.cookie,
      { expectedRevision: 1, expectIntent: 'greeting', mustInclude: '' },
      'PATCH',
    )
  ).case;
  assert.equal(fixed.expect_intent, 'greeting');
  assert.equal(fixed.must_include, null);
  assert.equal(fixed.revision, 2);
  const run3 = (await call('/api/evaluation/brands/globalvet/run', admin.cookie, {})).run;
  assert.equal(run3.passed, 19);
  await call('/api/evaluation/cases/' + bad.id + '/archive', client.cookie, {}, 'POST', 403);
  assert.equal((await call('/api/evaluation/cases/' + bad.id + '/archive', admin.cookie, {})).case.status, 'archived');
  assert.equal((await call('/api/evaluation/brands/globalvet/run', admin.cookie, {})).run.total, 18);
  assert.equal((await call('/api/evaluation/cases/' + bad.id + '/restore', admin.cookie, {})).case.status, 'active');

  // el banco refleja el nivel de la marca: en «sugerir» el borrador cuenta como respuesta y el banco sigue pasando (antes fallaba siempre, y la IA no podía llegar al 85 %)
  const rs = (await call('/api/replies/settings', admin.cookie)).settings.find(x => x.brand_id === 'odonteck');
  await call(
    '/api/replies/brands/odonteck',
    admin.cookie,
    { mode: 'suggest', providerEnabled: false, expectedRevision: rs.revision },
    'PATCH',
  );
  const suggest = (await call('/api/evaluation/brands/odonteck/run', admin.cookie, {})).run;
  assert.equal(suggest.mode, 'suggest');
  assert.equal(
    suggest.passed,
    suggest.total,
    JSON.stringify(suggest.results.filter(r => !r.pass).map(r => [r.title, r.failures])),
  );
  assert.equal(suggest.results.find(r => r.title === 'Pregunta el precio').got.action, 'suggested');

  // historial y detalle; marca sin acceso y ejecución vacía
  const runs = (await call('/api/evaluation/brands/globalvet/runs', admin.cookie)).runs;
  assert.equal(runs.length, 4);
  assert.equal(runs[0].total, 18);
  assert.equal(runs[0].actor_name, 'Administración');
  assert.equal((await call('/api/evaluation/runs/' + runs[1].id, admin.cookie)).run.results.length, 19);
  assert.equal(runs[3].total, 18);
  await call('/api/evaluation/runs/' + randomUUID(), admin.cookie, undefined, 'GET', 404);
  const brand = (await call('/api/brands', admin.cookie, { name: 'Marca Eval', description: 'prueba' }, 'POST', 201))
    .id;
  assert.equal(
    (await call('/api/evaluation/cases?brand=' + brand, admin.cookie)).cases.length,
    18,
    'una marca nueva recibe la siembra',
  );
  // sin curso indicado, la simulación usa el primer curso (por título) con edición disponible: si el primero quedó en borrador, salta al siguiente en vez de escalar todo
  {
    const d2 = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
    try {
      const cs = d2
        .prepare('SELECT id,title FROM courses WHERE brand_id=? AND active=1 ORDER BY title')
        .all('globalvet');
      assert.ok(cs.length >= 2, 'la base de práctica trae al menos dos cursos en GlobalVet');
      const ok = await call('/api/replies/test', admin.cookie, { brandId: 'globalvet', text: '¿Cuánto cuesta?' });
      assert.equal(ok.result.handoff, false);
      d2.prepare("UPDATE editions SET status='draft' WHERE course_id=?").run(cs[0].id);
      const skip = await call('/api/replies/test', admin.cookie, { brandId: 'globalvet', text: '¿Cuánto cuesta?' });
      assert.equal(skip.result.handoff, false, 'salta el curso sin edición disponible');
      assert.doesNotMatch(skip.result.reason, /no está disponible/);
      d2.prepare(
        "UPDATE editions SET status='draft' WHERE course_id IN (SELECT id FROM courses WHERE brand_id='globalvet')",
      ).run();
      const none = await call('/api/replies/test', admin.cookie, { brandId: 'globalvet', text: '¿Cuánto cuesta?' });
      assert.ok(none.result.task && !none.result.handoff, 'sin edición disponible: aviso por dentro');
      assert.match(none.result.reason, /no está disponible/);
    } finally {
      d2.close();
    }
  }
  const d = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  try {
    assertSchemaCurrent(d);
    assert.equal(d.prepare('SELECT count(*) n FROM eval_runs').get().n, 5);
  } finally {
    d.close();
  }
  // un caso sin curso corre contra el curso que NOMBRA su mensaje («el curso de aves»), como el asistente real (course-match);
  // así una respuesta ligada a un curso sí cuenta en su caso. El curso explícito del caso manda sobre el nombrado.
  const aves = (
    await call(
      '/api/evaluation/cases',
      admin.cookie,
      {
        brandId: 'globalvet',
        title: 'Nombra un curso',
        inputText: '¿Cuánto cuesta el curso de aves?',
        expectIntent: 'price',
      },
      'POST',
      201,
    )
  ).case;
  const routed = (await call('/api/evaluation/brands/globalvet/run', admin.cookie, {})).run.results;
  assert.equal(routed.find(r => r.caseId === aves.id).courseId, 'aves', 'corre contra el curso que nombra');
  assert.equal(
    routed.find(r => r.title === 'Pregunta el precio').courseId,
    null,
    'sin curso nombrado, el primero activo',
  );
  assert.equal(logs.includes('failed'), false, logs);
});

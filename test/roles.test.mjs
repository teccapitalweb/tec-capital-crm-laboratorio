// Roles con permisos acotados por persona (docs/PLAN_ROLES.md). Se comprueba: la migración (tabla roles, tres roles de
// fábrica y users.team_role_id); el módulo por API (sólo administración; la validación rechaza permisos no asignables;
// crear, editar con revisión, asignar y borrar); y, lo más importante, el ENFORCEMENT de server/lib/access.mjs:
// administración lo tiene todo, un asesor SIN rol conserva el conjunto de siempre, un rol acotado BLOQUEA lo que no tiene
// y un rol puede CONCEDER un permiso que el asesor no traía; al quitar el rol, vuelve al conjunto de siempre. Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createAccess } from '../server/lib/access.mjs';
import { ASSIGNABLE } from '../server/lib/permissions.mjs';
import { assertSchemaCurrent } from './helpers/schema.mjs';

test('roles pro: migración, módulo y enforcement de permisos por persona', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crm-roles-')),
    code = randomUUID(),
    password = 'Password-roles-2026!';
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
  });
  const agent = await call('/api/auth/register', '', { username: 'asesor', name: 'Asesora', password });
  const inv = await call(
    '/api/team/invites',
    admin.cookie,
    { username: 'asesor', brandIds: ['globalvet'] },
    'POST',
    201,
  );
  await call('/api/team/accept', agent.cookie, { token: inv.token });
  const client = await call('/api/auth/register', '', { username: 'cliente', name: 'Cliente', password });

  // ---- migración
  {
    const d = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
    try {
      assertSchemaCurrent(d);
      const cols = d
        .prepare('PRAGMA table_info(users)')
        .all()
        .map(c => c.name);
      assert.ok(cols.includes('team_role_id'), 'users tiene team_role_id');
      const builtin = d
        .prepare('SELECT name FROM roles WHERE builtin=1 ORDER BY name')
        .all()
        .map(r => r.name);
      assert.deepEqual(builtin.sort(), ['Coordinador', 'Sólo atención', 'Vendedor']);
    } finally {
      d.close();
    }
  }

  // ---- módulo (sólo administración)
  await call('/api/roles', agent.cookie, undefined, 'GET', 403);
  await call('/api/roles', client.cookie, undefined, 'GET', 403);
  const ov = await call('/api/roles', admin.cookie);
  assert.equal(ov.canManage, true);
  assert.equal(ov.roles.length, 3);
  assert.ok(ov.permissions.some(g => g.group === 'Ventas'));
  const asesora = ov.members.find(m => m.name === 'Asesora');
  assert.ok(asesora && asesora.teamRoleId === null, 'la asesora empieza sin rol (asesor completo)');
  assert.equal(ov.defaultCount, 1);

  // la validación rechaza permisos que no se pueden asignar a un rol
  await call('/api/roles', admin.cookie, { name: 'Malo', permissions: ['team.roles'] }, 'POST', 400);
  await call('/api/roles', admin.cookie, { name: 'Malo', permissions: ['company.data.delete'] }, 'POST', 400);
  await call('/api/roles', admin.cookie, { name: '', permissions: [] }, 'POST', 400);

  // crear un rol «Sin cobro» (atiende pero no cobra)
  const { role } = await call(
    '/api/roles',
    admin.cookie,
    { name: 'Sin cobro', permissions: ['inbox.view', 'inbox.reply'] },
    'POST',
    201,
  );
  assert.equal(role.name, 'Sin cobro');
  assert.equal(role.count, 0);
  // editar con revisión: la vieja da 409
  await call(
    '/api/roles/' + role.id,
    admin.cookie,
    { name: 'Sin cobro', permissions: ['inbox.view'], expectedRevision: 99 },
    'PUT',
    409,
  );
  const edited = await call(
    '/api/roles/' + role.id,
    admin.cookie,
    { name: 'Sin cobro', permissions: ['inbox.view', 'inbox.reply', 'inbox.note'], expectedRevision: role.revision },
    'PUT',
  );
  assert.equal(edited.role.permissions.length, 3);
  // asignarlo a la asesora
  await call('/api/roles/members/' + asesora.id, admin.cookie, { teamRoleId: role.id }, 'PUT');
  const ov2 = await call('/api/roles', admin.cookie);
  assert.equal(ov2.roles.find(r => r.id === role.id).count, 1);
  assert.equal(ov2.defaultCount, 0);

  // ---- enforcement (unidad, sobre la misma base migrada)
  const d = new DatabaseSync(join(dir, 'laboratorio.sqlite'), { timeout: 5000 });
  try {
    const access = createAccess({ db: d, crm: { canBrand: () => true } });
    const uid = u => d.prepare('SELECT id FROM users WHERE username=?').get(u).id;
    const A = { id: uid('admin') },
      S = { id: uid('asesor') },
      C = { id: uid('cliente') };

    // administración lo tiene todo (incluso un permiso de empresa a nivel compañía)
    assert.equal(access.can(A, 'company.data.export', { company: true }), true);
    // un cliente, nada
    assert.equal(access.can(C, 'inbox.view'), false);

    // la asesora tiene el rol «Sin cobro» (inbox.view/reply/note): atiende pero NO cobra
    assert.equal(access.can(S, 'inbox.view'), true);
    assert.equal(access.can(S, 'sales.charge'), false, 'el rol no incluye cobrar');
    assert.equal(access.can(S, 'contacts.phone'), false, 'el rol tampoco ve el teléfono completo');

    // un rol puede CONCEDER un permiso que un asesor no trae de serie (automation.manage)
    const superId = randomUUID(),
      now = Date.now();
    d.prepare(
      'INSERT INTO roles(id,name,permissions,builtin,revision,created_by,created_at,updated_at) VALUES(?,?,?,0,1,NULL,?,?)',
    ).run(superId, 'Supervisor', JSON.stringify(['inbox.view', 'sales.charge', 'automation.manage']), now, now);
    d.prepare("UPDATE users SET team_role_id=? WHERE username='asesor'").run(superId);
    assert.equal(access.can(S, 'automation.manage'), true, 'el rol concede un permiso extra');
    assert.equal(access.can(S, 'sales.charge'), true);

    // sin rol: vuelve al conjunto de siempre de un asesor (cobra, pero no automatiza)
    d.prepare("UPDATE users SET team_role_id=NULL WHERE username='asesor'").run();
    assert.equal(access.can(S, 'sales.charge'), true, 'sin rol, conserva lo de siempre');
    assert.equal(access.can(S, 'automation.manage'), false, 'sin rol, no tiene automatización');
    assert.equal(access.can(S, 'inbox.view'), true);

    // el conjunto asignable no deja colar permisos de administración de la empresa
    assert.ok(!ASSIGNABLE.includes('company.data.delete'));
    assert.ok(!ASSIGNABLE.includes('team.roles'));
    assert.ok(ASSIGNABLE.includes('sales.charge'));
  } finally {
    d.close();
  }

  // ---- enforcement end-to-end (HTTP): un rol acotado bloquea las rutas LEGADAS de crm/payments, que antes sólo
  // validaban la marca (requireBrand). Aquí, un rol sin «Crear contactos» ni «oportunidades» responde 403 en la ruta
  // legada POST /api/crm/contacts; sin rol, el mismo asesor sí puede crear (201). Así la promesa del rol es real.
  const sinAlta = (
    await call(
      '/api/roles',
      admin.cookie,
      { name: 'Sólo atención demo', permissions: ['inbox.view', 'inbox.reply'] },
      'POST',
      201,
    )
  ).role;
  await call('/api/roles/members/' + asesora.id, admin.cookie, { teamRoleId: sinAlta.id }, 'PUT');
  await call('/api/crm/contacts', agent.cookie, { brandId: 'globalvet', name: 'Prueba Rol' }, 'POST', 403);
  await call('/api/roles/members/' + asesora.id, admin.cookie, { teamRoleId: null }, 'PUT');
  await call('/api/crm/contacts', agent.cookie, { brandId: 'globalvet', name: 'Prueba Rol' }, 'POST', 201);

  // borrar el rol: quien lo tenía vuelve a «asesor completo»
  await call('/api/roles/members/' + asesora.id, admin.cookie, { teamRoleId: role.id }, 'PUT');
  await call('/api/roles/' + role.id, admin.cookie, undefined, 'DELETE');
  const ov3 = await call('/api/roles', admin.cookie);
  assert.ok(!ov3.roles.some(r => r.id === role.id), 'el rol ya no existe');
  assert.equal(ov3.members.find(m => m.name === 'Asesora').teamRoleId, null, 'la asesora quedó sin rol');
});

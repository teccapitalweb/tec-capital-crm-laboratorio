// Roles con permisos acotados por persona (docs/PLAN_ROLES.md). Administración define roles (un paquete de permisos del
// catálogo) y asigna uno a cada asesor en Ajustes → Roles. Quien no tiene rol conserva todo lo de un asesor de hoy; el
// enforcement vive en server/lib/access.mjs. Aquí sólo se administran los roles y las asignaciones; todo exige `team.roles`
// (sólo administración). Los permisos que un rol puede incluir están acotados a `ASSIGNABLE` (operativos por marca).
//
// Rutas (con sesión):
//   GET    /api/roles                     catálogo de permisos asignables, roles con su conteo, y el equipo con su rol
//   POST   /api/roles                     {name, permissions[]} → crea un rol
//   PUT    /api/roles/:id                 {name, permissions[], expectedRevision} → edita un rol
//   DELETE /api/roles/:id                 borra el rol; quien lo tenía vuelve a «asesor completo»
//   PUT    /api/roles/members/:userId     {teamRoleId|null} → asigna (o quita) el rol de una persona del equipo
import { randomUUID } from 'node:crypto';
import { PERMISSIONS, ASSIGNABLE, isAssignable } from '../../lib/permissions.mjs';

const UUID = '([a-f0-9-]{36})';
const MANAGE = 'team.roles';
const MAX_NAME = 60;

// El catálogo de permisos asignables, agrupado y en el orden del catálogo, para la pantalla.
function groupedAssignable() {
  const order = [];
  const byGroup = new Map();
  for (const key of ASSIGNABLE) {
    const { group, label } = PERMISSIONS[key];
    if (!byGroup.has(group)) {
      byGroup.set(group, []);
      order.push(group);
    }
    byGroup.get(group).push({ key, label });
  }
  return order.map(group => ({ group, items: byGroup.get(group) }));
}

function cleanPermissions(input, fail) {
  if (!Array.isArray(input)) throw fail(400, 'Los permisos son una lista.', { field: 'permissions' });
  const out = [];
  const seen = new Set();
  for (const key of input) {
    if (typeof key !== 'string' || !isAssignable(key))
      throw fail(400, 'Hay un permiso que no se puede asignar a un rol.', {
        field: 'permissions',
        code: 'bad_permission',
      });
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function cleanName(input, fail) {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name) throw fail(400, 'El rol necesita un nombre.', { field: 'name' });
  if (name.length > MAX_NAME) throw fail(400, 'El nombre admite hasta ' + MAX_NAME + ' caracteres.', { field: 'name' });
  return name;
}

export default {
  name: 'roles',
  create(host) {
    const { db, fail, json, body, audit, broadcast, transaction } = host;
    const now = () => Date.now();

    const parse = raw => {
      try {
        const a = JSON.parse(raw);
        return Array.isArray(a) ? a.filter(k => typeof k === 'string') : [];
      } catch {
        return [];
      }
    };
    const roleById = id => db.prepare('SELECT * FROM roles WHERE id=?').get(id);
    const countFor = id => db.prepare("SELECT count(*) n FROM users WHERE role='agent' AND team_role_id=?").get(id).n;
    const roleView = r => ({
      id: r.id,
      name: r.name,
      builtin: r.builtin === 1,
      revision: r.revision,
      permissions: parse(r.permissions),
      count: countFor(r.id),
    });
    const brandsOf = userId =>
      db
        .prepare(
          'SELECT b.name FROM brands b JOIN brand_members m ON m.brand_id=b.id WHERE m.user_id=? ORDER BY b.created_at,b.id',
        )
        .all(userId)
        .map(row => row.name);

    // Sólo administración: la pantalla y todas las acciones piden `team.roles` a nivel de empresa.
    const requireManage = user => host.access.require(user, MANAGE, { company: true });

    function overview(user) {
      requireManage(user);
      const roles = db.prepare('SELECT * FROM roles ORDER BY builtin DESC,name').all().map(roleView);
      const members = db
        .prepare("SELECT id,name,team_role_id FROM users WHERE role='agent' AND COALESCE(disabled,0)=0 ORDER BY name")
        .all()
        .map(u => ({ id: u.id, name: u.name, teamRoleId: u.team_role_id || null, brands: brandsOf(u.id) }));
      return {
        canManage: true,
        permissions: groupedAssignable(),
        roles,
        members,
        defaultCount: members.filter(m => !m.teamRoleId).length,
      };
    }

    function create(user, input) {
      requireManage(user);
      const name = cleanName(input.name, fail);
      const permissions = cleanPermissions(input.permissions, fail);
      const id = randomUUID();
      const t = now();
      db.prepare(
        'INSERT INTO roles(id,name,permissions,builtin,revision,created_by,created_at,updated_at) VALUES(?,?,?,0,1,?,?,?)',
      ).run(id, name, JSON.stringify(permissions), user.id, t, t);
      audit(user, 'roles.create', id);
      broadcast('crm', null, {});
      return { role: roleView(roleById(id)) };
    }

    function update(user, id, input) {
      requireManage(user);
      const current = roleById(id);
      if (!current) throw fail(404, 'Rol no encontrado.', { code: 'not_found' });
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision !== current.revision)
        throw fail(409, 'El rol cambió. Recarga la pantalla.', { code: 'stale_record' });
      const name = cleanName(input.name, fail);
      const permissions = cleanPermissions(input.permissions, fail);
      const changed = db
        .prepare('UPDATE roles SET name=?,permissions=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
        .run(name, JSON.stringify(permissions), now(), id, current.revision).changes;
      if (!changed) throw fail(409, 'El rol cambió. Recarga la pantalla.', { code: 'stale_record' });
      audit(user, 'roles.update', id);
      broadcast('crm', null, {});
      return { role: roleView(roleById(id)) };
    }

    function remove(user, id) {
      requireManage(user);
      const current = roleById(id);
      if (!current) throw fail(404, 'Rol no encontrado.', { code: 'not_found' });
      transaction(db, () => {
        // Quien tenía este rol vuelve a «asesor completo» (sin rol): no se queda sin acceso ni con un rol fantasma.
        db.prepare('UPDATE users SET team_role_id=NULL WHERE team_role_id=?').run(id);
        db.prepare('DELETE FROM roles WHERE id=?').run(id);
      });
      audit(user, 'roles.delete', id);
      broadcast('crm', null, {});
      return { ok: true };
    }

    function assign(user, userId, input) {
      requireManage(user);
      const target = db.prepare('SELECT id,role,COALESCE(disabled,0) disabled FROM users WHERE id=?').get(userId);
      if (!target || target.role !== 'agent' || target.disabled)
        throw fail(404, 'Persona del equipo no encontrada.', { code: 'not_found' });
      const teamRoleId = input.teamRoleId === null || input.teamRoleId === undefined ? null : String(input.teamRoleId);
      if (teamRoleId !== null && !roleById(teamRoleId)) throw fail(404, 'Rol no encontrado.', { code: 'not_found' });
      db.prepare('UPDATE users SET team_role_id=? WHERE id=?').run(teamRoleId, userId);
      audit(user, 'roles.assign', userId);
      broadcast('crm', null, {});
      return { ok: true, teamRoleId };
    }

    return {
      async handle(req, res, path, user) {
        if (path === '/api/roles' && req.method === 'GET') {
          json(res, 200, overview(user));
          return true;
        }
        if (path === '/api/roles' && req.method === 'POST') {
          json(res, 201, create(user, await body(req)));
          return true;
        }
        let x = path.match(new RegExp('^/api/roles/members/' + UUID + '$'));
        if (x && req.method === 'PUT') {
          json(res, 200, assign(user, x[1], await body(req)));
          return true;
        }
        x = path.match(new RegExp('^/api/roles/' + UUID + '$'));
        if (x && req.method === 'PUT') {
          json(res, 200, update(user, x[1], await body(req)));
          return true;
        }
        if (x && req.method === 'DELETE') {
          json(res, 200, remove(user, x[1]));
          return true;
        }
        if (path.startsWith('/api/roles')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};

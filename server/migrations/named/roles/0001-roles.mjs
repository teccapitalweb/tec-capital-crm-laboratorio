// Roles con permisos acotados por persona (docs/PLAN_ROLES.md). Hasta hoy cada persona del equipo era «asesor» con el
// conjunto fijo de siempre; ahora administración puede definir roles (un paquete de permisos del catálogo) y asignar uno
// a cada asesor. Quien no tiene rol asignado (`users.team_role_id` NULL) conserva TODO lo de un asesor de hoy, así nadie
// pierde acceso al activar esto; administración sigue teniendo todo. El enforcement vive en server/lib/access.mjs.
//
//   roles              un rol de la empresa: name, permissions (JSON de claves del catálogo), builtin (de fábrica),
//                      revision (para no pisar un cambio ajeno). Tres roles de fábrica, editables.
//   users.team_role_id el rol de cada persona del equipo; NULL = «asesor completo» (el conjunto de siempre).
import { randomUUID } from 'node:crypto';

// Conjuntos de fábrica, con claves reales del catálogo (server/lib/permissions.mjs). «Vendedor» es el asesor de hoy;
// «Coordinador» no cobra; «Sólo atención» sólo atiende.
const VENDEDOR = [
  'inbox.view',
  'inbox.reply',
  'inbox.note',
  'inbox.take',
  'inbox.resolve',
  'inbox.assistant',
  'inbox.priority',
  'inbox.block',
  'contacts.view',
  'contacts.phone',
  'contacts.create',
  'contacts.edit',
  'contacts.tags.apply',
  'contacts.consent',
  'sales.opportunities',
  'sales.charge',
  'team.view',
];
const COORDINADOR = VENDEDOR.filter(k => k !== 'sales.charge' && k !== 'inbox.block');
const SOLO_ATENCION = [
  'inbox.view',
  'inbox.reply',
  'inbox.note',
  'inbox.take',
  'inbox.resolve',
  'inbox.assistant',
  'inbox.priority',
  'contacts.view',
  'team.view',
];

export default {
  name: 'roles/0001-roles',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE roles(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]',
      builtin INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      created_by TEXT REFERENCES users(id),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`);
    // «asesor completo» no es una fila: es team_role_id NULL (el conjunto de siempre). Los roles de fábrica son los
    // acotados; administración los puede editar o borrar.
    db.exec('ALTER TABLE users ADD COLUMN team_role_id TEXT REFERENCES roles(id)');
    const now = Date.now();
    const insert = db.prepare(
      'INSERT INTO roles(id,name,permissions,builtin,revision,created_by,created_at,updated_at) VALUES(?,?,?,1,1,NULL,?,?)',
    );
    for (const [name, perms] of [
      ['Vendedor', VENDEDOR],
      ['Coordinador', COORDINADOR],
      ['Sólo atención', SOLO_ATENCION],
    ])
      insert.run(randomUUID(), name, JSON.stringify(perms), now, now);
  },
};

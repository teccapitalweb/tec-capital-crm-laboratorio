// Instagram y Facebook (Messenger) reales (docs/PLAN_INSTAGRAM_MESSENGER.md). Una página de Facebook o una cuenta
// profesional de Instagram se asigna a una marca, igual que un número de WhatsApp; la conversación que nace de un
// mensaje suyo guarda con qué cuenta habla y a quién le contesta.
//
//   social_accounts               una fila por página o cuenta de Instagram: account_id (el id que da Meta: el de la
//                                 página o el de la cuenta de Instagram), channel ('facebook' | 'instagram'), page_id (la
//                                 página que la respalda: para Messenger es la misma; para Instagram, la página ligada),
//                                 brand_id, course_id (NULL con multi=1: atiende toda la marca), label, enabled,
//                                 revision, updated_by, created_at, updated_at.
//   conversations.social_account  la página o cuenta de Instagram que atiende la conversación (NULL en las demás).
//   conversations.social_peer     el identificador de la persona que da Meta para esa página o cuenta (PSID o IGSID):
//                                 a quien se le contesta. Nunca es un teléfono.
import { addColumn } from '../../named.mjs';

export default {
  name: 'social/0001-accounts',
  // después del ciclo de vida: las dos columnas nuevas de conversations quedan al final también en una base nueva
  after: ['lifecycle/0001-lifecycle'],
  up(db) {
    db.exec(`CREATE TABLE social_accounts(
      account_id TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel IN ('facebook','instagram')),
      page_id TEXT NOT NULL,
      brand_id TEXT NOT NULL REFERENCES brands(id),
      course_id TEXT REFERENCES courses(id),
      multi INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT REFERENCES users(id),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX social_accounts_brand ON social_accounts(brand_id);`);
    addColumn(db, 'conversations', 'social_account', 'TEXT');
    addColumn(db, 'conversations', 'social_peer', 'TEXT');
    db.exec(
      'CREATE INDEX conversations_social ON conversations(social_account,customer_id) WHERE social_account IS NOT NULL',
    );
  },
};

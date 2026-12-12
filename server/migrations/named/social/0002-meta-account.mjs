// Facebook e Instagram en una cuenta de Meta adicional (docs/PLAN_INSTAGRAM_MESSENGER.md, «Páginas de una cuenta
// adicional»). Cada página o cuenta de Instagram recuerda con qué cuenta de Meta del CRM entra y sale: 'principal' (las
// variables META_* de siempre) o la clave de una cuenta adicional de META_ACCOUNTS (por ejemplo 'bioterra'). Un aviso
// de esa página sólo se atiende si lo firmó la app de esa cuenta, y lo que sale va con el token de esa cuenta.
//
//   social_accounts.meta_account   la clave de la cuenta de Meta; las que ya existían quedan en 'principal' (como antes).
import { addColumn } from '../../named.mjs';

export default {
  name: 'social/0002-meta-account',
  after: ['social/0001-accounts'],
  up(db) {
    addColumn(db, 'social_accounts', 'meta_account', "TEXT NOT NULL DEFAULT 'principal'");
  },
};

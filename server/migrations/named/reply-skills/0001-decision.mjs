import { addColumn } from '../../named.mjs';

export default {
  name: 'reply-skills/0001-decision',
  after: [],
  up(db) {
    addColumn(db, 'reply_log', 'skill_decision', 'TEXT');
  },
};

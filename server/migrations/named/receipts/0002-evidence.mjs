import { addColumn } from '../../named.mjs';

export default {
  name: 'receipts/0002-evidence',
  after: ['receipts/0001-reading'],
  up(db) {
    addColumn(db, 'receipts', 'file_digest', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS receipts_digest ON receipts(file_digest, order_id)');
  },
};

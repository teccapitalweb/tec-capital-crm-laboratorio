import { addColumn } from '../../named.mjs';

export default {
  name: 'mcp-uploads/0003-replace-flyer',
  after: ['mcp-uploads/0002-course-drafts'],
  up(db) {
    // Nullable: existing upload tokens retain their original create behaviour.
    addColumn(db, 'mcp_upload_tokens', 'target_flyer_id', 'TEXT REFERENCES flyers(id)');
    addColumn(db, 'mcp_upload_tokens', 'target_revision', 'INTEGER');
    addColumn(db, 'mcp_upload_tokens', 'target_binding', 'TEXT');
  },
};

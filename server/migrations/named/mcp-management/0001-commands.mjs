export default {
  name: 'mcp-management/0001-commands',
  after: ['mcp-proposals/0001-proposals'],
  up(db) {
    db.exec(`CREATE TABLE mcp_commands (
      id TEXT PRIMARY KEY,
      brand_id TEXT NOT NULL REFERENCES brands(id),
      source_id TEXT NOT NULL,
      actor_id TEXT NOT NULL REFERENCES users(id),
      client_ref TEXT NOT NULL,
      action TEXT NOT NULL,
      input TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'prepared',
      result TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      UNIQUE(source_id, client_ref)
    );
    CREATE INDEX mcp_commands_brand ON mcp_commands(brand_id, created_at);
    CREATE TABLE mcp_proposal_executions (
      proposal_id TEXT PRIMARY KEY REFERENCES mcp_proposals(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );`);
  },
};

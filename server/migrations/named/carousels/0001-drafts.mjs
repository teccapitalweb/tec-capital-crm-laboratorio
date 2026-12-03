export default {
  name: 'carousels/0001-drafts',
  after: [],
  up(db) {
    db.exec(`CREATE TABLE course_carousels (
 id TEXT PRIMARY KEY, brand_id TEXT NOT NULL REFERENCES brands(id),
 client_ref TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, cards TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status='draft'),
 revision INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(brand_id,client_ref));`);
  },
};

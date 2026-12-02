export default {
  name: 'conversations/0003-quote-scope',
  up(db) {
    // Al cambiar el curso o la edición, las cotizaciones anteriores dejan de pertenecer a esta venta.
    db.exec(`CREATE TABLE conversation_quote_scope(
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, after_seq INTEGER NOT NULL);
      CREATE TRIGGER reset_course_quote AFTER UPDATE OF course_id,edition_id ON conversations
      WHEN OLD.course_id IS NOT NEW.course_id OR OLD.edition_id IS NOT NEW.edition_id
      BEGIN
        INSERT INTO conversation_quote_scope(conversation_id,after_seq)
        VALUES(NEW.id,COALESCE((SELECT MAX(seq) FROM messages WHERE conversation_id=NEW.id),0))
        ON CONFLICT(conversation_id) DO UPDATE SET after_seq=excluded.after_seq;
      END;`);
  },
};

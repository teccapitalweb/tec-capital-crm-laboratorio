import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const digest = buffer => createHash('sha256').update(buffer).digest('hex');

export function receiptEvidence(db, dataDir) {
  const file = name => join(dataDir, 'uploads', name);
  return {
    // El llamador ya guardó y limitó el adjunto a 4 MB. Resolverlo aquí permite deduplicar antes del acuse.
    fingerprint: name => digest(readFileSync(file(name))),
    async indexOlder() {
      const rows = db
        .prepare(
          `SELECT r.id,a.storage_name FROM receipts r JOIN attachments a ON a.id=r.attachment_id
        WHERE r.file_digest IS NULL ORDER BY r.rowid LIMIT 8`,
        )
        .all();
      for (const row of rows) {
        let value;
        try {
          value = digest(await readFile(file(row.storage_name)));
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
          value = 'missing';
        }
        db.prepare('UPDATE receipts SET file_digest=? WHERE id=? AND file_digest IS NULL').run(value, row.id);
      }
    },
  };
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { MIGRATIONS_DIR } from '../config/paths.js';
import { openConnection } from '../config/db.js';
import { logger } from './logger.js';

const FILE_RE = /^(\d+)_[\w-]+\.sql$/;

export async function listMigrationFiles(dir = MIGRATIONS_DIR) {
  const files = await fs.readdir(dir);
  return files
    .filter((f) => FILE_RE.test(f))
    .sort((a, b) => Number(a.match(FILE_RE)[1]) - Number(b.match(FILE_RE)[1]) || a.localeCompare(b));
}

/**
 * Jalankan file SQL di folder migrations/ yang belum tercatat di schema_migrations.
 * Setiap file dijalankan sekali, berurutan, lalu dicatat versinya (nama file tanpa .sql).
 */
export async function runMigrations() {
  const conn = await openConnection({ multipleStatements: true });
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(150) NOT NULL PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    const [rows] = await conn.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const files = await listMigrationFiles();
    const pending = files.filter((f) => !applied.has(f.replace(/\.sql$/, '')));

    for (const file of pending) {
      const version = file.replace(/\.sql$/, '');
      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      logger.info(`Menjalankan migrasi ${version}…`);
      try {
        await conn.query(sql);
      } catch (err) {
        err.message = `Migrasi ${version} gagal: ${err.message}`;
        throw err;
      }
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
    }
    if (pending.length) logger.info(`${pending.length} migrasi diterapkan.`);
    return pending.length;
  } finally {
    await conn.end();
  }
}

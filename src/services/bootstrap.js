import bcrypt from 'bcryptjs';
import { ensureDefaultSettings } from './settings.js';
import { logger } from './logger.js';

export const INITIAL_ADMIN = Object.freeze({ username: 'admin', password: 'mediqu123', name: 'Administrator' });
export const BCRYPT_COST = 10;

/** Data awal yang selalu ada (Bagian 12): akun admin awal (jika users kosong) dan pengaturan default. */
export async function ensureInitialData(pool) {
  await ensureDefaultSettings(pool);

  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM users');
  if (Number(total) > 0) return;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const hash = await bcrypt.hash(INITIAL_ADMIN.password, BCRYPT_COST);
    const [res] = await conn.execute(
      'INSERT INTO users (name, username, password_hash, is_active, must_change_password) VALUES (?, ?, ?, 1, 1)',
      [INITIAL_ADMIN.name, INITIAL_ADMIN.username, hash],
    );
    await conn.execute("INSERT INTO user_roles (user_id, role) VALUES (?, 'admin')", [res.insertId]);
    await conn.execute(
      "INSERT INTO audit_logs (user_id, action, entity, entity_id, after_json) VALUES (NULL, 'user_create', 'users', ?, ?)",
      [String(res.insertId), JSON.stringify({ username: INITIAL_ADMIN.username, roles: ['admin'], source: 'initial_admin' })],
    );
    await conn.commit();
    logger.info(
      `Akun admin awal dibuat: username "${INITIAL_ADMIN.username}". Password awal tercantum di README; wajib diganti saat login pertama.`,
    );
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

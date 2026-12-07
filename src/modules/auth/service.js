import bcrypt from 'bcryptjs';
import { getPool } from '../../config/db.js';
import { audit } from '../../services/audit.js';
import { BCRYPT_COST } from '../../services/bootstrap.js';
import { lockRemainingMinutes, registerFailure, LOCK_MINUTES } from './lockout.js';

// Hash tiruan agar waktu respons sama walaupun username tidak ada (mencegah enumerasi username).
const DUMMY_HASH = bcrypt.hashSync('mediqu-dummy-password', BCRYPT_COST);

const INVALID = 'Username atau password salah.';

export async function attemptLogin({ username, password, ip }) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, username, password_hash, is_active, failed_attempts, locked_until FROM users WHERE username = ?',
    [username],
  );
  const user = rows[0];

  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    await audit({ action: 'login_failed', entity: 'users', after: { username, reason: 'unknown_user' }, ip });
    return { ok: false, error: INVALID };
  }

  const minutesLeft = lockRemainingMinutes(user.locked_until);
  if (minutesLeft > 0) {
    await audit({ userId: user.id, action: 'login_failed', entity: 'users', entityId: user.id, after: { reason: 'locked' }, ip });
    return { ok: false, error: `Akun dikunci sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${minutesLeft} menit.` };
  }

  const valid = await bcrypt.compare(password, user.password_hash);

  if (!valid) {
    const next = registerFailure(user.failed_attempts);
    await pool.execute('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [
      next.failedAttempts,
      next.lockedUntil,
      user.id,
    ]);
    await audit({
      userId: user.id,
      action: 'login_failed',
      entity: 'users',
      entityId: user.id,
      after: { reason: next.locked ? 'wrong_password_locked' : 'wrong_password' },
      ip,
    });
    return {
      ok: false,
      error: next.locked
        ? `Terlalu banyak percobaan gagal. Akun dikunci selama ${LOCK_MINUTES} menit.`
        : INVALID,
    };
  }

  if (!user.is_active) {
    await audit({ userId: user.id, action: 'login_failed', entity: 'users', entityId: user.id, after: { reason: 'inactive' }, ip });
    return { ok: false, error: 'Akun ini dinonaktifkan. Hubungi admin.' };
  }

  await pool.execute('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW() WHERE id = ?', [
    user.id,
  ]);
  await audit({ userId: user.id, action: 'login_success', entity: 'users', entityId: user.id, ip });
  return { ok: true, userId: Number(user.id) };
}

async function verifyPassword(userId, password) {
  const [rows] = await getPool().execute('SELECT password_hash FROM users WHERE id = ?', [userId]);
  return rows.length > 0 && bcrypt.compare(password, rows[0].password_hash);
}

export async function changePassword({ userId, currentPassword, newPassword, ip }) {
  if (!(await verifyPassword(userId, currentPassword))) {
    return { ok: false, errors: { current_password: 'Password saat ini salah' } };
  }
  const hash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await getPool().execute('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hash, userId]);
  await audit({ userId, action: 'password_change', entity: 'users', entityId: userId, ip });
  return { ok: true };
}

export async function changePin({ userId, currentPassword, pin, ip }) {
  if (!(await verifyPassword(userId, currentPassword))) {
    return { ok: false, errors: { current_password: 'Password salah' } };
  }
  const hash = await bcrypt.hash(pin, BCRYPT_COST);
  await getPool().execute('UPDATE users SET pin_hash = ? WHERE id = ?', [hash, userId]);
  await audit({ userId, action: 'pin_change', entity: 'users', entityId: userId, ip });
  return { ok: true };
}

export async function recordLogout({ userId, ip }) {
  await audit({ userId, action: 'logout', entity: 'users', entityId: userId, ip });
}

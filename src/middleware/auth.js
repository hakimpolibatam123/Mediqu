import { getPool } from '../config/db.js';
import { SESSION_TTL_MS } from '../config/session.js';
import { HttpError, wantsJson } from '../lib/http-error.js';

export async function findSessionUser(userId) {
  const [rows] = await getPool().execute(
    `SELECT u.id, u.name, u.username, u.email, u.sipa_number, u.is_active, u.must_change_password,
            (u.pin_hash IS NOT NULL) AS has_pin,
            GROUP_CONCAT(r.role ORDER BY FIELD(r.role, 'admin', 'apoteker', 'kasir')) AS roles
       FROM users u
       LEFT JOIN user_roles r ON r.user_id = u.id
      WHERE u.id = ?
      GROUP BY u.id`,
    [userId],
  );
  if (!rows.length) return null;
  const u = rows[0];
  return {
    id: Number(u.id),
    name: u.name,
    username: u.username,
    email: u.email,
    sipaNumber: u.sipa_number,
    isActive: Boolean(u.is_active),
    mustChangePassword: Boolean(u.must_change_password),
    hasPin: Boolean(u.has_pin),
    roles: u.roles ? u.roles.split(',') : [],
  };
}

const destroySession = (req) =>
  new Promise((resolve) => {
    req.session.regenerate(() => resolve());
  });

/** Muat pengguna dari sesi (data segar setiap request: peran & status aktif selalu terkini). */
export async function loadUser(req, res, next) {
  req.user = null;
  const { userId, loginAt } = req.session;
  if (!userId) return next();

  const expired = !loginAt || Date.now() - loginAt > SESSION_TTL_MS;
  const user = expired ? null : await findSessionUser(userId);
  if (!user || !user.isActive) {
    await destroySession(req);
    req.session.flash = [
      {
        type: 'info',
        message: expired ? 'Sesi Anda telah berakhir. Silakan masuk kembali.' : 'Akun Anda tidak aktif.',
      },
    ];
    return next();
  }
  req.user = user;
  return next();
}

export function requireAuth(req, res, next) {
  if (req.user) return next();
  if (wantsJson(req)) return next(new HttpError(401, 'Sesi berakhir. Silakan masuk kembali.', { code: 'UNAUTHENTICATED' }));
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  return res.redirect('/login');
}

const PASSWORD_CHANGE_ALLOWED = new Set(['/akun/password', '/logout']);

/** Admin awal (dan pengguna yang di-reset) wajib ganti password sebelum memakai aplikasi. */
export function enforcePasswordChange(req, res, next) {
  if (!req.user?.mustChangePassword || PASSWORD_CHANGE_ALLOWED.has(req.path)) return next();
  if (wantsJson(req)) {
    return next(new HttpError(403, 'Anda wajib mengganti password terlebih dahulu.', { code: 'PASSWORD_CHANGE_REQUIRED' }));
  }
  return res.redirect('/akun/password');
}

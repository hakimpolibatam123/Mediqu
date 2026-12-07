import { hasAnyRole, rolesFor } from '../config/navigation.js';
import { forbidden } from '../lib/http-error.js';

/** Izinkan hanya pengguna dengan salah satu peran ini; selain itu HTTP 403 "Akses ditolak". */
export function requireRole(...allowed) {
  const roles = allowed.flat();
  return (req, res, next) => {
    if (req.user && hasAnyRole(req.user.roles, roles)) return next();
    return next(forbidden());
  };
}

/** Penjaga akses berdasarkan definisi menu (navigation.js), agar menu & akses selalu sama. */
export const requireMenu = (key) => requireRole(rolesFor(key));

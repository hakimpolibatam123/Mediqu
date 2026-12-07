import { randomToken, safeEqual } from '../services/crypto.js';
import { HttpError } from '../lib/http-error.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF (Bagian 11): token per sesi. Form mengirim input tersembunyi `_csrf`,
 * fetch mengirim header `X-CSRF-Token` (diambil dari <meta name="csrf-token">).
 */
export function csrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = randomToken(32);
  res.locals.csrfToken = req.session.csrfToken;
  if (SAFE_METHODS.has(req.method)) return next();

  // Form upload (multipart) belum di-parse di tahap ini, jadi tokennya dikirim lewat query string.
  const multipart = (req.get('content-type') || '').startsWith('multipart/form-data');
  const sent = req.get('x-csrf-token') || (req.body && req.body._csrf) || (multipart ? req.query._csrf : undefined);
  if (!sent || !safeEqual(sent, req.session.csrfToken)) {
    return next(
      new HttpError(403, 'Formulir sudah kedaluwarsa atau tidak valid. Muat ulang halaman lalu coba lagi.', {
        code: 'CSRF',
      }),
    );
  }
  return next();
}

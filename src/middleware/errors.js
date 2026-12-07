import { isConnectionError, isDbReady, getDbStatus } from '../config/db.js';
import { HttpError, wantsJson } from '../lib/http-error.js';
import { logger } from '../services/logger.js';

const WAITING_MESSAGE = 'Menunggu database… Pastikan MySQL di XAMPP sudah dijalankan.';

function renderWaiting(req, res) {
  if (wantsJson(req)) return res.status(503).json({ error: WAITING_MESSAGE });
  const { status } = getDbStatus();
  res.set('Retry-After', '5');
  return res.status(503).render('pages/system/waiting', { status, message: WAITING_MESSAGE });
}

/** Selama database belum siap, semua halaman (selain file statis) menampilkan "Menunggu database". */
export function dbReadyGate(req, res, next) {
  if (isDbReady()) return next();
  return renderWaiting(req, res);
}

export function notFoundHandler(req, res, next) {
  next(new HttpError(404, 'Halaman yang Anda cari tidak ditemukan.', { code: 'NOT_FOUND' }));
}

const TITLES = {
  400: 'Permintaan tidak valid',
  401: 'Sesi berakhir',
  403: 'Akses ditolak',
  404: 'Halaman tidak ditemukan',
  429: 'Terlalu banyak percobaan',
  500: 'Terjadi kesalahan',
};

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return req.socket.destroy();

  if (isConnectionError(err)) {
    logger.warn(`Database tidak tersedia saat memproses ${req.method} ${req.originalUrl}: ${err.code}`);
    return renderWaiting(req, res);
  }

  // Formulir kedaluwarsa (mis. halaman login dibiarkan terlalu lama): kembali dengan pesan, bukan halaman 403.
  if (err.code === 'CSRF' && !wantsJson(req) && req.session) {
    req.flash?.('error', err.message);
    const back = req.get('referer');
    let target = '/';
    try {
      if (back && new URL(back).host === req.get('host')) target = new URL(back).pathname;
    } catch {
      /* abaikan */
    }
    return res.redirect(target);
  }

  const status = err instanceof HttpError || (err.status >= 400 && err.status < 500) ? err.status : 500;
  let message;
  if (status >= 500) message = 'Maaf, terjadi kesalahan pada sistem. Silakan coba lagi. Jika berulang, hubungi admin.';
  else if (err instanceof HttpError || err.expose) message = err.message;
  else message = TITLES[status] || 'Permintaan tidak dapat diproses.';

  if (status >= 500) {
    logger.error(`${req.method} ${req.originalUrl} gagal`, { err, user: req.user?.username });
  }

  if (wantsJson(req)) return res.status(status).json({ error: message, code: err.code });

  const data = { title: TITLES[status] || 'Terjadi kesalahan', status, message };
  if (typeof res.page === 'function') {
    return res.page('errors/error', data, { status, layout: req.user ? 'app' : 'auth' });
  }
  return res.status(status).type('text/plain').send(`${data.title}: ${message}`);
}

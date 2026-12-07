import { buildNavigation, ROLE_LABELS } from '../config/navigation.js';
import {
  formatRupiah,
  formatNumber,
  formatDate,
  formatDateTime,
  formatLongDate,
  initials,
} from '../lib/format.js';
import { icon } from '../lib/icons.js';

export const APP_NAME = 'MediQu';

/** Helper tampilan yang tersedia di semua view (juga dipakai halaman error & menunggu DB). */
export function baseLocals(app) {
  Object.assign(app.locals, {
    appName: APP_NAME,
    icon,
    fmt: { rupiah: formatRupiah, number: formatNumber, date: formatDate, dateTime: formatDateTime, longDate: formatLongDate },
    initials,
    roleLabels: ROLE_LABELS,
    // Versi aset berubah setiap aplikasi dinyalakan ulang, agar browser memuat CSS/JS terbaru setelah update.
    assetVersion: Date.now().toString(36),
  });
}

function popFlash(req) {
  if (!req.session?.flash) return [];
  const messages = req.session.flash;
  delete req.session.flash;
  return messages;
}

export function locals(req, res, next) {
  req.flash = (type, message) => {
    if (!req.session) return;
    req.session.flash = [...(req.session.flash || []), { type, message }];
  };

  res.locals.currentUser = req.user || null;
  res.locals.currentPath = req.path;
  res.locals.nav = req.user ? buildNavigation(req.user.roles, req.path) : null;
  res.locals.title = '';

  /**
   * Render halaman di dalam layout. `layout`: 'app' (sidebar/topbar) atau 'auth' (kartu tengah).
   */
  res.page = (view, data = {}, { layout = req.user ? 'app' : 'auth', status = 200 } = {}) => {
    const merged = { ...res.locals, ...data, flash: popFlash(req) };
    req.app.render(`pages/${view}`, merged, (err, body) => {
      if (err) return next(err);
      res.status(status).render(`layouts/${layout}`, { ...merged, body });
    });
  };
  next();
}

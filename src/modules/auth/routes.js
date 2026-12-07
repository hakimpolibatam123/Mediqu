import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../../middleware/auth.js';
import { SESSION_COOKIE } from '../../config/session.js';
import { randomToken } from '../../services/crypto.js';
import { loginSchema, changePasswordSchema, changePinSchema, fieldErrors } from './validators.js';
import * as auth from './service.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => {
    res.page(
      'auth/login',
      { title: 'Masuk', username: req.body?.username || '', error: 'Terlalu banyak percobaan masuk dari perangkat ini. Tunggu 15 menit lalu coba lagi.' },
      { layout: 'auth', status: 429 },
    );
  },
});

const regenerate = (req) => new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
const save = (req) => new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));

function safeReturnTo(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  return res.page('auth/login', { title: 'Masuk', username: '' }, { layout: 'auth' });
});

router.post('/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 50) : '';
  if (!parsed.success) {
    return res.page('auth/login', { title: 'Masuk', username, error: parsed.error.issues[0].message }, { layout: 'auth', status: 422 });
  }

  const result = await auth.attemptLogin({ ...parsed.data, ip: req.ip });
  if (!result.ok) {
    return res.page('auth/login', { title: 'Masuk', username, error: result.error }, { layout: 'auth', status: 401 });
  }

  const returnTo = safeReturnTo(req.session.returnTo);
  // Ganti ID sesi setelah login (mencegah session fixation).
  await regenerate(req);
  req.session.userId = result.userId;
  req.session.loginAt = Date.now();
  req.session.csrfToken = randomToken(32);
  await save(req);
  return res.redirect(returnTo);
});

router.post('/logout', async (req, res) => {
  if (req.user) await auth.recordLogout({ userId: req.user.id, ip: req.ip });
  req.session.destroy(() => {
    res.clearCookie(SESSION_COOKIE);
    res.redirect('/login');
  });
});

// ---- Akun sendiri: ganti password & PIN ----

const passwordView = (req) => ({
  title: 'Ganti Password',
  forced: Boolean(req.user?.mustChangePassword),
});

router.get('/akun/password', requireAuth, (req, res) => {
  res.page('auth/change-password', { ...passwordView(req), errors: {} }, { layout: req.user.mustChangePassword ? 'auth' : 'app' });
});

router.post('/akun/password', requireAuth, async (req, res) => {
  const layout = req.user.mustChangePassword ? 'auth' : 'app';
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.page('auth/change-password', { ...passwordView(req), errors: fieldErrors(parsed.error) }, { layout, status: 422 });
  }
  const result = await auth.changePassword({
    userId: req.user.id,
    currentPassword: parsed.data.current_password,
    newPassword: parsed.data.new_password,
    ip: req.ip,
  });
  if (!result.ok) {
    return res.page('auth/change-password', { ...passwordView(req), errors: result.errors }, { layout, status: 422 });
  }
  req.flash('success', 'Password berhasil diganti.');
  return res.redirect('/');
});

router.get('/akun/pin', requireAuth, (req, res) => {
  res.page('auth/change-pin', { title: 'PIN Persetujuan', errors: {} });
});

router.post('/akun/pin', requireAuth, async (req, res) => {
  const parsed = changePinSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.page('auth/change-pin', { title: 'PIN Persetujuan', errors: fieldErrors(parsed.error) }, { status: 422 });
  }
  const result = await auth.changePin({
    userId: req.user.id,
    currentPassword: parsed.data.current_password,
    pin: parsed.data.pin,
    ip: req.ip,
  });
  if (!result.ok) {
    return res.page('auth/change-pin', { title: 'PIN Persetujuan', errors: result.errors }, { status: 422 });
  }
  req.flash('success', req.user.hasPin ? 'PIN berhasil diganti.' : 'PIN berhasil dibuat.');
  return res.redirect('/');
});

export default router;

import path from 'node:path';
import { Router } from 'express';
import dayjs from 'dayjs';
import { UPLOADS_DIR } from '../../config/paths.js';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../../middleware/auth.js';
import { requireMenu } from '../../middleware/roles.js';
import { hasAnyRole } from '../../config/navigation.js';
import { DRUG_CLASS_LABELS } from '../../config/drug.js';
import { parseId, fieldErrors } from '../../lib/validation.js';
import { buildPagination, parsePage } from '../../lib/pagination.js';
import { forbidden, notFound } from '../../lib/http-error.js';
import { getSetting } from '../../services/settings.js';
import { issueApproval, consumeApproval, signGrant, listApprovers, APPROVAL_ACTIONS } from '../../services/approvals.js';
import { saleSchema, saleErrors, openShiftSchema, closeShiftSchema, approvalSchema, grantSchema, unmetSchema, PAYMENT_LABELS, MAX_CART_ITEMS } from './validators.js';
import * as shifts from './shift.js';
import * as pos from './service.js';

const router = Router();
const kasir = [requireAuth, requireMenu('kasir')];
const shiftAccess = [requireAuth, requireMenu('shift')];
const SUPERVISORS = ['admin', 'apoteker'];
const PER_PAGE = 25;

/** Balasan JSON untuk error validasi bisnis (pesan + error per kolom/baris). */
function sendError(res, err) {
  return res.status(err.status || 422).json({ error: err.message, code: err.code, errors: err.errors || {} });
}

// ---------- Layar kasir ----------
router.get('/kasir', ...kasir, async (req, res) => {
  const shift = await shifts.getOpenShift(req.user.id);
  if (!shift) {
    return res.page('pos/open-shift', { title: 'Kasir', errors: {}, values: { opening_cash: '' } });
  }
  const [sales, payment, receipt, owaApprovers, discountApprovers] = await Promise.all([
    getSetting('sales'),
    getSetting('payment'),
    getSetting('receipt'),
    listApprovers('owa'),
    listApprovers('discount'),
  ]);
  return res.page('pos/index', {
    title: 'Kasir',
    shift,
    config: {
      discountLimitPct: Number(sales.cashier_discount_limit_pct),
      cashRounding: Boolean(sales.cash_rounding_100),
      autoPrint: Boolean(receipt.auto_print),
      staticQrisImage: payment.static_qris_image ? '/kasir/qris-statis' : null,
      maxItems: MAX_CART_ITEMS,
      userId: req.user.id,
    },
    approvers: { owa: owaApprovers, discount: discountApprovers },
    drugClassLabels: DRUG_CLASS_LABELS,
    paymentLabels: PAYMENT_LABELS,
    scripts: ['/js/approval.js', '/js/pos.js'],
    bodyClass: 'page-pos',
  });
});

// Gambar QRIS statis apotek (diunggah di Pengaturan, Tahap 11). Disimpan di uploads/, bukan public/.
router.get('/kasir/qris-statis', ...kasir, async (req, res) => {
  const { static_qris_image: file } = await getSetting('payment');
  if (!file || !/^[\w.-]+\.(png|jpe?g|webp)$/i.test(file)) throw notFound('Gambar QRIS statis belum diunggah.');
  res.set('Cache-Control', 'private, max-age=300');
  return res.sendFile(path.join(UPLOADS_DIR, 'settings', file), (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

// ---------- Shift ----------
router.post('/kasir/shift/buka', ...kasir, async (req, res) => {
  const parsed = openShiftSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.page('pos/open-shift', { title: 'Kasir', errors: fieldErrors(parsed.error), values: req.body }, { status: 422 });
  }
  try {
    await shifts.openShift({ userId: req.user.id, openingCash: parsed.data.opening_cash, ip: req.ip });
    req.flash('success', 'Shift dibuka. Selamat bertugas.');
  } catch (err) {
    if (!(err instanceof shifts.ShiftError)) throw err;
    req.flash('warning', err.message);
  }
  return res.redirect('/kasir');
});

router.get('/kasir/shift', ...shiftAccess, async (req, res) => {
  const seeAll = hasAnyRole(req.user.roles, SUPERVISORS);
  const page = parsePage(req.query.page);
  const open = await shifts.getOpenShift(req.user.id);
  const [summary, list] = await Promise.all([
    open ? shifts.shiftSummary(open) : null,
    shifts.listShifts({ userId: seeAll ? null : req.user.id, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
  ]);
  res.page('pos/shift', {
    title: 'Shift Kasir',
    open,
    summary,
    rows: list.rows,
    seeAll,
    errors: {},
    values: {},
    pagination: buildPagination({ page, perPage: PER_PAGE, total: list.total, basePath: '/kasir/shift' }),
  });
});

router.post('/kasir/shift/tutup', ...shiftAccess, async (req, res) => {
  const open = await shifts.getOpenShift(req.user.id);
  if (!open) {
    req.flash('info', 'Tidak ada shift yang terbuka.');
    return res.redirect('/kasir/shift');
  }
  const parsed = closeShiftSchema.safeParse(req.body);
  if (!parsed.success) {
    const summary = await shifts.shiftSummary(open);
    const list = await shifts.listShifts({ userId: hasAnyRole(req.user.roles, SUPERVISORS) ? null : req.user.id, limit: PER_PAGE, offset: 0 });
    return res.page(
      'pos/shift',
      {
        title: 'Shift Kasir',
        open,
        summary,
        rows: list.rows,
        seeAll: hasAnyRole(req.user.roles, SUPERVISORS),
        errors: fieldErrors(parsed.error),
        values: req.body,
        pagination: buildPagination({ page: 1, perPage: PER_PAGE, total: list.total, basePath: '/kasir/shift' }),
      },
      { status: 422 },
    );
  }
  const { difference } = await shifts.closeShift({
    shiftId: open.id,
    userId: req.user.id,
    countedCash: parsed.data.counted_cash,
    note: parsed.data.note,
    ip: req.ip,
  });
  const diffText = difference === 0 ? 'Kas sesuai.' : `Selisih kas ${difference > 0 ? '+' : '−'}Rp ${Math.abs(difference).toLocaleString('id-ID')}.`;
  req.flash(difference === 0 ? 'success' : 'warning', `Shift ditutup. ${diffText}`);
  return res.redirect(`/kasir/shift/${open.id}`);
});

router.get('/kasir/shift/:id', ...shiftAccess, async (req, res) => {
  const id = parseId(req.params.id);
  const shift = id ? await shifts.getShift(id) : null;
  if (!shift) throw notFound('Shift tidak ditemukan.');
  if (Number(shift.user_id) !== req.user.id && !hasAnyRole(req.user.roles, SUPERVISORS)) throw forbidden();
  const summary = await shifts.shiftSummary(shift);
  const txLink = `/penjualan?${new URLSearchParams({
    dari: dayjs(shift.opened_at).format('YYYY-MM-DD'),
    sampai: dayjs(shift.closed_at || new Date()).format('YYYY-MM-DD'),
    ...(hasAnyRole(req.user.roles, SUPERVISORS) ? { kasir: String(shift.user_id) } : {}),
  })}`;
  res.page('pos/shift-detail', { title: `Shift ${shift.user_name}`, shift, summary, txLink, paymentLabels: PAYMENT_LABELS });
});

// ---------- Persetujuan PIN (Bagian 4) ----------
const approvalLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Terlalu banyak percobaan PIN. Tunggu beberapa menit.', code: 'RATE_LIMIT' }),
});

router.get('/api/approvals/approvers', requireAuth, async (req, res) => {
  const action = String(req.query.action || '');
  if (!APPROVAL_ACTIONS[action]) return res.status(404).json({ error: 'Jenis persetujuan tidak dikenal.' });
  return res.json({ items: await listApprovers(action) });
});

router.post('/api/approvals', requireAuth, approvalLimiter, async (req, res) => {
  const parsed = approvalSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: 'Periksa isian persetujuan.', errors: fieldErrors(parsed.error) });
  try {
    const { action, approver_id: approverId, pin, context } = parsed.data;
    const result = await issueApproval({ action, approverId, pin, requesterId: req.user.id, context, ip: req.ip });
    return res.json(result);
  } catch (err) {
    if (err.code && err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message, code: err.code, errors: err.field ? { [err.field]: err.message } : {} });
    }
    throw err;
  }
});

/** Tukar token persetujuan OWA/diskon menjadi grant yang menempel di keranjang. */
router.post('/api/pos/grants', ...kasir, (req, res) => {
  const parsed = grantSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: 'Data persetujuan tidak valid.' });
  const action = req.body.action === 'discount' ? 'discount' : 'owa';
  try {
    const a = consumeApproval(parsed.data.token, { action, requesterId: req.user.id });
    const payload = { cartId: parsed.data.cart_id, userId: req.user.id, action, approverId: a.approverId, approverName: a.approverName };
    if (action === 'owa') {
      if (!a.context?.product_id) return res.status(422).json({ error: 'Obat yang disetujui tidak diketahui.' });
      payload.productId = Number(a.context.product_id);
    } else {
      payload.maxPct = Number(a.context?.discount_pct ?? 0);
    }
    return res.json({ grant: signGrant(payload), approver: { id: a.approverId, name: a.approverName } });
  } catch (err) {
    if (err.status && err.status < 500) return sendError(res, err);
    throw err;
  }
});

// ---------- Simpan transaksi ----------
router.post('/api/sales', ...kasir, async (req, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).json({ error: 'Periksa kembali isian yang ditandai.', errors: saleErrors(parsed.error) });
  }
  try {
    const sale = await pos.createSale(parsed.data, { userId: req.user.id, ip: req.ip });
    return res.json({ ok: true, sale });
  } catch (err) {
    if (err instanceof pos.SaleError) return sendError(res, err);
    if (err.code === 'INSUFFICIENT_STOCK') {
      return res.status(409).json({ error: err.message, code: err.code, productId: err.productId, available: err.available });
    }
    throw err;
  }
});

// ---------- Permintaan tidak terlayani ----------
router.post('/api/unmet-requests', ...kasir, async (req, res) => {
  const parsed = unmetSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: 'Periksa isian.', errors: fieldErrors(parsed.error) });
  const d = parsed.data;
  const id = await pos.recordUnmetRequest({ productId: d.product_id, requestedName: d.requested_name, qty: d.qty, note: d.note, userId: req.user.id });
  return res.json({ ok: true, id });
});

export default router;

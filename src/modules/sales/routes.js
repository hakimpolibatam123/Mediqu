import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { requireMenu, requireRole } from '../../middleware/roles.js';
import { hasAnyRole } from '../../config/navigation.js';
import { buildPagination, parsePage } from '../../lib/pagination.js';
import { parseId, isValidDate, fieldErrors } from '../../lib/validation.js';
import { forbidden, notFound } from '../../lib/http-error.js';
import { maskPhone } from '../../lib/format.js';
import { getSetting } from '../../services/settings.js';
import { listApprovers } from '../../services/approvals.js';
import { today } from '../../services/stock.js';
import { PAYMENT_METHODS, PAYMENT_LABELS } from '../pos/validators.js';
import * as sales from './service.js';

const router = Router();
const access = [requireAuth, requireMenu('penjualan')];
const SUPERVISORS = ['admin', 'apoteker'];
const PER_PAGE = 25;
const dateParam = (v) => (typeof v === 'string' && isValidDate(v) ? v : '');

const isSupervisor = (user) => hasAnyRole(user.roles, SUPERVISORS);

/** Kasir hanya boleh membuka transaksi miliknya sendiri (Bagian 4). */
async function loadSale(req) {
  const id = parseId(req.params.id);
  const sale = id ? await sales.getSale(id) : null;
  if (!sale) throw notFound('Transaksi tidak ditemukan.');
  if (!isSupervisor(req.user) && Number(sale.cashier_id) !== req.user.id) throw forbidden('Anda hanya bisa melihat transaksi milik sendiri.');
  return sale;
}

// ---------- Riwayat ----------
router.get('/penjualan', ...access, async (req, res) => {
  const supervisor = isSupervisor(req.user);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
  const hasDateFilter = 'dari' in req.query || 'sampai' in req.query;
  const from = hasDateFilter ? dateParam(req.query.dari) : today();
  const to = hasDateFilter ? dateParam(req.query.sampai) : today();
  const method = PAYMENT_METHODS.includes(req.query.metode) ? req.query.metode : '';
  const status = ['completed', 'void'].includes(req.query.status) ? req.query.status : '';
  const cashier = supervisor ? parseId(req.query.kasir) : req.user.id;
  const page = parsePage(req.query.page);
  const [{ total, summary, rows }, cashiers] = await Promise.all([
    sales.listSales({ q, from, to, cashierId: cashier, method, status, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
    supervisor ? sales.listCashierOptions() : [],
  ]);
  const query = { q, dari: from, sampai: to, metode: method, status, kasir: supervisor ? cashier : '' };
  res.page('sales/list', {
    title: 'Riwayat Penjualan',
    rows,
    summary,
    total,
    q,
    filters: query,
    supervisor,
    cashiers,
    paymentLabels: PAYMENT_LABELS,
    pagination: buildPagination({ page, perPage: PER_PAGE, total, basePath: '/penjualan', query }),
  });
});

// ---------- Detail ----------
router.get('/penjualan/:id', ...access, async (req, res) => {
  const sale = await loadSale(req);
  const canVoid = isSupervisor(req.user) && sales.isVoidable(sale);
  res.page('sales/detail', {
    title: sale.invoice_no,
    sale,
    canVoid,
    supervisor: isSupervisor(req.user),
    voidApprovers: canVoid ? await listApprovers('void') : [],
    paymentLabels: PAYMENT_LABELS,
    scripts: canVoid ? ['/js/approval.js', '/js/sale-void.js'] : [],
  });
});

// ---------- Struk thermal (5.7) ----------
router.get('/penjualan/:id/struk', ...access, async (req, res) => {
  const sale = await loadSale(req);
  const [profile, receipt] = await Promise.all([getSetting('pharmacy_profile'), getSetting('receipt')]);
  // ?cetak=0 = pratinjau (tidak dihitung sebagai cetakan). Cetakan kedua dst. berlabel CETAK ULANG.
  const autoPrint = req.query.cetak !== '0';
  const reprint = autoPrint ? await sales.registerPrint(sale, { userId: req.user.id, ip: req.ip }) : Number(sale.print_count) > 0;
  const paper = String(receipt.paper_width) === '80' ? '80' : '58';
  res.render('print/receipt', {
    title: `Struk ${sale.invoice_no}`,
    sale,
    profile,
    receipt,
    paper,
    reprint,
    autoPrint,
    paymentLabels: PAYMENT_LABELS,
    maskPhone,
  });
});

// ---------- Void (R13) ----------
const voidSchema = z.object({
  reason: z.preprocess((v) => (typeof v === 'string' ? v.trim() : ''), z.string().min(5, 'Alasan void wajib diisi (minimal 5 karakter)').max(255, 'Alasan maksimal 255 karakter')),
  approval_token: z.string({ error: 'Persetujuan PIN diperlukan' }).min(10, 'Persetujuan PIN diperlukan').max(100),
});

router.post('/api/sales/:id/void', requireAuth, requireRole(SUPERVISORS), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
  const parsed = voidSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: 'Periksa isian void.', errors: fieldErrors(parsed.error) });
  try {
    const result = await sales.voidSale({ saleId: id, reason: parsed.data.reason, approvalToken: parsed.data.approval_token, userId: req.user.id, ip: req.ip });
    const refund = result.cashRefund ? ` Kembalikan uang tunai Rp ${result.cashRefund.toLocaleString('id-ID')} ke pelanggan.` : '';
    req.flash('success', `Transaksi ${result.invoiceNo} di-void (disetujui ${result.approverName}). Stok sudah dikembalikan.${refund}`);
    return res.json({ ok: true, redirect: `/penjualan/${id}` });
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code, errors: err.errors || {} });
    throw err;
  }
});

export default router;

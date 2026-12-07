import { Router } from 'express';
import dayjs from 'dayjs';
import { requireAuth } from '../../middleware/auth.js';
import { requireMenu } from '../../middleware/roles.js';
import { buildPagination, parsePage } from '../../lib/pagination.js';
import { parseId, isValidDate } from '../../lib/validation.js';
import { notFound } from '../../lib/http-error.js';
import { getSetting } from '../../services/settings.js';
import { receiptSchema, receiptErrors, MAX_RECEIPT_ITEMS, SHORT_EXPIRY_MONTHS } from './validators.js';
import * as receipts from './service.js';

const router = Router();
const access = [requireAuth, requireMenu('penerimaan')];
const PER_PAGE = 25;

const dateParam = (v) => (typeof v === 'string' && isValidDate(v) ? v : '');

// ---------- Daftar penerimaan ----------
router.get('/pengadaan/penerimaan', ...access, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
  const supplierId = parseId(req.query.supplier);
  const from = dateParam(req.query.dari);
  const to = dateParam(req.query.sampai);
  const page = parsePage(req.query.page);
  const [{ total, rows }, suppliers] = await Promise.all([
    receipts.listReceipts({ q, supplierId, from, to, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
    receipts.listSupplierOptions(),
  ]);
  res.page('purchasing/receipt-list', {
    title: 'Penerimaan Barang',
    rows,
    q,
    filters: { supplier: supplierId, dari: from, sampai: to },
    suppliers,
    pagination: buildPagination({ page, perPage: PER_PAGE, total, basePath: '/pengadaan/penerimaan', query: { q, supplier: supplierId, dari: from, sampai: to } }),
  });
});

// ---------- Form penerimaan ----------
router.get('/pengadaan/penerimaan/baru', ...access, async (req, res) => {
  const [suppliers, sales] = await Promise.all([receipts.listSupplierOptions(), getSetting('sales')]);
  res.page('purchasing/receipt-form', {
    title: 'Terima barang',
    suppliers,
    defaults: {
      today: dayjs().format('YYYY-MM-DD'),
      ppnPct: sales.default_ppn_pct,
      maxItems: MAX_RECEIPT_ITEMS,
      shortExpiryMonths: SHORT_EXPIRY_MONTHS,
    },
    scripts: ['/js/receipt-form.js'],
  });
});

// Disimpan lewat fetch (JSON) karena baris obat dinamis; balasan berisi error per baris atau alamat tujuan.
router.post('/pengadaan/penerimaan', ...access, async (req, res) => {
  const parsed = receiptSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).json({ error: 'Periksa kembali isian yang ditandai merah.', errors: receiptErrors(parsed.error) });
  }
  try {
    const { id, receiptNo, warnings } = await receipts.createReceipt(parsed.data, { userId: req.user.id, ip: req.ip });
    req.flash('success', `Penerimaan ${receiptNo} tersimpan. Stok sudah bertambah.`);
    if (warnings.length) req.flash('warning', `Ada ${warnings.length} peringatan yang perlu diperhatikan. Lihat di bawah.`);
    return res.json({ ok: true, redirect: `/pengadaan/penerimaan/${id}` });
  } catch (err) {
    if (err instanceof receipts.ReceiptError) return res.status(err.status).json({ error: err.message, errors: err.errors });
    throw err;
  }
});

// ---------- Detail ----------
router.get('/pengadaan/penerimaan/:id', ...access, async (req, res) => {
  const id = parseId(req.params.id);
  const receipt = id ? await receipts.getReceipt(id) : null;
  if (!receipt) throw notFound('Penerimaan tidak ditemukan.');
  const warnings = receipt.items.flatMap((i) =>
    receipts.lineWarnings(
      { product: { name: i.product_name }, batch_no: i.batch_no, expiry_date: i.expiry_date, cost: Number(i.cost_per_base_unit) },
      receipt.received_date,
      i.base_price === null ? null : { sell_price: i.base_price, unit_name: i.base_unit },
    ),
  );
  res.page('purchasing/receipt-detail', { title: receipt.receipt_no, receipt, warnings });
});

export default router;

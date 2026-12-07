import { Router } from 'express';
import dayjs from 'dayjs';
import ExcelJS from 'exceljs';
import { requireAuth } from '../../middleware/auth.js';
import { requireMenu, requireRole } from '../../middleware/roles.js';
import { buildPagination, parsePage } from '../../lib/pagination.js';
import { parseId, isValidDate } from '../../lib/validation.js';
import { notFound } from '../../lib/http-error.js';
import { formatDate, formatDateTime } from '../../lib/format.js';
import { DRUG_CLASSES, DRUG_CLASS_LABELS } from '../../config/drug.js';
import { MOVEMENT_LABELS, batchState, stockStatus, today } from '../../services/stock.js';
import * as productService from '../products/service.js';
import * as inventory from './service.js';

const router = Router();

/** Kasir hanya melihat daftar stok; batch, harga pokok, dan kartu stok untuk admin & apoteker (Bagian 4). */
export const STOCK_MANAGERS = ['admin', 'apoteker'];
const listAccess = [requireAuth, requireMenu('stok')];
const detailAccess = [requireAuth, requireRole(STOCK_MANAGERS)];
const PER_PAGE = 25;
const MAX_CARD_DAYS = 366;

const canManage = (user) => user.roles.some((r) => STOCK_MANAGERS.includes(r));
const dateParam = (v) => (typeof v === 'string' && isValidDate(v) ? v : '');

// ---------- Daftar stok ----------
router.get('/stok', ...listAccess, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const golongan = typeof req.query.golongan === 'string' ? req.query.golongan : '';
  const drugClass = [...DRUG_CLASSES.map((c) => c.value), 'owa', 'prekursor', 'oot'].includes(golongan) ? golongan : '';
  const categoryId = parseId(req.query.kategori);
  const location = typeof req.query.lokasi === 'string' ? req.query.lokasi.slice(0, 50) : '';
  const status = inventory.STOCK_STATUSES.includes(req.query.status) ? req.query.status : '';
  const page = parsePage(req.query.page);

  const [{ total, rows, nearDate }, categories, locations] = await Promise.all([
    inventory.listStock({ q, drugClass, categoryId, location, status, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
    productService.listCategoryOptions(categoryId),
    productService.listLocations(),
  ]);
  for (const r of rows) r.status = stockStatus(r.sellable, r.min_stock);

  res.page('inventory/list', {
    title: 'Daftar Stok',
    rows,
    q,
    filters: { golongan: drugClass, kategori: categoryId, lokasi: location, status },
    categories,
    locations,
    drugClasses: DRUG_CLASSES,
    drugClassLabels: DRUG_CLASS_LABELS,
    nearDays: inventory.NEAR_EXPIRY_DAYS,
    nearDate,
    canManage: canManage(req.user),
    pagination: buildPagination({
      page,
      perPage: PER_PAGE,
      total,
      basePath: '/stok',
      query: { q, golongan: drugClass, kategori: categoryId, lokasi: location, status },
    }),
  });
});

// ---------- Detail stok + kartu stok ----------

/** Rute lain di bawah /stok (defecta, opname, …) bukan angka: lewati ke rute berikutnya. */
const numericId = (req, res, next) => (parseId(req.params.productId) ? next() : next('route'));

async function loadProduct(req, res, next) {
  const product = await productService.getProduct(parseId(req.params.productId));
  if (!product) throw notFound('Obat tidak ditemukan.');
  req.product = product;
  return next();
}

function cardPeriod(query) {
  const todayStr = today();
  let to = dateParam(query.sampai) || todayStr;
  let from = dateParam(query.dari) || dayjs(to).startOf('month').format('YYYY-MM-DD');
  if (from > to) [from, to] = [to, from];
  if (dayjs(to).diff(dayjs(from), 'day') > MAX_CARD_DAYS) from = dayjs(to).subtract(MAX_CARD_DAYS, 'day').format('YYYY-MM-DD');
  return { from, to };
}

router.get('/stok/:productId', numericId, ...detailAccess, loadProduct, async (req, res) => {
  const product = req.product;
  const includeEmpty = req.query.semua === '1';
  const { from, to } = cardPeriod(req.query);
  const allBatches = await inventory.listBatches(product.id, { includeEmpty: true });
  const batchId = parseId(req.query.batch);
  const selectedBatch = batchId ? allBatches.find((b) => b.id === batchId) : null;
  const [stock, card] = await Promise.all([
    productService.getProductStockSummary(product.id),
    inventory.stockCard(product.id, { from, to, batchId: selectedBatch ? selectedBatch.id : null }),
  ]);
  const todayStr = today();
  const batches = (includeEmpty ? allBatches : allBatches.filter((b) => b.status === 'active' && b.qty_on_hand > 0)).map((b) => ({
    ...b,
    state: batchState(b, todayStr),
    daysLeft: dayjs(b.expiry_date).diff(dayjs(todayStr), 'day'),
  }));

  res.page('inventory/detail', {
    title: `Stok ${product.name}`,
    product,
    stock,
    batches,
    allBatches,
    includeEmpty,
    selectedBatch,
    card,
    period: { from, to },
    nearDays: inventory.NEAR_EXPIRY_DAYS,
    movementLabels: MOVEMENT_LABELS,
    drugClassLabels: DRUG_CLASS_LABELS,
    baseUnit: product.units.find((u) => u.is_base)?.unit_name || product.base_unit,
  });
});

router.get('/stok/:productId/kartu/excel', numericId, ...detailAccess, loadProduct, async (req, res) => {
  const product = req.product;
  const { from, to } = cardPeriod(req.query);
  const batchId = parseId(req.query.batch);
  const card = await inventory.stockCard(product.id, { from, to, batchId, limit: 100000 });
  const batchNo = batchId ? card.rows[0]?.batch_no || (await inventory.listBatches(product.id, { includeEmpty: true })).find((b) => b.id === batchId)?.batch_no : null;
  const unit = product.base_unit;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'MediQu';
  const ws = wb.addWorksheet('Kartu Stok');
  ws.addRow(['Kartu Stok']).font = { bold: true, size: 14 };
  ws.addRow(['Obat', `${product.name} (${product.sku})`]);
  ws.addRow(['Periode', `${formatDate(from)} s.d. ${formatDate(to)}`]);
  ws.addRow(['Batch', batchNo || 'Semua batch']);
  ws.addRow(['Satuan', unit]);
  ws.addRow([]);
  const header = ws.addRow(['Tanggal', 'Jenis', 'Referensi', 'Batch', 'ED', 'Masuk', 'Keluar', 'Saldo', 'Petugas', 'Keterangan']);
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF4FF' } };
  });
  ws.addRow([formatDate(from), 'Saldo awal', '', '', '', null, null, card.opening, '', '']);
  for (const r of card.rows) {
    ws.addRow([
      formatDateTime(r.created_at),
      MOVEMENT_LABELS[r.type] || r.type,
      r.ref_no || '',
      r.batch_no,
      formatDate(r.expiry_date),
      r.qty_in || null,
      r.qty_out || null,
      r.balance,
      r.user_name || '',
      r.note || '',
    ]);
  }
  const foot = ws.addRow([formatDate(to), 'Saldo akhir', '', '', '', card.totalIn, card.totalOut, card.closing, '', '']);
  foot.font = { bold: true };
  [18, 16, 22, 16, 12, 10, 10, 10, 18, 30].forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
  [6, 7, 8].forEach((i) => {
    ws.getColumn(i).numFmt = '#,##0';
  });

  const buffer = await wb.xlsx.writeBuffer();
  const safeSku = String(product.sku).replace(/[^\w-]/g, '');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="kartu-stok-${safeSku}-${from}-${to}.xlsx"`);
  res.send(Buffer.from(buffer));
});

export default router;

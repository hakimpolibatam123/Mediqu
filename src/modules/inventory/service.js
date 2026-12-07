import dayjs from 'dayjs';
import { getPool } from '../../config/db.js';
import { today } from '../../services/stock.js';

/** Hari sebelum ED yang dianggap "mendekati kedaluwarsa" (Bagian 5.2: ED ≤ 90 hari). */
export const NEAR_EXPIRY_DAYS = 90;
export const STOCK_STATUSES = Object.freeze(['aman', 'kritis', 'habis', 'kedaluwarsa', 'ed90']);

/** Daftar stok per obat (Bagian 5.5). Stok = batch aktif yang belum ED (R2/R4). */
export async function listStock({ q, drugClass, categoryId, location, status, limit, offset, onDate = today() }) {
  const near = dayjs(onDate).add(NEAR_EXPIRY_DAYS, 'day').format('YYYY-MM-DD');
  const where = ['p.is_active = 1'];
  const params = [];
  if (q) {
    where.push(
      `(p.name LIKE ? OR p.generic_name LIKE ? OR p.sku LIKE ? OR p.barcode = ?
        OR EXISTS (SELECT 1 FROM product_units bu WHERE bu.product_id = p.id AND bu.barcode = ?))`,
    );
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, q, q);
  }
  if (drugClass) {
    if (drugClass === 'prekursor') where.push('p.is_precursor = 1');
    else if (drugClass === 'oot') where.push('p.is_oot = 1');
    else if (drugClass === 'owa') where.push('p.is_owa = 1');
    else {
      where.push('p.drug_class = ?');
      params.push(drugClass);
    }
  }
  if (categoryId) {
    where.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (location) {
    where.push('p.location = ?');
    params.push(location);
  }
  const sellable = 'COALESCE(s.sellable, 0)';
  if (status === 'habis') where.push(`${sellable} <= 0`);
  else if (status === 'kritis') where.push(`${sellable} > 0 AND ${sellable} <= p.min_stock`);
  else if (status === 'aman') where.push(`${sellable} > p.min_stock`);
  else if (status === 'kedaluwarsa') where.push('COALESCE(s.expired, 0) > 0');
  else if (status === 'ed90') where.push('s.nearest_expiry IS NOT NULL AND s.nearest_expiry <= ?');

  // Parameter subquery stok berada sebelum parameter WHERE.
  const statsSql = `
    LEFT JOIN (
      SELECT product_id,
             SUM(CASE WHEN expiry_date > ? THEN qty_on_hand ELSE 0 END) AS sellable,
             SUM(CASE WHEN expiry_date <= ? THEN qty_on_hand ELSE 0 END) AS expired,
             SUM(qty_on_hand > 0 AND expiry_date > ?) AS batch_count,
             MIN(CASE WHEN expiry_date > ? AND qty_on_hand > 0 THEN expiry_date END) AS nearest_expiry
        FROM batches WHERE status = 'active'
       GROUP BY product_id
    ) s ON s.product_id = p.id`;
  const statsParams = [onDate, onDate, onDate, onDate];
  const whereParams = status === 'ed90' ? [...params, near] : params;
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const pool = getPool();
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM products p ${statsSql} ${whereSql}`, [
    ...statsParams,
    ...whereParams,
  ]);
  const [rows] = await pool.query(
    `SELECT p.id, p.sku, p.name, p.generic_name, p.strength, p.dosage_form, p.drug_class, p.is_owa, p.is_precursor,
            p.is_oot, p.cold_storage, p.location, p.min_stock, p.base_unit, c.name AS category_name,
            ${sellable} AS sellable, COALESCE(s.expired, 0) AS expired, COALESCE(s.batch_count, 0) AS batch_count,
            s.nearest_expiry
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       ${statsSql}
       ${whereSql}
      ORDER BY p.name ASC, p.id ASC
      LIMIT ? OFFSET ?`,
    [...statsParams, ...whereParams, limit, offset],
  );
  const ids = rows.map((r) => r.id);
  if (ids.length) {
    const [units] = await pool.query(
      'SELECT product_id, unit_name, conversion_qty FROM product_units WHERE product_id IN (?) ORDER BY conversion_qty DESC',
      [ids],
    );
    for (const r of rows) r.units = units.filter((u) => u.product_id === r.id);
  }
  for (const r of rows) {
    r.sellable = Number(r.sellable);
    r.expired = Number(r.expired);
    r.batch_count = Number(r.batch_count);
  }
  return { total, rows, nearDate: near };
}

/** Semua batch satu obat beserta asal penerimaannya. */
export async function listBatches(productId, { includeEmpty = false } = {}) {
  const [rows] = await getPool().query(
    `SELECT b.id, b.batch_no, b.expiry_date, b.cost_per_base_unit, b.qty_on_hand, b.status, b.created_at,
            gr.id AS receipt_id, gr.receipt_no, gr.received_date, s.name AS supplier_name
       FROM batches b
       LEFT JOIN goods_receipt_items gi ON gi.id = b.goods_receipt_item_id
       LEFT JOIN goods_receipts gr ON gr.id = gi.goods_receipt_id
       LEFT JOIN suppliers s ON s.id = gr.supplier_id
      WHERE b.product_id = ? ${includeEmpty ? '' : "AND b.qty_on_hand > 0 AND b.status = 'active'"}
      ORDER BY b.expiry_date ASC, b.id ASC`,
    [productId],
  );
  return rows;
}

/**
 * Kartu stok (Bagian 5.5): mutasi dalam periode + saldo berjalan.
 * Tanpa filter batch: saldo = total semua batch obat (stok fisik, termasuk yang ED).
 * Dengan filter batch: saldo batch tersebut.
 */
export async function stockCard(productId, { from, to, batchId = null, limit = 2000 }) {
  const pool = getPool();
  const scope = batchId ? 'm.product_id = ? AND m.batch_id = ?' : 'm.product_id = ?';
  const scopeParams = batchId ? [productId, batchId] : [productId];
  const fromStart = `${from} 00:00:00`;
  const toEnd = `${to} 23:59:59`;

  const [[{ opening }]] = await pool.query(
    `SELECT COALESCE(SUM(m.qty_change), 0) AS opening FROM stock_movements m WHERE ${scope} AND m.created_at < ?`,
    [...scopeParams, fromStart],
  );
  const [[{ count }]] = await pool.query(
    `SELECT COUNT(*) AS count FROM stock_movements m WHERE ${scope} AND m.created_at BETWEEN ? AND ?`,
    [...scopeParams, fromStart, toEnd],
  );
  const [rows] = await pool.query(
    `SELECT m.id, m.created_at, m.type, m.qty_change, m.qty_after, m.ref_type, m.ref_id, m.note,
            b.batch_no, b.expiry_date, u.name AS user_name,
            CASE m.ref_type WHEN 'goods_receipt' THEN gr.receipt_no WHEN 'sale' THEN sl.invoice_no ELSE NULL END AS ref_no
       FROM stock_movements m
       JOIN batches b ON b.id = m.batch_id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN goods_receipts gr ON m.ref_type = 'goods_receipt' AND gr.id = m.ref_id
       LEFT JOIN sales sl ON m.ref_type = 'sale' AND sl.id = m.ref_id
      WHERE ${scope} AND m.created_at BETWEEN ? AND ?
      ORDER BY m.created_at ASC, m.id ASC
      LIMIT ?`,
    [...scopeParams, fromStart, toEnd, limit],
  );
  let balance = Number(opening);
  let totalIn = 0;
  let totalOut = 0;
  for (const r of rows) {
    const change = Number(r.qty_change);
    balance += change;
    r.balance = balance;
    r.qty_in = change > 0 ? change : 0;
    r.qty_out = change < 0 ? -change : 0;
    totalIn += r.qty_in;
    totalOut += r.qty_out;
    r.ref_url = refUrl(r.ref_type, r.ref_id);
  }
  return { opening: Number(opening), closing: balance, totalIn, totalOut, rows, count: Number(count), truncated: Number(count) > rows.length };
}

/** Tautan dokumen sumber mutasi (modul lain menambah jenisnya di tahap masing-masing). */
export function refUrl(refType, refId) {
  if (!refId) return null;
  if (refType === 'goods_receipt') return `/pengadaan/penerimaan/${refId}`;
  if (refType === 'sale') return `/penjualan/${refId}`;
  return null;
}

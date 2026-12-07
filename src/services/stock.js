import dayjs from 'dayjs';
import { HttpError } from '../lib/http-error.js';

/**
 * Service stok (Bagian 6 R1–R4, R10): satu-satunya tempat yang boleh mengubah batches.qty_on_hand.
 * Semua fungsi yang mengubah stok menerima `conn` yang SEDANG dalam transaksi, agar saldo batch dan
 * baris stock_movements selalu tersimpan bersama (atau batal bersama).
 */

export const MOVEMENT_TYPES = Object.freeze(['receive', 'sale', 'sale_void', 'return_supplier', 'opname', 'destroy']);
export const MOVEMENT_LABELS = Object.freeze({
  receive: 'Penerimaan',
  sale: 'Penjualan',
  sale_void: 'Batal penjualan',
  return_supplier: 'Retur supplier',
  opname: 'Stok opname',
  destroy: 'Pemusnahan',
});

/** Tanggal hari ini (WIB) dalam format YYYY-MM-DD. */
export const today = () => dayjs().format('YYYY-MM-DD');

/** R1: jumlah dalam satuan dasar. */
export function toBaseQty(qty, conversionQty) {
  const q = Number(qty);
  const c = Number(conversionQty);
  if (!Number.isInteger(q) || !Number.isInteger(c) || q < 0 || c < 1) throw new RangeError('Jumlah/isi satuan tidak valid');
  return q * c;
}

const round = (n, dp) => {
  const f = 10 ** dp;
  return Math.round((n + Number.EPSILON) * f) / f;
};

/** R10: harga pokok per satuan dasar = harga × (1 − diskon%) × (1 + PPN%) ÷ isi, 4 desimal. */
export function costPerBaseUnit({ unitCost, discountPct = 0, ppnPct = 0, conversionQty }) {
  const value = (Number(unitCost) * (100 - Number(discountPct)) * (100 + Number(ppnPct))) / (10000 * Number(conversionQty));
  return round(value, 4);
}

/**
 * Nilai satu baris faktur penerimaan, dibulatkan ke rupiah per baris:
 * bruto = qty × harga; diskon = bruto × diskon%; PPN = (bruto − diskon) × PPN%; total = bruto − diskon + PPN.
 */
export function receiptLineAmounts({ qty, unitCost, discountPct = 0, ppnPct = 0 }) {
  const gross = round(Number(qty) * Number(unitCost), 2);
  const discount = Math.round((gross * Number(discountPct)) / 100);
  const ppn = Math.round(((gross - discount) * Number(ppnPct)) / 100);
  return { gross, discount, ppn, total: round(gross - discount + ppn, 2) };
}

/** Status batch untuk tampilan (R4). */
export function batchState(batch, onDate = today()) {
  if (batch.status === 'destroyed') return 'destroyed';
  if (String(batch.expiry_date) <= onDate) return 'expired';
  if (Number(batch.qty_on_hand) <= 0) return 'empty';
  return 'sellable';
}

/** Status stok produk untuk daftar stok: habis / kritis (≤ minimum) / aman. */
export function stockStatus(sellableQty, minStock) {
  if (sellableQty <= 0) return 'habis';
  if (sellableQty <= Number(minStock || 0)) return 'kritis';
  return 'aman';
}

/**
 * R3 FEFO (fungsi murni): bagi `qtyBase` ke batch yang SUDAH diurutkan expiry ASC, id ASC.
 * Mengembalikan alokasi dan kekurangan (0 jika cukup).
 */
export function planFefo(batches, qtyBase) {
  let remaining = Number(qtyBase);
  const allocations = [];
  for (const b of batches) {
    if (remaining <= 0) break;
    const available = Number(b.qty_on_hand);
    if (available <= 0) continue;
    const take = Math.min(available, remaining);
    allocations.push({ batchId: Number(b.id), qty: take, costPerBaseUnit: Number(b.cost_per_base_unit), expiryDate: b.expiry_date, batchNo: b.batch_no });
    remaining -= take;
  }
  return { allocations, shortage: Math.max(0, remaining) };
}

export class InsufficientStockError extends HttpError {
  constructor({ productId, productName, requested, available, unitName }) {
    const unit = unitName ? ` ${unitName}` : '';
    super(
      409,
      `Stok ${productName || 'obat'} tidak cukup: diminta ${requested.toLocaleString('id-ID')}${unit}, tersedia ${available.toLocaleString('id-ID')}${unit}.`,
      { code: 'INSUFFICIENT_STOCK' },
    );
    Object.assign(this, { productId, requested, available });
  }
}

/**
 * R2: ubah saldo satu batch dan catat mutasinya. Batch dikunci (FOR UPDATE) dulu;
 * saldo tidak boleh minus.
 */
export async function recordMovement(conn, { batchId, qtyChange, type, refType = null, refId = null, note = null, userId = null }) {
  if (!MOVEMENT_TYPES.includes(type)) throw new Error(`Jenis mutasi tidak dikenal: ${type}`);
  if (!Number.isInteger(qtyChange) || qtyChange === 0) throw new Error('Perubahan stok harus bilangan bulat bukan nol');
  const [rows] = await conn.execute('SELECT id, product_id, qty_on_hand FROM batches WHERE id = ? FOR UPDATE', [batchId]);
  if (!rows.length) throw new Error(`Batch ${batchId} tidak ditemukan`);
  const qtyAfter = Number(rows[0].qty_on_hand) + qtyChange;
  if (qtyAfter < 0) throw new HttpError(409, 'Stok batch tidak cukup.', { code: 'INSUFFICIENT_STOCK' });
  await conn.execute('UPDATE batches SET qty_on_hand = ? WHERE id = ?', [qtyAfter, batchId]);
  const [res] = await conn.execute(
    `INSERT INTO stock_movements (batch_id, product_id, type, qty_change, qty_after, ref_type, ref_id, note, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [batchId, rows[0].product_id, type, qtyChange, qtyAfter, refType, refId, note, userId],
  );
  return { movementId: res.insertId, productId: Number(rows[0].product_id), qtyAfter };
}

/** Penerimaan: buat batch baru lalu tambahkan stoknya lewat mutasi `receive`. */
export async function receiveIntoNewBatch(
  conn,
  { productId, batchNo, expiryDate, costPerBaseUnit: cost, qtyBase, goodsReceiptItemId = null, refType = 'goods_receipt', refId = null, userId = null, note = null },
) {
  if (!Number.isInteger(qtyBase) || qtyBase <= 0) throw new Error('Jumlah terima harus lebih dari 0');
  const [res] = await conn.execute(
    `INSERT INTO batches (product_id, batch_no, expiry_date, cost_per_base_unit, qty_on_hand, status, goods_receipt_item_id)
     VALUES (?, ?, ?, ?, 0, 'active', ?)`,
    [productId, batchNo, expiryDate, cost, goodsReceiptItemId],
  );
  const batchId = res.insertId;
  await recordMovement(conn, { batchId, qtyChange: qtyBase, type: 'receive', refType, refId, note, userId });
  return batchId;
}

/** Kunci batch yang boleh dijual (R3/R4): aktif, belum kedaluwarsa, ada sisa; urut FEFO. */
export async function lockSellableBatches(conn, productId, onDate = today()) {
  const [rows] = await conn.execute(
    `SELECT id, batch_no, expiry_date, cost_per_base_unit, qty_on_hand
       FROM batches
      WHERE product_id = ? AND status = 'active' AND expiry_date > ? AND qty_on_hand > 0
      ORDER BY expiry_date ASC, id ASC
      FOR UPDATE`,
    [productId, onDate],
  );
  return rows;
}

/**
 * R3: kurangi stok produk dengan FEFO. Jika tidak cukup, lempar InsufficientStockError
 * (pemanggil me-rollback seluruh transaksi). Mengembalikan alokasi per batch beserta harga pokoknya (untuk R9).
 */
export async function deductFefo(
  conn,
  { productId, qtyBase, type = 'sale', refType = null, refId = null, note = null, userId = null, onDate = today(), productName, unitName },
) {
  if (!Number.isInteger(qtyBase) || qtyBase <= 0) throw new Error('Jumlah keluar harus lebih dari 0');
  const batches = await lockSellableBatches(conn, productId, onDate);
  const { allocations, shortage } = planFefo(batches, qtyBase);
  if (shortage > 0) {
    let name = productName;
    let unit = unitName;
    if (!name || !unit) {
      const [[p]] = await conn.execute('SELECT name, base_unit FROM products WHERE id = ?', [productId]);
      name = name || p?.name;
      unit = unit || p?.base_unit;
    }
    throw new InsufficientStockError({ productId, productName: name, requested: qtyBase, available: qtyBase - shortage, unitName: unit });
  }
  for (const a of allocations) {
    await recordMovement(conn, { batchId: a.batchId, qtyChange: -a.qty, type, refType, refId, note, userId });
  }
  return allocations;
}

// ---------- Baca (tanpa kunci) ----------

/** Stok yang bisa dijual per produk (batch aktif, belum ED). */
export async function sellableQty(conn, productId, onDate = today()) {
  const [[row]] = await conn.execute(
    `SELECT COALESCE(SUM(qty_on_hand), 0) AS qty FROM batches
      WHERE product_id = ? AND status = 'active' AND expiry_date > ?`,
    [productId, onDate],
  );
  return Number(row.qty);
}

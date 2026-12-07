import dayjs from 'dayjs';
import { getPool, withTransaction } from '../../config/db.js';
import { HttpError } from '../../lib/http-error.js';
import { isDuplicateKey } from '../../lib/db-errors.js';
import { audit } from '../../services/audit.js';
import { nextDocNumber, DOC_PREFIXES } from '../../services/sequence.js';
import { costPerBaseUnit, receiptLineAmounts, receiveIntoNewBatch, toBaseQty } from '../../services/stock.js';
import { isShortExpiry } from './validators.js';

export class ReceiptError extends HttpError {
  constructor(errors, status = 422) {
    super(status, errors._form || 'Periksa kembali isian yang ditandai merah.', { code: 'VALIDATION' });
    this.errors = errors;
  }
}

const itemError = (idx, field, message) => new ReceiptError({ items: { [idx]: { [field]: message } } });

/** Jatuh tempo default = tanggal faktur + termin supplier. */
export const defaultDueDate = (invoiceDate, termDays) => dayjs(invoiceDate).add(Number(termDays) || 0, 'day').format('YYYY-MM-DD');

export async function listSupplierOptions() {
  const [rows] = await getPool().query(
    'SELECT id, name, payment_term_days FROM suppliers WHERE is_active = 1 ORDER BY name',
  );
  return rows;
}

/**
 * Simpan penerimaan barang (Bagian 5.4): faktur + item, batch baru per baris, stok bertambah
 * lewat mutasi `receive`, harga pokok per satuan dasar (R10). Semua dalam satu transaksi.
 */
export async function createReceipt(data, { userId, ip }) {
  return withTransaction(async (conn) => {
    const [[supplier]] = await conn.execute('SELECT id, name, is_active, payment_term_days FROM suppliers WHERE id = ?', [data.supplier_id]);
    if (!supplier) throw new ReceiptError({ supplier_id: 'Supplier tidak ditemukan' });
    if (!supplier.is_active) throw new ReceiptError({ supplier_id: 'Supplier sudah dinonaktifkan' });

    // Ambil data obat & satuan dari database (isi satuan tidak dipercaya dari browser).
    const productIds = [...new Set(data.items.map((i) => i.product_id))];
    const [products] = await conn.query(
      'SELECT id, name, is_active, base_unit FROM products WHERE id IN (?)',
      [productIds],
    );
    const [units] = await conn.query(
      'SELECT id, product_id, unit_name, conversion_qty, sell_price, is_base FROM product_units WHERE product_id IN (?)',
      [productIds],
    );
    const productById = new Map(products.map((p) => [Number(p.id), p]));
    const unitById = new Map(units.map((u) => [Number(u.id), u]));
    const baseUnitByProduct = new Map(units.filter((u) => u.is_base).map((u) => [Number(u.product_id), u]));

    const ppnPct = data.ppn_pct;
    const lines = data.items.map((it, idx) => {
      const product = productById.get(it.product_id);
      if (!product) throw itemError(idx, 'product_id', 'Obat tidak ditemukan');
      if (!product.is_active) throw itemError(idx, 'product_id', `${product.name} sudah dinonaktifkan`);
      const unit = unitById.get(it.unit_id);
      if (!unit || Number(unit.product_id) !== it.product_id) throw itemError(idx, 'unit_id', 'Satuan tidak valid untuk obat ini');
      const conversion = Number(unit.conversion_qty);
      const amounts = receiptLineAmounts({ qty: it.qty, unitCost: it.unit_cost, discountPct: it.discount_pct, ppnPct });
      return {
        ...it,
        product,
        unit,
        conversion,
        qtyBase: toBaseQty(it.qty, conversion),
        cost: costPerBaseUnit({ unitCost: it.unit_cost, discountPct: it.discount_pct, ppnPct, conversionQty: conversion }),
        amounts,
      };
    });

    const totals = lines.reduce(
      (t, l) => ({
        subtotal: t.subtotal + l.amounts.gross,
        discount: t.discount + l.amounts.discount,
        ppn: t.ppn + l.amounts.ppn,
        total: t.total + l.amounts.total,
      }),
      { subtotal: 0, discount: 0, ppn: 0, total: 0 },
    );

    const receiptNo = await nextDocNumber(conn, DOC_PREFIXES.goodsReceipt);
    const dueDate = data.due_date || defaultDueDate(data.invoice_date, supplier.payment_term_days);
    let receiptId;
    try {
      const [res] = await conn.execute(
        `INSERT INTO goods_receipts
           (receipt_no, supplier_id, invoice_no, invoice_date, received_date, due_date,
            subtotal, discount_total, ppn_total, total, paid_total, payment_status, notes, received_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', ?, ?)`,
        [
          receiptNo, supplier.id, data.invoice_no, data.invoice_date, data.received_date, dueDate,
          totals.subtotal, totals.discount, totals.ppn, Math.round(totals.total), data.notes, userId,
        ],
      );
      receiptId = res.insertId;
    } catch (err) {
      if (isDuplicateKey(err)) {
        throw new ReceiptError({ invoice_no: `Faktur ${data.invoice_no} dari ${supplier.name} sudah pernah diterima` }, 409);
      }
      throw err;
    }

    const warnings = [];
    for (const l of lines) {
      const [itemRes] = await conn.execute(
        `INSERT INTO goods_receipt_items
           (goods_receipt_id, product_id, unit_id, unit_name, qty, conversion_qty, qty_base, unit_cost,
            discount_pct, ppn_pct, cost_per_base_unit, batch_no, expiry_date, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          receiptId, l.product_id, l.unit_id, l.unit.unit_name, l.qty, l.conversion, l.qtyBase, l.unit_cost,
          l.discount_pct, ppnPct, l.cost, l.batch_no, l.expiry_date, l.amounts.total,
        ],
      );
      const batchId = await receiveIntoNewBatch(conn, {
        productId: l.product_id,
        batchNo: l.batch_no,
        expiryDate: l.expiry_date,
        costPerBaseUnit: l.cost,
        qtyBase: l.qtyBase,
        goodsReceiptItemId: itemRes.insertId,
        refType: 'goods_receipt',
        refId: receiptId,
        userId,
        note: `Faktur ${data.invoice_no}`,
      });
      await conn.execute('UPDATE goods_receipt_items SET batch_id = ? WHERE id = ?', [batchId, itemRes.insertId]);

      warnings.push(...lineWarnings(l, data.received_date, baseUnitByProduct.get(l.product_id)));
    }

    await audit(
      {
        userId,
        action: 'goods_receipt_create',
        entity: 'goods_receipts',
        entityId: receiptId,
        after: {
          receipt_no: receiptNo,
          supplier: supplier.name,
          invoice_no: data.invoice_no,
          total: Math.round(totals.total),
          items: lines.map((l) => ({ product: l.product.name, qty: l.qty, unit: l.unit.unit_name, batch: l.batch_no, ed: l.expiry_date, cost_per_base: l.cost })),
        },
        ip,
      },
      conn,
    );

    return { id: receiptId, receiptNo, warnings };
  });
}

/** Peringatan (tidak menghalangi simpan): ED < 6 bulan, dan R11 harga jual < harga pokok baru. */
export function lineWarnings(line, receivedDate, baseUnit) {
  const out = [];
  const name = line.product.name;
  if (isShortExpiry(line.expiry_date, receivedDate)) {
    out.push(`${name} batch ${line.batch_no}: ED ${dayjs(line.expiry_date).format('DD/MM/YYYY')} kurang dari 6 bulan dari tanggal terima.`);
  }
  if (baseUnit && Number(baseUnit.sell_price) < line.cost) {
    out.push(
      `${name}: harga jual Rp ${Number(baseUnit.sell_price).toLocaleString('id-ID')}/${baseUnit.unit_name} lebih rendah dari harga pokok baru Rp ${Math.ceil(line.cost).toLocaleString('id-ID')}/${baseUnit.unit_name}.`,
    );
  }
  return out;
}

// ---------- Baca ----------

export async function listReceipts({ q, supplierId, from, to, limit, offset }) {
  const where = [];
  const params = [];
  if (q) {
    where.push('(gr.receipt_no LIKE ? OR gr.invoice_no LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  if (supplierId) {
    where.push('gr.supplier_id = ?');
    params.push(supplierId);
  }
  if (from) {
    where.push('gr.received_date >= ?');
    params.push(from);
  }
  if (to) {
    where.push('gr.received_date <= ?');
    params.push(to);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pool = getPool();
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM goods_receipts gr ${whereSql}`, params);
  const [rows] = await pool.query(
    `SELECT gr.id, gr.receipt_no, gr.invoice_no, gr.invoice_date, gr.received_date, gr.due_date, gr.total,
            gr.payment_status, s.name AS supplier_name,
            (SELECT COUNT(*) FROM goods_receipt_items i WHERE i.goods_receipt_id = gr.id) AS item_count
       FROM goods_receipts gr
       JOIN suppliers s ON s.id = gr.supplier_id
       ${whereSql}
      ORDER BY gr.received_date DESC, gr.id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return { total, rows };
}

export async function getReceipt(id) {
  const pool = getPool();
  const [[receipt]] = await pool.execute(
    `SELECT gr.*, s.name AS supplier_name, s.phone AS supplier_phone, u.name AS received_by_name
       FROM goods_receipts gr
       JOIN suppliers s ON s.id = gr.supplier_id
       JOIN users u ON u.id = gr.received_by
      WHERE gr.id = ?`,
    [id],
  );
  if (!receipt) return null;
  const [items] = await pool.execute(
    `SELECT i.*, p.name AS product_name, p.sku, p.base_unit, b.qty_on_hand AS batch_qty, b.status AS batch_status,
            (SELECT bu.sell_price FROM product_units bu WHERE bu.product_id = i.product_id AND bu.is_base = 1) AS base_price
       FROM goods_receipt_items i
       JOIN products p ON p.id = i.product_id
       LEFT JOIN batches b ON b.id = i.batch_id
      WHERE i.goods_receipt_id = ?
      ORDER BY i.id`,
    [id],
  );
  receipt.items = items;
  return receipt;
}

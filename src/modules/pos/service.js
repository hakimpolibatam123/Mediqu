import { getPool, withTransaction } from '../../config/db.js';
import { HttpError } from '../../lib/http-error.js';
import { isDuplicateKey } from '../../lib/db-errors.js';
import { audit } from '../../services/audit.js';
import { nextDocNumber, DOC_PREFIXES } from '../../services/sequence.js';
import { deductFefo, today } from '../../services/stock.js';
import { getSetting } from '../../services/settings.js';
import { verifyGrant } from '../../services/approvals.js';
import { saleTotals, lineAmounts, discountPct, discountNeedsApproval, changeAmount } from '../../services/pricing.js';
import { drugClassRule, restrictedLabel } from './rules.js';
import { getOpenShift } from './shift.js';
import { PAYMENT_LABELS } from './validators.js';

/** Kesalahan transaksi dengan pesan per kolom/baris untuk ditampilkan di POS. */
export class SaleError extends HttpError {
  constructor(message, { status = 422, errors = {}, code = 'SALE_INVALID' } = {}) {
    super(status, message, { code });
    this.errors = errors;
  }
}

const itemError = (idx, field, message, status = 422, code) =>
  new SaleError(message, { status, code, errors: { items: { [idx]: { [field]: message } } } });

/** Muat obat & satuan untuk baris keranjang (hanya obat aktif). */
async function loadCartProducts(items) {
  const productIds = [...new Set(items.map((i) => i.product_id))];
  const unitIds = [...new Set(items.map((i) => i.unit_id))];
  const [products] = await getPool().query(
    `SELECT id, name, strength, drug_class, is_owa, is_precursor, is_oot, max_qty_per_sale, base_unit, is_active
       FROM products WHERE id IN (?)`,
    [productIds],
  );
  const [units] = await getPool().query(
    'SELECT id, product_id, unit_name, conversion_qty, sell_price FROM product_units WHERE id IN (?)',
    [unitIds],
  );
  return {
    products: new Map(products.map((p) => [Number(p.id), p])),
    units: new Map(units.map((u) => [Number(u.id), u])),
  };
}

const displayName = (p) => [p.name, p.strength].filter(Boolean).join(' ');

/**
 * Validasi & hitung keranjang tanpa mengubah data (dipakai saat simpan; Tahap 5 memakainya juga
 * sebelum membuat QRIS dinamis, R24). Server selalu memakai harga dari database (R8).
 */
export async function prepareSale(data, { userId }) {
  const { products, units } = await loadCartProducts(data.items);
  const lines = [];
  const perProduct = new Map(); // product_id -> qty_base total (batas prekursor/OOT)
  const approvals = [];

  data.items.forEach((item, idx) => {
    const p = products.get(item.product_id);
    if (!p || !p.is_active) throw itemError(idx, '_row', 'Obat ini tidak ditemukan atau sudah nonaktif.');
    const u = units.get(item.unit_id);
    if (!u || Number(u.product_id) !== Number(p.id)) throw itemError(idx, 'unit_id', 'Satuan tidak valid. Pilih ulang satuannya.');

    const rule = drugClassRule(p);
    if (rule.status === 'blocked') throw itemError(idx, '_row', `${displayName(p)}: ${rule.message}`, 422, 'DRUG_CLASS_BLOCKED');
    let approvedBy = null;
    if (rule.status === 'needs_approval') {
      const g = verifyGrant(item.grant, { cartId: data.cart_id, userId });
      if (!g || g.action !== 'owa' || g.productId !== Number(p.id)) {
        throw itemError(idx, '_row', `${displayName(p)}: perlu persetujuan PIN apoteker (OWA).`, 409, 'APPROVAL_REQUIRED');
      }
      approvedBy = g.approverId;
      approvals.push({ action: 'owa_approval', approverId: g.approverId, productId: Number(p.id), name: displayName(p) });
    }

    const qtyBase = item.qty * Number(u.conversion_qty);
    const amounts = lineAmounts({ qty: item.qty, unitPrice: u.sell_price, discount: item.discount });
    if (item.discount > amounts.gross) throw itemError(idx, 'discount', 'Diskon melebihi harga item.');
    if (rule.requiresCustomerName) {
      perProduct.set(Number(p.id), (perProduct.get(Number(p.id)) || 0) + qtyBase);
      if (!data.customer_name) {
        throw new SaleError(`${displayName(p)} termasuk ${restrictedLabel(p)}: nama pelanggan wajib diisi.`, {
          errors: { customer_name: 'Nama pelanggan wajib diisi untuk obat prekursor/OOT' },
          code: 'CUSTOMER_REQUIRED',
        });
      }
      if (rule.maxQtyBase && perProduct.get(Number(p.id)) > rule.maxQtyBase) {
        throw itemError(idx, 'qty', `${displayName(p)}: maksimal ${rule.maxQtyBase.toLocaleString('id-ID')} ${p.base_unit} per penjualan.`, 422, 'MAX_QTY');
      }
    }
    lines.push({
      idx,
      product: p,
      unit: u,
      qty: item.qty,
      qtyBase,
      unitPrice: Number(u.sell_price),
      discount: amounts.discount,
      lineTotal: amounts.total,
      approvedBy,
    });
  });

  const salesSettings = await getSetting('sales');
  const totals = saleTotals({
    lines,
    transactionDiscount: data.transaction_discount,
    method: data.payment.method,
    cashRounding: Boolean(salesSettings.cash_rounding_100),
  });
  if (data.transaction_discount > totals.subtotal - totals.itemDiscountTotal) {
    throw new SaleError('Diskon transaksi melebihi total belanja.', { errors: { transaction_discount: 'Diskon melebihi total belanja' } });
  }

  // R12: total diskon di atas batas kasir perlu PIN admin/apoteker.
  const pct = discountPct(totals);
  let discountApprovedBy = null;
  if (discountNeedsApproval(pct, salesSettings.cashier_discount_limit_pct)) {
    const g = verifyGrant(data.discount_grant, { cartId: data.cart_id, userId });
    if (!g || g.action !== 'discount' || !(g.maxPct + 1e-9 >= pct)) {
      throw new SaleError(
        `Total diskon ${pct.toLocaleString('id-ID')}% melebihi batas kasir ${salesSettings.cashier_discount_limit_pct}%. Perlu PIN admin atau apoteker.`,
        { status: 409, code: 'APPROVAL_REQUIRED', errors: { transaction_discount: 'Perlu persetujuan PIN' } },
      );
    }
    discountApprovedBy = g.approverId;
    approvals.push({ action: 'discount_override', approverId: g.approverId, pct });
  }

  // Pembayaran
  const { method } = data.payment;
  let paid = totals.total;
  let change = 0;
  if (method === 'tunai') {
    paid = data.payment.paid_amount;
    if (paid < totals.total) {
      throw new SaleError('Nominal yang dibayar kurang dari total.', { errors: { paid_amount: 'Nominal kurang dari total' }, code: 'UNDERPAID' });
    }
    change = changeAmount(paid, totals.total);
  }
  return { lines, totals, discountPct: pct, discountApprovedBy, approvals, paid, change };
}

async function findByClientRef(cartId) {
  const [rows] = await getPool().query('SELECT id, invoice_no, total, change_amount, paid_amount FROM sales WHERE client_ref = ?', [cartId]);
  return rows[0] || null;
}

const DEADLOCK = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * Simpan penjualan dalam satu transaksi: nomor INV, item (snapshot R8), potong stok FEFO (R3) dengan
 * alokasi per batch (sale_item_batches) dan HPP (R9). Stok kurang -> seluruh transaksi dibatalkan.
 * Idempoten per keranjang (`cart_id`): kirim ulang mengembalikan transaksi yang sama.
 */
export async function createSale(data, { userId, ip }) {
  const existing = await findByClientRef(data.cart_id);
  if (existing) return { ...saleResult(existing), duplicate: true };

  const shift = await getOpenShift(userId);
  if (!shift) throw new SaleError('Shift belum dibuka. Buka shift terlebih dahulu.', { status: 409, code: 'NO_SHIFT' });

  const prepared = await prepareSale(data, { userId });
  const { lines, totals } = prepared;
  const method = data.payment.method;
  const confirmation = method === 'qris' ? 'manual' : null; // Tahap 4: QRIS statis, dikonfirmasi kasir

  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await withTransaction(async (conn) => {
        const invoiceNo = await nextDocNumber(conn, DOC_PREFIXES.sale);
        const [res] = await conn.execute(
          `INSERT INTO sales (invoice_no, client_ref, shift_id, cashier_id, customer_name, subtotal, item_discount_total,
                              transaction_discount, discount_approved_by, service_fee_total, rounding, total,
                              payment_method, payment_confirmation, payment_ref, paid_amount, change_amount, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')`,
          [
            invoiceNo, data.cart_id, shift.id, userId, data.customer_name, totals.subtotal, totals.itemDiscountTotal,
            totals.transactionDiscount, prepared.discountApprovedBy, totals.serviceFeeTotal, totals.rounding, totals.total,
            method, confirmation, method === 'tunai' ? null : data.payment.ref, prepared.paid, prepared.change,
          ],
        );
        const saleId = res.insertId;

        for (const l of lines) {
          const [ir] = await conn.execute(
            `INSERT INTO sale_items (sale_id, item_kind, product_id, unit_id, name_snapshot, unit_snapshot, drug_class_snapshot,
                                     conversion_qty, qty, qty_base, unit_price, discount, line_total, approved_by)
             VALUES (?, 'product', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              saleId, l.product.id, l.unit.id, displayName(l.product), l.unit.unit_name, l.product.drug_class,
              l.unit.conversion_qty, l.qty, l.qtyBase, l.unitPrice, l.discount, l.lineTotal, l.approvedBy,
            ],
          );
          l.saleItemId = ir.insertId;
        }

        // Potong stok berurutan per id obat agar dua transaksi bersamaan mengunci batch dengan urutan sama.
        const qtyByProduct = new Map();
        for (const l of lines) qtyByProduct.set(Number(l.product.id), (qtyByProduct.get(Number(l.product.id)) || 0) + l.qtyBase);
        const pools = new Map();
        for (const productId of [...qtyByProduct.keys()].sort((a, b) => a - b)) {
          const line = lines.find((l) => Number(l.product.id) === productId);
          const allocations = await deductFefo(conn, {
            productId,
            qtyBase: qtyByProduct.get(productId),
            type: 'sale',
            refType: 'sale',
            refId: saleId,
            note: invoiceNo,
            userId,
            productName: displayName(line.product),
            unitName: line.product.base_unit,
          });
          pools.set(productId, allocations.map((a) => ({ ...a })));
        }

        // Bagi alokasi batch ke baris keranjang (urutan FEFO), simpan HPP per baris (R9).
        let saleCost = 0;
        for (const l of lines) {
          const pool = pools.get(Number(l.product.id));
          let need = l.qtyBase;
          let cost = 0;
          while (need > 0) {
            const a = pool[0];
            const take = Math.min(a.qty, need);
            await conn.execute(
              'INSERT INTO sale_item_batches (sale_item_id, batch_id, product_id, qty_base, cost_per_base_unit) VALUES (?, ?, ?, ?, ?)',
              [l.saleItemId, a.batchId, l.product.id, take, a.costPerBaseUnit],
            );
            cost += take * a.costPerBaseUnit;
            a.qty -= take;
            need -= take;
            if (a.qty === 0) pool.shift();
          }
          cost = Math.round(cost * 10000) / 10000;
          saleCost += cost;
          await conn.execute('UPDATE sale_items SET cost_total = ? WHERE id = ?', [cost, l.saleItemId]);
        }
        await conn.execute('UPDATE sales SET cost_total = ? WHERE id = ?', [Math.round(saleCost * 10000) / 10000, saleId]);

        for (const a of prepared.approvals) {
          await audit(
            {
              userId,
              action: a.action,
              entity: 'sales',
              entityId: saleId,
              after: { invoice_no: invoiceNo, approved_by: a.approverId, ...(a.productId ? { product_id: a.productId, product: a.name } : { discount_pct: a.pct }) },
              ip,
            },
            conn,
          );
        }
        if (confirmation === 'manual') {
          await audit(
            { userId, action: 'qris_static_confirm', entity: 'sales', entityId: saleId, after: { invoice_no: invoiceNo, total: totals.total }, ip },
            conn,
          );
        }
        return { id: saleId, invoice_no: invoiceNo, total: totals.total, change_amount: prepared.change, paid_amount: prepared.paid };
      });
      return saleResult(result);
    } catch (err) {
      if (isDuplicateKey(err) && /client_ref/.test(err.message || '')) {
        const again = await findByClientRef(data.cart_id);
        if (again) return { ...saleResult(again), duplicate: true };
      }
      if (DEADLOCK.has(err.code) && attempt < 3) continue;
      throw err;
    }
  }
}

const saleResult = (s) => ({
  id: Number(s.id),
  invoiceNo: s.invoice_no,
  total: Number(s.total),
  paid: Number(s.paid_amount),
  change: Number(s.change_amount),
});

export async function recordUnmetRequest({ productId, requestedName, qty, note, userId }) {
  const [res] = await getPool().execute(
    'INSERT INTO unmet_requests (product_id, requested_name, qty, note, user_id) VALUES (?, ?, ?, ?, ?)',
    [productId, requestedName, qty, note, userId],
  );
  return res.insertId;
}

export { PAYMENT_LABELS, today };

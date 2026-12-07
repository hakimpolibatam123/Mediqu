import { getPool, withTransaction } from '../../config/db.js';
import { HttpError } from '../../lib/http-error.js';
import { audit } from '../../services/audit.js';
import { recordMovement, today } from '../../services/stock.js';
import { consumeApproval } from '../../services/approvals.js';

export class VoidError extends HttpError {
  constructor(message, { status = 422, errors = {}, code = 'VOID_INVALID' } = {}) {
    super(status, message, { code });
    this.errors = errors;
  }
}

/** Daftar penjualan. `cashierId` diisi untuk kasir (hanya transaksi miliknya sendiri). */
export async function listSales({ q, from, to, cashierId, method, status, limit, offset }) {
  const where = [];
  const params = [];
  if (from) {
    where.push('s.created_at >= ?');
    params.push(`${from} 00:00:00`);
  }
  if (to) {
    where.push('s.created_at <= ?');
    params.push(`${to} 23:59:59`);
  }
  if (cashierId) {
    where.push('s.cashier_id = ?');
    params.push(cashierId);
  }
  if (method) {
    where.push('s.payment_method = ?');
    params.push(method);
  }
  if (status) {
    where.push('s.status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(s.invoice_no LIKE ? OR s.customer_name LIKE ? OR s.payment_ref = ?)');
    params.push(`%${q}%`, `%${q}%`, q);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [[stats]] = await getPool().query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(s.status = 'completed'), 0) AS completed,
            COALESCE(SUM(CASE WHEN s.status = 'completed' THEN s.total END), 0) AS amount,
            COALESCE(SUM(s.status = 'void'), 0) AS voided
       FROM sales s ${clause}`,
    params,
  );
  const [rows] = await getPool().query(
    `SELECT s.id, s.invoice_no, s.created_at, s.customer_name, s.total, s.payment_method, s.payment_confirmation, s.status,
            u.name AS cashier_name,
            (SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.id) AS item_count
       FROM sales s JOIN users u ON u.id = s.cashier_id
       ${clause}
      ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return {
    total: Number(stats.total),
    summary: { completed: Number(stats.completed), amount: Number(stats.amount), voided: Number(stats.voided) },
    rows,
  };
}

export async function listCashierOptions() {
  const [rows] = await getPool().query(
    'SELECT DISTINCT u.id, u.name FROM users u JOIN sales s ON s.cashier_id = u.id ORDER BY u.name',
  );
  return rows;
}

export async function getSale(id) {
  const [rows] = await getPool().query(
    `SELECT s.*, u.name AS cashier_name, da.name AS discount_approver_name, vb.name AS voided_by_name,
            vr.name AS void_requested_by_name, sh.opened_at AS shift_opened_at
       FROM sales s
       JOIN users u ON u.id = s.cashier_id
       JOIN shifts sh ON sh.id = s.shift_id
       LEFT JOIN users da ON da.id = s.discount_approved_by
       LEFT JOIN users vb ON vb.id = s.voided_by
       LEFT JOIN users vr ON vr.id = s.void_requested_by
      WHERE s.id = ?`,
    [id],
  );
  const sale = rows[0];
  if (!sale) return null;
  const [items] = await getPool().query(
    `SELECT i.*, ab.name AS approved_by_name, p.sku, p.base_unit
       FROM sale_items i
       LEFT JOIN users ab ON ab.id = i.approved_by
       LEFT JOIN products p ON p.id = i.product_id
      WHERE i.sale_id = ? ORDER BY i.id`,
    [id],
  );
  const [batches] = await getPool().query(
    `SELECT sib.sale_item_id, sib.qty_base, sib.cost_per_base_unit, b.batch_no, b.expiry_date
       FROM sale_item_batches sib JOIN sale_items i ON i.id = sib.sale_item_id JOIN batches b ON b.id = sib.batch_id
      WHERE i.sale_id = ? ORDER BY sib.id`,
    [id],
  );
  sale.items = items.map((i) => ({ ...i, batches: batches.filter((b) => Number(b.sale_item_id) === Number(i.id)) }));
  return sale;
}

/** R13: void hanya transaksi hari yang sama (WIB). */
export const isVoidable = (sale, onDate = today()) =>
  sale.status === 'completed' && String(sale.created_at instanceof Date ? toDateString(sale.created_at) : sale.created_at).slice(0, 10) === onDate;

function toDateString(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * R13: void dengan PIN admin/apoteker + alasan. Stok dikembalikan ke batch yang sama persis
 * (mutasi `sale_void`), transaksi tidak pernah dihapus.
 */
export async function voidSale({ saleId, reason, approvalToken, userId, ip }) {
  const approval = consumeApproval(approvalToken, { action: 'void', requesterId: userId });
  if (approval.context?.sale_id && Number(approval.context.sale_id) !== Number(saleId)) {
    throw new VoidError('Persetujuan ini untuk transaksi lain. Masukkan PIN lagi.', { status: 409, code: 'APPROVAL_EXPIRED' });
  }

  return withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM sales WHERE id = ? FOR UPDATE', [saleId]);
    const sale = rows[0];
    if (!sale) throw new VoidError('Transaksi tidak ditemukan.', { status: 404 });
    if (sale.status === 'void') throw new VoidError('Transaksi ini sudah di-void.', { status: 409 });
    if (!isVoidable(sale)) throw new VoidError('Void hanya bisa untuk transaksi hari ini.', { status: 409 });

    const [allocs] = await conn.query(
      `SELECT sib.batch_id, sib.qty_base FROM sale_item_batches sib JOIN sale_items i ON i.id = sib.sale_item_id
        WHERE i.sale_id = ? ORDER BY sib.batch_id, sib.id`,
      [saleId],
    );
    for (const a of allocs) {
      await recordMovement(conn, {
        batchId: Number(a.batch_id),
        qtyChange: Number(a.qty_base),
        type: 'sale_void',
        refType: 'sale',
        refId: saleId,
        note: `Void ${sale.invoice_no}`,
        userId,
      });
    }

    // Uang tunai dikembalikan dari laci shift yang sedang terbuka milik yang melakukan void,
    // atau dari shift asal transaksi jika masih terbuka.
    const [[own]] = await conn.query("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' LIMIT 1", [userId]);
    let voidShiftId = own ? Number(own.id) : null;
    if (!voidShiftId) {
      const [[orig]] = await conn.query("SELECT id FROM shifts WHERE id = ? AND status = 'open'", [sale.shift_id]);
      voidShiftId = orig ? Number(orig.id) : null;
    }

    await conn.execute(
      `UPDATE sales SET status = 'void', void_reason = ?, voided_by = ?, void_requested_by = ?, voided_at = NOW(), void_shift_id = ?
        WHERE id = ?`,
      [reason, approval.approverId, userId, voidShiftId, saleId],
    );
    await audit(
      {
        userId,
        action: 'sale_void',
        entity: 'sales',
        entityId: saleId,
        before: { status: 'completed', total: Number(sale.total), payment_method: sale.payment_method },
        after: { status: 'void', reason, approved_by: approval.approverId, approver: approval.approverName, void_shift_id: voidShiftId },
        ip,
      },
      conn,
    );
    return {
      invoiceNo: sale.invoice_no,
      approverName: approval.approverName,
      cashRefund: sale.payment_method === 'tunai' ? Number(sale.total) : 0,
      voidShiftId,
    };
  });
}

/** Catat cetak struk; cetakan kedua dst. = CETAK ULANG (dicatat di audit, 5.7 & R22). */
export async function registerPrint(sale, { userId, ip }) {
  await getPool().execute('UPDATE sales SET print_count = print_count + 1 WHERE id = ?', [sale.id]);
  const reprint = Number(sale.print_count) > 0;
  if (reprint) {
    await audit({ userId, action: 'receipt_reprint', entity: 'sales', entityId: sale.id, after: { invoice_no: sale.invoice_no, print_no: Number(sale.print_count) + 1 }, ip });
  }
  return reprint;
}

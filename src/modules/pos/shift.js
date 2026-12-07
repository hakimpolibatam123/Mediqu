import { getPool, withTransaction } from '../../config/db.js';
import { HttpError } from '../../lib/http-error.js';
import { isDuplicateKey } from '../../lib/db-errors.js';
import { audit } from '../../services/audit.js';

/**
 * Shift kasir (5.10, R14). Kas seharusnya = modal awal + penjualan tunai − void tunai
 * − biaya dari laci. Biaya operasional baru ada di Tahap 9; sampai saat itu nilainya 0.
 */

export class ShiftError extends HttpError {
  constructor(message, { status = 422, errors = {} } = {}) {
    super(status, message, { code: 'SHIFT_INVALID' });
    this.errors = errors;
  }
}

/** R14 (fungsi murni). */
export function expectedCash({ openingCash, cashSales, cashVoids, drawerExpenses = 0 }) {
  return Math.round(Number(openingCash) + Number(cashSales) - Number(cashVoids) - Number(drawerExpenses));
}

export async function getOpenShift(userId, conn = getPool()) {
  const [rows] = await conn.query(
    `SELECT s.*, u.name AS user_name FROM shifts s JOIN users u ON u.id = s.user_id
      WHERE s.user_id = ? AND s.status = 'open' LIMIT 1`,
    [userId],
  );
  return rows[0] || null;
}

export async function getShift(id) {
  const [rows] = await getPool().query(
    'SELECT s.*, u.name AS user_name, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?',
    [id],
  );
  return rows[0] || null;
}

export async function openShift({ userId, openingCash, ip }) {
  try {
    const [res] = await getPool().execute('INSERT INTO shifts (user_id, opening_cash, status) VALUES (?, ?, ?)', [
      userId,
      openingCash,
      'open',
    ]);
    await audit({ userId, action: 'shift_open', entity: 'shifts', entityId: res.insertId, after: { opening_cash: openingCash }, ip });
    return res.insertId;
  } catch (err) {
    if (isDuplicateKey(err)) throw new ShiftError('Anda masih punya shift yang terbuka. Tutup dulu shift tersebut.', { status: 409 });
    throw err;
  }
}

/**
 * Ringkasan kas satu shift. Penjualan tunai = semua transaksi tunai di shift ini (termasuk yang kemudian
 * di-void); void tunai = transaksi tunai yang uangnya dikembalikan dari laci shift ini.
 */
export async function shiftSummary(shift, conn = getPool()) {
  const [[sales]] = await conn.query(
    `SELECT COUNT(*) AS trx_count,
            COALESCE(SUM(status = 'completed'), 0) AS completed_count,
            COALESCE(SUM(CASE WHEN payment_method = 'tunai' THEN total END), 0) AS cash_sales,
            COALESCE(SUM(CASE WHEN status = 'completed' THEN total END), 0) AS net_sales
       FROM sales WHERE shift_id = ?`,
    [shift.id],
  );
  const [byMethod] = await conn.query(
    `SELECT payment_method, COUNT(*) AS n, COALESCE(SUM(total), 0) AS amount
       FROM sales WHERE shift_id = ? AND status = 'completed' GROUP BY payment_method`,
    [shift.id],
  );
  const [[voids]] = await conn.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN payment_method = 'tunai' THEN total END), 0) AS cash_voids
       FROM sales WHERE void_shift_id = ? AND status = 'void'`,
    [shift.id],
  );
  const drawerExpenses = 0; // Tahap 9: biaya operasional yang dibayar dari laci shift ini
  const methods = Object.fromEntries(['tunai', 'qris', 'transfer', 'debit'].map((m) => [m, { count: 0, amount: 0 }]));
  for (const r of byMethod) methods[r.payment_method] = { count: Number(r.n), amount: Number(r.amount) };
  const summary = {
    trxCount: Number(sales.trx_count),
    completedCount: Number(sales.completed_count),
    netSales: Number(sales.net_sales),
    cashSales: Number(sales.cash_sales),
    voidCount: Number(voids.n),
    cashVoids: Number(voids.cash_voids),
    drawerExpenses,
    methods,
  };
  summary.expectedCash = expectedCash({
    openingCash: shift.opening_cash,
    cashSales: summary.cashSales,
    cashVoids: summary.cashVoids,
    drawerExpenses,
  });
  return summary;
}

export async function closeShift({ shiftId, userId, countedCash, note, ip }) {
  return withTransaction(async (conn) => {
    const [rows] = await conn.query("SELECT * FROM shifts WHERE id = ? AND user_id = ? AND status = 'open' FOR UPDATE", [shiftId, userId]);
    const shift = rows[0];
    if (!shift) throw new ShiftError('Shift tidak ditemukan atau sudah ditutup.', { status: 409 });
    const summary = await shiftSummary(shift, conn);
    const difference = Math.round(countedCash - summary.expectedCash);
    await conn.execute(
      `UPDATE shifts SET status = 'closed', closed_at = NOW(), expected_cash = ?, counted_cash = ?, difference = ?, note = ?
        WHERE id = ?`,
      [summary.expectedCash, countedCash, difference, note, shiftId],
    );
    await audit(
      { userId, action: 'shift_close', entity: 'shifts', entityId: shiftId, after: { expected_cash: summary.expectedCash, counted_cash: countedCash, difference }, ip },
      conn,
    );
    return { expectedCash: summary.expectedCash, difference };
  });
}

export async function listShifts({ userId = null, limit, offset }) {
  const where = userId ? 'WHERE s.user_id = ?' : '';
  const params = userId ? [userId] : [];
  const [[{ total }]] = await getPool().query(`SELECT COUNT(*) AS total FROM shifts s ${where}`, params);
  const [rows] = await getPool().query(
    `SELECT s.*, u.name AS user_name,
            (SELECT COUNT(*) FROM sales x WHERE x.shift_id = s.id AND x.status = 'completed') AS trx_count,
            (SELECT COALESCE(SUM(x.total), 0) FROM sales x WHERE x.shift_id = s.id AND x.status = 'completed') AS net_sales
       FROM shifts s JOIN users u ON u.id = s.user_id ${where}
      ORDER BY s.opened_at DESC, s.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return { total: Number(total), rows };
}

/**
 * Uji integrasi service stok terhadap MySQL sungguhan (Bagian 15 skenario 3, 4, 5).
 * Hanya berjalan jika MEDIQU_TEST_DB diisi nama database yang berakhiran "_test"; database itu
 * DIHAPUS dan dibuat ulang. Contoh (PowerShell):
 *   $env:MEDIQU_TEST_DB = "mediqu_test"; node --test tests/stock.integration.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const DB = process.env.MEDIQU_TEST_DB || '';
const enabled = /_test$/.test(DB);
const skip = enabled ? false : 'set MEDIQU_TEST_DB=<nama>_test untuk menjalankan uji integrasi stok';

let db;
let stock;
let receipts;
let pool;
let userId;

before(async () => {
  if (!enabled) return;
  process.env.DB_NAME = DB;
  db = await import('../src/config/db.js');
  const { runMigrations } = await import('../src/services/migrations.js');
  const { ensureInitialData } = await import('../src/services/bootstrap.js');
  stock = await import('../src/services/stock.js');
  receipts = await import('../src/modules/purchasing/service.js');

  const conn = await db.openConnection({ withDatabase: false });
  await conn.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await conn.end();
  let timer;
  pool = await Promise.race([
    db.connectWithRetry({
      onReady: async (p) => {
        await runMigrations();
        await ensureInitialData(p);
      },
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Database tidak tersambung')), 20000);
    }),
  ]).finally(() => clearTimeout(timer));
  [[{ id: userId }]] = await pool.query("SELECT id FROM users WHERE username = 'admin'");
});

after(async () => {
  if (db) await db.closeDb();
});

async function createProduct(name) {
  const [p] = await pool.query(
    "INSERT INTO products (sku, name, drug_class, base_unit, min_stock) VALUES (?, ?, 'bebas', 'tablet', 0)",
    [`T-${name}`, name],
  );
  const units = {};
  for (const [unit, conv, price] of [['tablet', 1, 1000], ['strip', 10, 9000], ['box', 100, 85000]]) {
    const [u] = await pool.query(
      'INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price, is_base) VALUES (?, ?, ?, ?, ?)',
      [p.insertId, unit, conv, price, conv === 1 ? 1 : 0],
    );
    units[unit] = u.insertId;
  }
  return { id: p.insertId, units };
}

test('skenario 3: terima 2 box (batch A & B), jual 150 tablet dengan FEFO, kartu stok cocok', { skip }, async () => {
  const [s] = await pool.query("INSERT INTO suppliers (name, payment_term_days) VALUES ('PBF Uji', 30)");
  const prod = await createProduct('Parasetamol Uji');
  const today = stock.today();

  const { id: receiptId, warnings } = await receipts.createReceipt(
    {
      supplier_id: s.insertId,
      invoice_no: 'INV-UJI-1',
      invoice_date: today,
      received_date: today,
      due_date: null,
      ppn_pct: 11,
      notes: null,
      items: [
        { product_id: prod.id, unit_id: prod.units.box, qty: 1, unit_cost: 50000, discount_pct: 0, batch_no: 'A', expiry_date: '2027-03-31' },
        { product_id: prod.id, unit_id: prod.units.box, qty: 1, unit_cost: 45000, discount_pct: 0, batch_no: 'B', expiry_date: '2027-01-31' },
      ],
    },
    { userId, ip: '127.0.0.1' },
  );
  assert.ok(receiptId > 0);
  assert.ok(Array.isArray(warnings));

  const [[gr]] = await pool.query('SELECT total, due_date FROM goods_receipts WHERE id = ?', [receiptId]);
  assert.equal(Number(gr.total), 105450); // (50.000 + 45.000) × 1,11
  assert.equal(stock.today() <= gr.due_date, true);

  const conn = await pool.getConnection();
  assert.equal(await stock.sellableQty(conn, prod.id), 200);
  conn.release();

  const allocations = await db.withTransaction((c) =>
    stock.deductFefo(c, { productId: prod.id, qtyBase: 150, type: 'sale', refType: 'test', refId: 1, userId }),
  );
  assert.deepEqual(allocations.map((a) => [a.batchNo, a.qty]), [['B', 100], ['A', 50]]);
  // Harga pokok batch: A = 50.000 × 1,11 ÷ 100 = 555; B = 45.000 × 1,11 ÷ 100 = 499,5
  assert.deepEqual(allocations.map((a) => a.costPerBaseUnit), [499.5, 555]);

  const [batches] = await pool.query('SELECT batch_no, qty_on_hand FROM batches WHERE product_id = ? ORDER BY batch_no', [prod.id]);
  assert.deepEqual(batches.map((b) => [b.batch_no, b.qty_on_hand]), [['A', 50], ['B', 0]]);

  // R2: saldo batch = jumlah mutasi; qty_after berurutan benar.
  const [moves] = await pool.query('SELECT batch_id, qty_change, qty_after FROM stock_movements WHERE product_id = ? ORDER BY id', [prod.id]);
  assert.equal(moves.length, 4);
  const [[sum]] = await pool.query('SELECT SUM(qty_change) AS s FROM stock_movements WHERE product_id = ?', [prod.id]);
  assert.equal(Number(sum.s), 50);
  for (const m of moves) assert.ok(m.qty_after >= 0);

  const { stockCard } = await import('../src/modules/inventory/service.js');
  const card = await stockCard(prod.id, { from: today, to: today });
  assert.equal(card.opening, 0);
  assert.equal(card.totalIn, 200);
  assert.equal(card.totalOut, 150);
  assert.equal(card.closing, 50);
});

test('skenario 4: dua penjualan bersamaan atas stok terakhir -> satu gagal, stok tidak minus', { skip }, async () => {
  const prod = await createProduct('Stok Terakhir');
  await db.withTransaction((c) =>
    stock.receiveIntoNewBatch(c, { productId: prod.id, batchNo: 'X1', expiryDate: '2028-01-01', costPerBaseUnit: 100, qtyBase: 10, userId }),
  );
  const sell = () =>
    db.withTransaction(async (c) => {
      const res = await stock.deductFefo(c, { productId: prod.id, qtyBase: 10, type: 'sale', userId });
      await new Promise((r) => setTimeout(r, 200)); // tahan kunci agar transaksi lain benar-benar menunggu
      return res;
    });
  const results = await Promise.allSettled([sell(), sell()]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.code, 'INSUFFICIENT_STOCK');
  assert.match(failed[0].reason.message, /Stok Stok Terakhir tidak cukup/);
  const [[b]] = await pool.query('SELECT qty_on_hand FROM batches WHERE product_id = ?', [prod.id]);
  assert.equal(b.qty_on_hand, 0);
});

test('skenario 5: batch kedaluwarsa tidak dihitung & tidak dijual', { skip }, async () => {
  const prod = await createProduct('Hampir ED');
  const today = stock.today();
  await db.withTransaction(async (c) => {
    await stock.receiveIntoNewBatch(c, { productId: prod.id, batchNo: 'OLD', expiryDate: today, costPerBaseUnit: 100, qtyBase: 30, userId });
    await stock.receiveIntoNewBatch(c, { productId: prod.id, batchNo: 'NEW', expiryDate: '2029-01-01', costPerBaseUnit: 100, qtyBase: 5, userId });
  });
  const conn = await pool.getConnection();
  assert.equal(await stock.sellableQty(conn, prod.id), 5);
  conn.release();
  await assert.rejects(
    db.withTransaction((c) => stock.deductFefo(c, { productId: prod.id, qtyBase: 6, userId })),
    (err) => err.code === 'INSUFFICIENT_STOCK' && err.available === 5,
  );
  const alloc = await db.withTransaction((c) => stock.deductFefo(c, { productId: prod.id, qtyBase: 5, userId }));
  assert.deepEqual(alloc.map((a) => a.batchNo), ['NEW']);
});

test('R2: saldo batch tidak bisa minus lewat mutasi langsung', { skip }, async () => {
  const prod = await createProduct('Tanpa Minus');
  const batchId = await db.withTransaction((c) =>
    stock.receiveIntoNewBatch(c, { productId: prod.id, batchNo: 'M1', expiryDate: '2029-01-01', costPerBaseUnit: 1, qtyBase: 3, userId }),
  );
  await assert.rejects(db.withTransaction((c) => stock.recordMovement(c, { batchId, qtyChange: -4, type: 'opname', userId })));
  const [[b]] = await pool.query('SELECT qty_on_hand FROM batches WHERE id = ?', [batchId]);
  assert.equal(b.qty_on_hand, 3);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM stock_movements WHERE batch_id = ?', [batchId]);
  assert.equal(n, 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { toBaseQty, costPerBaseUnit, receiptLineAmounts, planFefo, batchState, stockStatus } from '../src/services/stock.js';
import { receiptSchema, receiptErrors, isShortExpiry } from '../src/modules/purchasing/validators.js';
import { toDecimal } from '../src/lib/validation.js';
import { defaultDueDate } from '../src/modules/purchasing/service.js';

test('R1: konversi ke satuan dasar', () => {
  assert.equal(toBaseQty(2, 100), 200); // 2 box × 100 tablet
  assert.equal(toBaseQty(3, 10), 30);
  assert.equal(toBaseQty(5, 1), 5);
  assert.throws(() => toBaseQty(1.5, 10));
  assert.throws(() => toBaseQty(1, 0));
});

test('R10: harga pokok per satuan dasar, 4 desimal', () => {
  // Box isi 100, Rp 50.000, diskon 10%, PPN 11% -> 50.000 × 0,9 × 1,11 ÷ 100 = 499,5
  assert.equal(costPerBaseUnit({ unitCost: 50000, discountPct: 10, ppnPct: 11, conversionQty: 100 }), 499.5);
  // Strip isi 10, Rp 9.999, tanpa diskon, PPN 11% -> 1.109,889
  assert.equal(costPerBaseUnit({ unitCost: 9999, discountPct: 0, ppnPct: 11, conversionQty: 10 }), 1109.889);
  // Pembulatan ke 4 desimal
  assert.equal(costPerBaseUnit({ unitCost: 10000, discountPct: 0, ppnPct: 0, conversionQty: 3 }), 3333.3333);
  assert.equal(costPerBaseUnit({ unitCost: 0, conversionQty: 10 }), 0); // barang bonus
});

test('nilai baris faktur dibulatkan ke rupiah per baris', () => {
  assert.deepEqual(receiptLineAmounts({ qty: 2, unitCost: 50000, discountPct: 10, ppnPct: 11 }), {
    gross: 100000,
    discount: 10000,
    ppn: 9900,
    total: 99900,
  });
  const r = receiptLineAmounts({ qty: 3, unitCost: 3333, discountPct: 2.5, ppnPct: 11 });
  assert.equal(r.gross, 9999);
  assert.equal(r.discount, 250); // 249,975 -> 250
  assert.equal(r.ppn, 1072); // (9.999 − 250) × 11% = 1.072,39
  assert.equal(r.total, 10821);
});

test('R3 FEFO: ED terdekat keluar lebih dulu, bisa lintas batch', () => {
  // Skenario Bagian 15 no. 3: batch B (ED Jan 2027) habis dulu, lalu 50 dari batch A (ED Mar 2027).
  const batches = [
    { id: 2, batch_no: 'B', expiry_date: '2027-01-31', qty_on_hand: 100, cost_per_base_unit: 450 },
    { id: 1, batch_no: 'A', expiry_date: '2027-03-31', qty_on_hand: 100, cost_per_base_unit: 500 },
  ];
  const { allocations, shortage } = planFefo(batches, 150);
  assert.equal(shortage, 0);
  assert.deepEqual(
    allocations.map((a) => [a.batchNo, a.qty, a.costPerBaseUnit]),
    [
      ['B', 100, 450],
      ['A', 50, 500],
    ],
  );
  // R9: HPP = Σ qty × harga pokok batch
  assert.equal(allocations.reduce((s, a) => s + a.qty * a.costPerBaseUnit, 0), 70000);
});

test('R3 FEFO: stok kurang dilaporkan sebagai kekurangan', () => {
  const { allocations, shortage } = planFefo([{ id: 1, qty_on_hand: 30 }, { id: 2, qty_on_hand: 0 }], 50);
  assert.equal(shortage, 20);
  assert.equal(allocations.length, 1);
  assert.equal(planFefo([], 1).shortage, 1);
});

test('R4: status batch dan status stok', () => {
  const day = '2026-12-07';
  assert.equal(batchState({ status: 'active', expiry_date: '2026-12-07', qty_on_hand: 5 }, day), 'expired'); // ED hari ini tidak dijual
  assert.equal(batchState({ status: 'active', expiry_date: '2026-12-08', qty_on_hand: 5 }, day), 'sellable');
  assert.equal(batchState({ status: 'active', expiry_date: '2027-01-01', qty_on_hand: 0 }, day), 'empty');
  assert.equal(batchState({ status: 'destroyed', expiry_date: '2027-01-01', qty_on_hand: 0 }, day), 'destroyed');
  assert.equal(stockStatus(0, 10), 'habis');
  assert.equal(stockStatus(10, 10), 'kritis');
  assert.equal(stockStatus(11, 10), 'aman');
});

test('persen gaya Indonesia', () => {
  assert.equal(toDecimal('11'), 11);
  assert.equal(toDecimal('2,5'), 2.5);
  assert.equal(toDecimal('2.5 %'), 2.5);
  assert.equal(toDecimal(''), null);
  assert.ok(Number.isNaN(toDecimal('abc')));
});

test('jatuh tempo default = tanggal faktur + termin, ED pendek < 6 bulan', () => {
  assert.equal(defaultDueDate('2026-12-07', 30), '2027-01-06');
  assert.equal(defaultDueDate('2026-12-07', 0), '2026-12-07');
  assert.equal(isShortExpiry('2027-06-06', '2026-12-07'), true);
  assert.equal(isShortExpiry('2027-06-07', '2026-12-07'), false);
});

const validReceipt = (over = {}, item = {}) => ({
  supplier_id: '1',
  invoice_no: 'F-001',
  invoice_date: dayjs().format('YYYY-MM-DD'),
  received_date: dayjs().format('YYYY-MM-DD'),
  due_date: '',
  ppn_pct: '11',
  notes: '',
  items: [{ product_id: '5', unit_id: '9', qty: '2', unit_cost: '50.000', discount_pct: '0', batch_no: ' ab123 ', expiry_date: dayjs().add(2, 'year').format('YYYY-MM-DD'), ...item }],
  ...over,
});

test('validasi penerimaan: data benar diterima & dinormalisasi', () => {
  const r = receiptSchema.safeParse(validReceipt());
  assert.ok(r.success, JSON.stringify(r.error?.issues));
  assert.equal(r.data.items[0].batch_no, 'AB123');
  assert.equal(r.data.items[0].unit_cost, 50000);
  assert.equal(r.data.ppn_pct, 11);
  assert.equal(r.data.due_date, null);
});

test('validasi penerimaan: batch, ED, dan tanggal', () => {
  const noBatch = receiptSchema.safeParse(validReceipt({}, { batch_no: '', expiry_date: '' }));
  const e1 = receiptErrors(noBatch.error);
  assert.ok(e1.items[0].batch_no);
  assert.ok(e1.items[0].expiry_date);

  const expired = receiptSchema.safeParse(validReceipt({}, { expiry_date: dayjs().format('YYYY-MM-DD') }));
  assert.match(receiptErrors(expired.error).items[0].expiry_date, /setelah tanggal terima/);

  const future = receiptSchema.safeParse(validReceipt({ received_date: dayjs().add(1, 'day').format('YYYY-MM-DD') }));
  assert.ok(receiptErrors(future.error).received_date);

  const badDate = receiptSchema.safeParse(validReceipt({ invoice_date: '2026-02-30' }));
  assert.ok(receiptErrors(badDate.error).invoice_date);

  const empty = receiptSchema.safeParse(validReceipt({ items: [] }));
  assert.ok(receiptErrors(empty.error).items);

  const zeroQty = receiptSchema.safeParse(validReceipt({}, { qty: '0' }));
  assert.ok(receiptErrors(zeroQty.error).items[0].qty);
});

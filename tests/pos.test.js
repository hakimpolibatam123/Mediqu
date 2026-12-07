import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineAmounts, saleTotals, roundTo100, discountPct, discountNeedsApproval, changeAmount, pointsEarned } from '../src/services/pricing.js';
import { drugClassRule } from '../src/modules/pos/rules.js';
import { expectedCash } from '../src/modules/pos/shift.js';
import { trigrams, similarity, FUZZY_THRESHOLD } from '../src/services/search.js';
import { signGrant, verifyGrant } from '../src/services/approvals.js';
import { saleSchema, saleErrors } from '../src/modules/pos/validators.js';

test('nilai baris: qty × harga − diskon, diskon tidak melebihi bruto', () => {
  assert.deepEqual(lineAmounts({ qty: 3, unitPrice: 9000, discount: 1000 }), { gross: 27000, discount: 1000, total: 26000 });
  assert.deepEqual(lineAmounts({ qty: 1, unitPrice: 500, discount: 900 }), { gross: 500, discount: 500, total: 0 });
});

test('total transaksi: subtotal − diskon item − diskon transaksi + biaya', () => {
  const t = saleTotals({
    lines: [
      { qty: 2, unitPrice: 9000, discount: 1000 }, // 18.000 − 1.000
      { qty: 5, unitPrice: 1000, discount: 0 }, //    5.000
    ],
    transactionDiscount: 2000,
    serviceFeeTotal: 6000,
  });
  assert.deepEqual(t, { subtotal: 23000, itemDiscountTotal: 1000, transactionDiscount: 2000, serviceFeeTotal: 6000, rounding: 0, total: 26000 });
  // Diskon transaksi tidak boleh membuat total minus
  assert.equal(saleTotals({ lines: [{ qty: 1, unitPrice: 1000 }], transactionDiscount: 5000 }).total, 0);
});

test('R21 pembulatan tunai ke Rp100 hanya jika aktif dan hanya untuk tunai', () => {
  assert.equal(roundTo100(12450), 12500);
  assert.equal(roundTo100(12449), 12400);
  const lines = [{ qty: 1, unitPrice: 12449 }];
  assert.equal(saleTotals({ lines, method: 'tunai', cashRounding: false }).total, 12449);
  const r = saleTotals({ lines, method: 'tunai', cashRounding: true });
  assert.equal(r.rounding, -49);
  assert.equal(r.total, 12400);
  assert.equal(saleTotals({ lines, method: 'qris', cashRounding: true }).total, 12449);
  assert.equal(changeAmount(20000, 12400), 7600);
});

test('R12 diskon: persen dari subtotal, PIN hanya jika melebihi batas', () => {
  assert.equal(discountPct({ subtotal: 9000, itemDiscountTotal: 0, transactionDiscount: 900 }), 10);
  assert.equal(discountPct({ subtotal: 9000, itemDiscountTotal: 900, transactionDiscount: 900 }), 20);
  assert.equal(discountPct({ subtotal: 0 }), 0);
  assert.equal(discountNeedsApproval(10, 10), false);
  assert.equal(discountNeedsApproval(10.01, 10), true);
});

test('R16 poin: hanya golongan bebas/terbatas/alkes/suplemen/lainnya, bukan resep', () => {
  const lines = [
    { drugClass: 'bebas', lineTotal: 15000 },
    { drugClass: 'suplemen', lineTotal: 7000 },
    { drugClass: 'keras', lineTotal: 50000 },
    { drugClass: 'bebas', lineTotal: 20000, isPrescription: true },
  ];
  assert.equal(pointsEarned(lines, 10000), 2); // floor(22.000 ÷ 10.000)
  assert.equal(pointsEarned(lines, 0), 0);
});

test('R5 aturan golongan di POS', () => {
  assert.equal(drugClassRule({ drug_class: 'bebas' }).status, 'allowed');
  assert.equal(drugClassRule({ drug_class: 'alkes' }).status, 'allowed');
  const owa = drugClassRule({ drug_class: 'keras', is_owa: 1 });
  assert.equal(owa.status, 'needs_approval');
  assert.equal(owa.approval, 'owa');
  const keras = drugClassRule({ drug_class: 'keras', is_owa: 0 });
  assert.equal(keras.status, 'blocked');
  assert.equal(keras.message, 'Obat keras harus melalui resep.');
  assert.equal(drugClassRule({ drug_class: 'narkotika' }).status, 'blocked');
  assert.equal(drugClassRule({ drug_class: 'psikotropika' }).status, 'blocked');
  const pre = drugClassRule({ drug_class: 'bebas_terbatas', is_precursor: 1, max_qty_per_sale: 2 });
  assert.equal(pre.status, 'allowed');
  assert.equal(pre.requiresCustomerName, true);
  assert.equal(pre.maxQtyBase, 2);
  assert.equal(drugClassRule({ drug_class: 'bebas', is_oot: 1 }).requiresCustomerName, true);
  assert.equal(drugClassRule({ drug_class: 'bebas' }).requiresCustomerName, false);
});

test('R14 kas seharusnya = modal + tunai − void tunai − biaya laci', () => {
  assert.equal(expectedCash({ openingCash: 100000, cashSales: 250000, cashVoids: 15000, drawerExpenses: 20000 }), 315000);
  assert.equal(expectedCash({ openingCash: 0, cashSales: 0, cashVoids: 0 }), 0);
});

test('pencarian toleran salah ketik (trigram)', () => {
  const q = trigrams('parasetamol');
  assert.ok(similarity(q, trigrams('Paracetamol 500 mg')) >= FUZZY_THRESHOLD);
  assert.ok(similarity(trigrams('amoxilin'), trigrams('Amoxicillin')) >= FUZZY_THRESHOLD);
  assert.ok(similarity(q, trigrams('Vitamin C')) < FUZZY_THRESHOLD);
  assert.equal(similarity(new Set(), q), 0);
});

test('grant persetujuan keranjang: terikat keranjang & pengguna, tidak bisa dipalsukan', () => {
  const cartId = '11111111-2222-4333-8444-555555555555';
  const g = signGrant({ cartId, userId: 7, action: 'owa', approverId: 3, productId: 9 });
  assert.equal(verifyGrant(g, { cartId, userId: 7 }).productId, 9);
  assert.equal(verifyGrant(g, { cartId, userId: 8 }), null);
  assert.equal(verifyGrant(g, { cartId: '11111111-2222-4333-8444-000000000000', userId: 7 }), null);
  const [data, sig] = g.split('.');
  const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, 'base64url')), productId: 10 })).toString('base64url');
  assert.equal(verifyGrant(`${tampered}.${sig}`, { cartId, userId: 7 }), null);
  assert.equal(verifyGrant('rusak', { cartId, userId: 7 }), null);
});

test('validasi transaksi: keranjang kosong, jumlah, metode bayar', () => {
  const base = { cart_id: '11111111-2222-4333-8444-555555555555', items: [{ product_id: 1, unit_id: 2, qty: '2', discount: '1.000' }], transaction_discount: '', payment: { method: 'tunai', paid_amount: '50.000' } };
  const ok = saleSchema.safeParse(base);
  assert.ok(ok.success, JSON.stringify(ok.error?.issues));
  assert.equal(ok.data.items[0].discount, 1000);
  assert.equal(ok.data.payment.paid_amount, 50000);
  const empty = saleErrors(saleSchema.safeParse({ ...base, items: [] }).error);
  assert.ok(empty.items);
  const zero = saleErrors(saleSchema.safeParse({ ...base, items: [{ ...base.items[0], qty: 0 }] }).error);
  assert.ok(zero.items[0].qty);
  const method = saleErrors(saleSchema.safeParse({ ...base, payment: { method: 'kredit' } }).error);
  assert.ok(method.payment_method);
  assert.equal(saleSchema.safeParse({ ...base, cart_id: 'x' }).success, false);
});

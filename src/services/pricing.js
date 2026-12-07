/**
 * Perhitungan uang penjualan (fungsi murni, dipakai server; pos.js memakai rumus yang sama untuk tampilan).
 * Semua nilai rupiah bulat (R11, R21). Server selalu menghitung ulang dari harga di database.
 */

const int = (n) => Math.round(Number(n) || 0);

/** Nilai satu baris: bruto = qty × harga; diskon (rupiah) tidak boleh melebihi bruto. */
export function lineAmounts({ qty, unitPrice, discount = 0 }) {
  const gross = int(qty) * int(unitPrice);
  const disc = Math.min(Math.max(0, int(discount)), gross);
  return { gross, discount: disc, total: gross - disc };
}

/** R21: bulatkan ke Rp100 terdekat. */
export const roundTo100 = (n) => Math.round(int(n) / 100) * 100;

/**
 * Total transaksi.
 * total = subtotal − diskon item − diskon transaksi + biaya layanan (racik/embalase) + pembulatan tunai.
 */
export function saleTotals({ lines = [], transactionDiscount = 0, serviceFeeTotal = 0, method = 'tunai', cashRounding = false }) {
  let subtotal = 0;
  let itemDiscountTotal = 0;
  for (const l of lines) {
    const a = lineAmounts(l);
    subtotal += a.gross;
    itemDiscountTotal += a.discount;
  }
  const afterItems = subtotal - itemDiscountTotal;
  const trx = Math.min(Math.max(0, int(transactionDiscount)), afterItems);
  const fees = Math.max(0, int(serviceFeeTotal));
  const beforeRounding = afterItems - trx + fees;
  const rounding = method === 'tunai' && cashRounding ? roundTo100(beforeRounding) - beforeRounding : 0;
  return {
    subtotal,
    itemDiscountTotal,
    transactionDiscount: trx,
    serviceFeeTotal: fees,
    rounding,
    total: beforeRounding + rounding,
  };
}

/** R12: total diskon (item + transaksi) sebagai persen dari subtotal, 2 desimal. */
export function discountPct({ subtotal, itemDiscountTotal = 0, transactionDiscount = 0 }) {
  if (!subtotal) return 0;
  return Math.round(((int(itemDiscountTotal) + int(transactionDiscount)) / int(subtotal)) * 10000) / 100;
}

/** R12: perlu PIN jika total diskon melebihi batas kasir. */
export const discountNeedsApproval = (pct, limitPct) => pct > Number(limitPct) + 1e-9;

/** Kembalian tunai. */
export const changeAmount = (paid, total) => int(paid) - int(total);

// R16: golongan yang menghasilkan poin & boleh dibayar dengan poin.
export const POINT_ELIGIBLE_CLASSES = Object.freeze(['bebas', 'bebas_terbatas', 'alkes', 'suplemen', 'lainnya']);

/**
 * R16: poin = floor(Σ total baris golongan yang memenuhi syarat ÷ nilai earn).
 * Baris resep dan obat keras/psikotropika/narkotika tidak dihitung.
 */
export function pointsEarned(lines, earnAmount) {
  const earn = int(earnAmount);
  if (earn <= 0) return 0;
  const eligible = lines
    .filter((l) => !l.isPrescription && POINT_ELIGIBLE_CLASSES.includes(l.drugClass))
    .reduce((s, l) => s + int(l.lineTotal), 0);
  return Math.floor(eligible / earn);
}

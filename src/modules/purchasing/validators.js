import { z } from 'zod';
import dayjs from 'dayjs';
import { requiredText, optionalText, requiredInt, requiredDate, optionalDate, percent, fieldErrors } from '../../lib/validation.js';

export const MAX_RECEIPT_ITEMS = 200;
/** Peringatan ED pendek: kurang dari 6 bulan dari tanggal terima (Bagian 5.4). */
export const SHORT_EXPIRY_MONTHS = 6;

const idField = (label) =>
  z.preprocess((v) => {
    const n = Number(v);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }, z.number({ error: `${label} wajib dipilih` }));

export const receiptItemSchema = z.object({
  product_id: idField('Obat'),
  unit_id: idField('Satuan'),
  qty: requiredInt('Jumlah', { min: 1, max: 1_000_000 }),
  unit_cost: requiredInt('Harga beli', { min: 0, max: 1_000_000_000 }),
  discount_pct: percent('Diskon'),
  batch_no: z.preprocess(
    (v) => (v === undefined || v === null ? '' : String(v).trim().toUpperCase()),
    z
      .string()
      .min(1, 'Nomor batch wajib diisi')
      .max(50, 'Nomor batch maksimal 50 karakter')
      .regex(/^[A-Z0-9][A-Z0-9 ._\-/]*$/, 'Nomor batch hanya boleh huruf, angka, spasi, dan . _ - /'),
  ),
  expiry_date: requiredDate('Tanggal kedaluwarsa'),
});

export const receiptSchema = z
  .object({
    supplier_id: idField('Supplier'),
    invoice_no: requiredText('Nomor faktur', 50),
    invoice_date: requiredDate('Tanggal faktur'),
    received_date: requiredDate('Tanggal terima'),
    due_date: optionalDate('Jatuh tempo'),
    ppn_pct: percent('PPN'),
    notes: optionalText('Catatan', 255),
    items: z
      .array(receiptItemSchema, { error: 'Tambahkan minimal satu obat' })
      .min(1, 'Tambahkan minimal satu obat')
      .max(MAX_RECEIPT_ITEMS, `Maksimal ${MAX_RECEIPT_ITEMS} baris per faktur`),
  })
  .superRefine((d, ctx) => {
    const todayStr = dayjs().format('YYYY-MM-DD');
    if (d.received_date > todayStr) ctx.addIssue({ code: 'custom', path: ['received_date'], message: 'Tanggal terima tidak boleh di masa depan' });
    if (d.invoice_date > todayStr) ctx.addIssue({ code: 'custom', path: ['invoice_date'], message: 'Tanggal faktur tidak boleh di masa depan' });
    if (d.due_date && d.due_date < d.invoice_date) {
      ctx.addIssue({ code: 'custom', path: ['due_date'], message: 'Jatuh tempo tidak boleh sebelum tanggal faktur' });
    }
    d.items.forEach((it, i) => {
      // R4: barang yang sudah/akan kedaluwarsa saat diterima tidak boleh masuk stok.
      if (it.expiry_date <= d.received_date) {
        ctx.addIssue({ code: 'custom', path: ['items', i, 'expiry_date'], message: 'Tanggal kedaluwarsa harus setelah tanggal terima' });
      }
    });
  });

/** Error zod -> { field: pesan, items: { 0: { field: pesan } } } untuk form JSON. */
export function receiptErrors(zodError) {
  const out = {};
  for (const issue of zodError.issues) {
    const [first, idx, field] = issue.path;
    if (first === 'items' && typeof idx === 'number') {
      out.items = out.items || {};
      out.items[idx] = out.items[idx] || {};
      const key = field ?? '_row';
      if (!out.items[idx][key]) out.items[idx][key] = issue.message;
    } else {
      const key = first ?? '_form';
      if (!out[key]) out[key] = issue.message;
    }
  }
  return out;
}

/** Apakah ED terlalu dekat (< 6 bulan dari tanggal terima)? */
export const isShortExpiry = (expiryDate, receivedDate) =>
  expiryDate < dayjs(receivedDate).add(SHORT_EXPIRY_MONTHS, 'month').format('YYYY-MM-DD');

export { fieldErrors };

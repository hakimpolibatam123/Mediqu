import { z } from 'zod';
import { toInteger, optionalText, fieldErrors } from '../../lib/validation.js';

export const MAX_CART_ITEMS = 100;
export const PAYMENT_METHODS = Object.freeze(['tunai', 'qris', 'transfer', 'debit']);
export const PAYMENT_LABELS = Object.freeze({ tunai: 'Tunai', qris: 'QRIS', transfer: 'Transfer', debit: 'Debit' });

const money = (label, { min = 0, max = 1_000_000_000 } = {}) =>
  z.preprocess(
    (v) => toInteger(v) ?? 0,
    z.number({ error: `${label} harus berupa angka` }).int(`${label} harus angka bulat`).min(min, `${label} tidak boleh negatif`).max(max, `${label} terlalu besar`),
  );

const id = (label) =>
  z.preprocess((v) => toInteger(v) ?? undefined, z.number({ error: `${label} tidak valid` }).int().positive(`${label} tidak valid`));

const grant = z.preprocess((v) => (typeof v === 'string' && v ? v : null), z.string().max(2000).nullable());

export const saleItemSchema = z.object({
  product_id: id('Obat'),
  unit_id: id('Satuan'),
  qty: z.preprocess((v) => toInteger(v) ?? undefined, z.number({ error: 'Jumlah wajib diisi' }).int('Jumlah harus angka bulat').min(1, 'Jumlah minimal 1').max(100000, 'Jumlah terlalu besar')),
  discount: money('Diskon'),
  grant,
});

export const saleSchema = z.object({
  cart_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Keranjang tidak valid. Muat ulang halaman kasir.'),
  customer_name: optionalText('Nama pelanggan', 100),
  items: z.array(saleItemSchema).min(1, 'Keranjang masih kosong').max(MAX_CART_ITEMS, `Maksimal ${MAX_CART_ITEMS} item per transaksi`),
  transaction_discount: money('Diskon transaksi'),
  discount_grant: grant,
  payment: z.object({
    method: z.enum(PAYMENT_METHODS, { error: 'Pilih metode pembayaran' }),
    paid_amount: money('Nominal dibayar'),
    ref: optionalText('No. referensi', 100),
  }),
});

/** ZodError -> { field, items: { idx: { field } }, payment fields } */
export function saleErrors(zodError) {
  const errors = {};
  for (const issue of zodError.issues) {
    const [first, idx, field] = issue.path;
    if (first === 'items' && typeof idx === 'number') {
      errors.items = errors.items || {};
      errors.items[idx] = errors.items[idx] || {};
      if (!errors.items[idx][field || '_row']) errors.items[idx][field || '_row'] = issue.message;
    } else if (first === 'payment') {
      const key = idx === 'paid_amount' ? 'paid_amount' : idx === 'ref' ? 'payment_ref' : 'payment_method';
      if (!errors[key]) errors[key] = issue.message;
    } else {
      const key = first === 'items' ? 'items' : first ?? '_form';
      if (!errors[key]) errors[key] = issue.message;
    }
  }
  return errors;
}

export const openShiftSchema = z.object({ opening_cash: money('Modal awal') });
export const closeShiftSchema = z.object({
  counted_cash: z.preprocess((v) => toInteger(v) ?? undefined, z.number({ error: 'Uang fisik di laci wajib diisi' }).int('Uang fisik harus angka bulat').min(0, 'Uang fisik tidak boleh negatif').max(1_000_000_000, 'Nominal terlalu besar')),
  note: optionalText('Catatan', 255),
});

export const approvalSchema = z.object({
  action: z.enum(['owa', 'discount', 'void', 'allergy'], { error: 'Jenis persetujuan tidak valid' }),
  approver_id: id('Pemberi persetujuan'),
  pin: z.string({ error: 'PIN wajib diisi' }).regex(/^\d{6}$/, 'PIN harus 6 digit angka'),
  context: z
    .object({
      product_id: z.preprocess((v) => toInteger(v) ?? null, z.number().int().positive().nullable()).optional(),
      discount_pct: z.preprocess((v) => (v === undefined || v === null || v === '' ? null : Number(v)), z.number().min(0).max(100).nullable()).optional(),
      sale_id: z.preprocess((v) => toInteger(v) ?? null, z.number().int().positive().nullable()).optional(),
    })
    .optional()
    .default({}),
});

export const grantSchema = z.object({
  token: z.string().min(10).max(100),
  cart_id: saleSchema.shape.cart_id,
});

export const unmetSchema = z.object({
  product_id: z.preprocess((v) => toInteger(v) ?? null, z.number().int().positive().nullable()),
  requested_name: z.preprocess((v) => (typeof v === 'string' ? v.trim() : ''), z.string().min(1, 'Nama obat wajib diisi').max(200)),
  qty: z.preprocess((v) => toInteger(v) ?? 1, z.number().int().min(1, 'Jumlah minimal 1').max(10000)),
  note: optionalText('Catatan', 255),
});

export { fieldErrors };

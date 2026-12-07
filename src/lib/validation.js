import { z } from 'zod';

// Helper zod untuk input form HTML (semua nilai datang sebagai string).

const trimOrNull = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

/**
 * Ubah angka gaya Indonesia menjadi integer: 12500, "12500", "12.500", "Rp 12.500", "12.500,00".
 * Mengembalikan null untuk kosong, NaN jika tidak valid.
 */
export function toInteger(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) && Number.isInteger(value) ? value : NaN;
  let s = String(value).trim();
  if (s === '') return null;
  s = s.replace(/^rp\.?/i, '').replace(/\s+/g, '');
  s = s.replace(/,0+$/, ''); // ",00" desimal nol
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (/^-?\d+$/.test(s)) return Number(s);
  return NaN;
}

export const requiredText = (label, max = 255) =>
  z.preprocess(
    (v) => trimOrNull(v) ?? '',
    z.string().min(1, `${label} wajib diisi`).max(max, `${label} maksimal ${max} karakter`),
  );

export const optionalText = (label, max = 255) =>
  z.preprocess(trimOrNull, z.string().max(max, `${label} maksimal ${max} karakter`).nullable());

export const optionalPhone = (label = 'Telepon') =>
  z.preprocess(
    trimOrNull,
    z
      .string()
      .regex(/^[0-9+()\-\s.]{6,30}$/, `${label} hanya boleh berisi angka, spasi, +, -, ( )`)
      .nullable(),
  );

export const optionalEmail = (label = 'Email') =>
  z.preprocess(trimOrNull, z.email({ error: `${label} tidak valid` }).max(150).nullable());

const intSchema = (label, { min = 0, max = 2_000_000_000 } = {}) =>
  z
    .number({ error: `${label} harus berupa angka bulat` })
    .int(`${label} harus berupa angka bulat`)
    .min(min, `${label} minimal ${min.toLocaleString('id-ID')}`)
    .max(max, `${label} terlalu besar`);

export const optionalInt = (label, opts) => z.preprocess(toInteger, intSchema(label, opts).nullable());

export const requiredInt = (label, opts) =>
  z.preprocess((v) => toInteger(v) ?? undefined, intSchema(label, opts).optional()).refine((v) => v !== undefined, {
    message: `${label} wajib diisi`,
  });

/** Integer dengan nilai default jika kosong. */
export const intWithDefault = (label, def, opts) => z.preprocess((v) => toInteger(v) ?? def, intSchema(label, opts));

/** Checkbox HTML: tercentang = "on"/"1"/"true"; tidak tercentang = tidak dikirim. */
export const checkbox = () =>
  z.preprocess((v) => v === true || v === 'on' || v === '1' || v === 'true' || v === 1, z.boolean());

export const optionalId = () =>
  z.preprocess((v) => {
    const n = toInteger(v);
    return n === null ? null : n;
  }, z.number().int().positive('Pilihan tidak valid').nullable());

/** ZodError -> { field: pesan pertama } */
export function fieldErrors(zodError, mapPath = (path) => path[0] ?? '_form') {
  const out = {};
  for (const issue of zodError.issues) {
    const key = mapPath(issue.path);
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** Validasi id dari URL. */
export function parseId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && /^\d+$/.test(String(value)) ? n : null;
}

/**
 * Angka desimal gaya Indonesia untuk persen: "11", "2,5", "2.5" -> number. Kosong -> null, tidak valid -> NaN.
 */
export function toDecimal(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const s = String(value).trim().replace(/\s*%$/, '').replace(',', '.');
  if (s === '') return null;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/** Persen 0–100 (maks. 2 desimal), default jika kosong. */
export const percent = (label, def = 0) =>
  z.preprocess(
    (v) => toDecimal(v) ?? def,
    z
      .number({ error: `${label} harus berupa angka` })
      .min(0, `${label} tidak boleh negatif`)
      .max(100, `${label} maksimal 100%`)
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, `${label} maksimal 2 angka di belakang koma`),
  );

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Tanggal kalender valid (YYYY-MM-DD), tanpa konversi zona waktu. */
export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
}

export const requiredDate = (label) =>
  z.preprocess((v) => (trimOrNull(v) ?? ''), z.string().min(1, `${label} wajib diisi`).refine(isValidDate, `${label} tidak valid`));

export const optionalDate = (label) =>
  z.preprocess(trimOrNull, z.string().refine(isValidDate, `${label} tidak valid`).nullable());

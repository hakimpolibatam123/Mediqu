import { z } from 'zod';
import {
  requiredText,
  optionalText,
  optionalInt,
  intWithDefault,
  checkbox,
  optionalId,
  toInteger,
  fieldErrors,
} from '../../lib/validation.js';
import { DRUG_CLASS_VALUES } from '../../config/drug.js';

export const MAX_UNITS = 3; // satuan dasar + maksimal 2 satuan lebih besar
const MAX_PRICE = 1_000_000_000;

const barcodeField = (label) =>
  z.preprocess(
    (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim()),
    z
      .string()
      .max(64, `${label} maksimal 64 karakter`)
      .regex(/^[A-Za-z0-9._\-/+]+$/, `${label} hanya boleh huruf, angka, dan . _ - / +`)
      .nullable(),
  );

const unitSchema = z.object({
  slot: z.number().int().min(1).max(MAX_UNITS),
  id: optionalId(),
  unit_name: z.preprocess(
    (v) => (v === undefined || v === null ? '' : String(v).trim().toLowerCase()),
    z.string().min(1, 'Nama satuan wajib diisi').max(30, 'Nama satuan maksimal 30 karakter'),
  ),
  conversion_qty: z.preprocess(
    (v) => toInteger(v) ?? undefined,
    z
      .number({ error: 'Isi satuan wajib diisi (angka bulat)' })
      .int('Isi satuan harus angka bulat')
      .min(1, 'Isi satuan minimal 1')
      .max(1_000_000, 'Isi satuan terlalu besar'),
  ),
  sell_price: z.preprocess(
    (v) => toInteger(v) ?? undefined,
    z
      .number({ error: 'Harga jual wajib diisi (rupiah bulat)' })
      .int('Harga jual harus rupiah bulat')
      .min(0, 'Harga jual tidak boleh negatif')
      .max(MAX_PRICE, 'Harga jual terlalu besar'),
  ),
  barcode: barcodeField('Barcode satuan'),
});

export const productSchema = z
  .object({
    sku: z.preprocess(
      (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim().toUpperCase()),
      z
        .string()
        .max(50, 'SKU maksimal 50 karakter')
        .regex(/^[A-Z0-9._\-/]+$/, 'SKU hanya boleh huruf, angka, dan . _ - /')
        .nullable(),
    ),
    barcode: barcodeField('Barcode'),
    name: requiredText('Nama dagang', 200),
    generic_name: optionalText('Nama generik', 255),
    strength: optionalText('Kekuatan', 100),
    dosage_form: optionalText('Bentuk sediaan', 50),
    manufacturer: optionalText('Pabrik', 150),
    category_id: optionalId(),
    drug_class: z.enum(DRUG_CLASS_VALUES, { error: 'Pilih golongan obat' }),
    is_owa: checkbox(),
    is_precursor: checkbox(),
    is_oot: checkbox(),
    max_qty_per_sale: optionalInt('Maksimal jumlah per penjualan', { min: 1, max: 1_000_000 }),
    cold_storage: checkbox(),
    nie: optionalText('Nomor izin edar', 100),
    location: optionalText('Lokasi rak', 50),
    min_stock: intWithDefault('Stok minimum', 0, { min: 0, max: 10_000_000 }),
    het: optionalInt('HET', { min: 0, max: MAX_PRICE }),
    is_active: checkbox(),
    units: z.array(unitSchema).min(1, 'Satuan dasar wajib diisi').max(MAX_UNITS),
  })
  .superRefine((d, ctx) => {
    // R1: satuan pertama adalah satuan dasar (isi = 1); satuan berikutnya makin besar.
    d.units.forEach((u, i) => {
      if (i === 0 && u.conversion_qty !== 1) {
        ctx.addIssue({ code: 'custom', path: ['units', i, 'conversion_qty'], message: 'Isi satuan dasar harus 1' });
      }
      if (i > 0) {
        const prev = d.units[i - 1];
        if (u.conversion_qty <= prev.conversion_qty) {
          ctx.addIssue({
            code: 'custom',
            path: ['units', i, 'conversion_qty'],
            message: `Isi harus lebih besar dari ${prev.conversion_qty} ${d.units[0].unit_name} (satuan sebelumnya)`,
          });
        }
      }
    });

    const seenNames = new Map();
    d.units.forEach((u, i) => {
      if (seenNames.has(u.unit_name)) {
        ctx.addIssue({ code: 'custom', path: ['units', i, 'unit_name'], message: 'Nama satuan tidak boleh sama' });
      }
      seenNames.set(u.unit_name, i);
    });

    const barcodes = [
      ...(d.barcode ? [{ code: d.barcode, path: ['barcode'] }] : []),
      ...d.units.map((u, i) => (u.barcode ? { code: u.barcode, path: ['units', i, 'barcode'] } : null)).filter(Boolean),
    ];
    const seenCodes = new Set();
    for (const b of barcodes) {
      if (seenCodes.has(b.code)) ctx.addIssue({ code: 'custom', path: b.path, message: 'Barcode dipakai lebih dari sekali' });
      seenCodes.add(b.code);
    }
    if (d.units[0]?.barcode) {
      ctx.addIssue({ code: 'custom', path: ['units', 0, 'barcode'], message: 'Barcode satuan dasar diisi di kolom Barcode utama' });
    }

    if (d.is_owa && d.drug_class !== 'keras') {
      ctx.addIssue({ code: 'custom', path: ['is_owa'], message: 'Tanda OWA hanya untuk obat golongan keras' });
    }

    // R11: harga jual melebihi HET ditolak. HET disimpan per satuan dasar.
    if (d.het !== null && d.het !== undefined) {
      d.units.forEach((u, i) => {
        const cap = d.het * u.conversion_qty;
        if (u.sell_price > cap) {
          ctx.addIssue({
            code: 'custom',
            path: ['units', i, 'sell_price'],
            message: `Melebihi HET (maks. Rp ${cap.toLocaleString('id-ID')} per ${u.unit_name})`,
          });
        }
      });
    }
  });

const slotFields = { unit_name: 'unit_name', conversion_qty: 'conversion', sell_price: 'price', barcode: 'unit_barcode', id: 'unit_id' };

/** Kosong = tidak ada isian sama sekali di baris satuan. */
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

/**
 * Ubah body form (field datar: unit_name_1, conversion_2, price_3, …) menjadi input skema.
 * Baris satuan besar yang dikosongkan dan punya unit_id menjadi daftar satuan yang dihapus.
 */
export function formToProductInput(body) {
  const units = [];
  const removeUnitIds = [];
  for (let slot = 1; slot <= MAX_UNITS; slot += 1) {
    const raw = {
      id: body[`unit_id_${slot}`],
      unit_name: body[`unit_name_${slot}`],
      conversion_qty: slot === 1 ? 1 : body[`conversion_${slot}`],
      sell_price: body[`price_${slot}`],
      barcode: slot === 1 ? null : body[`unit_barcode_${slot}`],
    };
    const empty = blank(raw.unit_name) && (slot === 1 || blank(raw.conversion_qty)) && blank(raw.sell_price) && blank(raw.barcode);
    if (slot > 1 && (empty || body[`remove_${slot}`] === '1')) {
      const id = toInteger(raw.id);
      if (id) removeUnitIds.push(id);
      continue;
    }
    units.push({ slot, ...raw });
  }
  const { _csrf, ...rest } = body;
  void _csrf;
  return { input: { ...rest, units }, removeUnitIds };
}

/** Peta path error zod -> nama field form (units[1].sell_price -> price_2). */
export function productFieldErrors(zodError, input) {
  return fieldErrors(zodError, (path) => {
    if (path[0] === 'units' && typeof path[1] === 'number') {
      const slot = input.units?.[path[1]]?.slot ?? path[1] + 1;
      const field = slotFields[path[2]] || 'unit_name';
      return `${field}_${slot}`;
    }
    return path[0] ?? '_form';
  });
}

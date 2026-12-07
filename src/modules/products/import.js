import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { getPool, withTransaction } from '../../config/db.js';
import { UPLOADS_DIR } from '../../config/paths.js';
import { DRUG_CLASSES, normalizeDrugClass } from '../../config/drug.js';
import { audit } from '../../services/audit.js';
import { randomToken } from '../../services/crypto.js';
import { HttpError } from '../../lib/http-error.js';
import { productSchema, formToProductInput, productFieldErrors } from './validators.js';
import { insertProduct, findBarcodeConflicts } from './service.js';

export const MAX_IMPORT_ROWS = 10000;
const IMPORT_DIR = path.join(UPLOADS_DIR, 'imports');

/** Kolom template. `key` sama dengan nama field form obat agar validasinya identik. */
export const IMPORT_COLUMNS = [
  { key: 'sku', header: 'sku', note: 'Kosongkan untuk dibuat otomatis', width: 14 },
  { key: 'barcode', header: 'barcode', note: 'Barcode satuan dasar (opsional, unik)', width: 18, text: true },
  { key: 'name', header: 'nama_dagang', required: true, note: 'Wajib', width: 28 },
  { key: 'generic_name', header: 'nama_generik', note: 'Nama generik/kandungan', width: 24 },
  { key: 'strength', header: 'kekuatan', note: 'Contoh: 500 mg', width: 12 },
  { key: 'dosage_form', header: 'bentuk_sediaan', note: 'Contoh: Tablet', width: 14 },
  { key: 'manufacturer', header: 'pabrik', width: 18 },
  { key: 'category', header: 'kategori', note: 'Nama kategori; dibuat otomatis jika belum ada', width: 22 },
  { key: 'drug_class', header: 'golongan', required: true, note: 'Wajib; lihat sheet Petunjuk', width: 16 },
  { key: 'is_owa', header: 'owa', bool: true, note: 'ya/tidak (hanya untuk golongan keras)', width: 8 },
  { key: 'is_precursor', header: 'prekursor', bool: true, note: 'ya/tidak', width: 10 },
  { key: 'is_oot', header: 'oot', bool: true, note: 'ya/tidak', width: 8 },
  { key: 'max_qty_per_sale', header: 'maks_per_penjualan', note: 'Dalam satuan dasar (opsional)', width: 12 },
  { key: 'cold_storage', header: 'suhu_dingin', bool: true, note: 'ya/tidak', width: 11 },
  { key: 'nie', header: 'nie', note: 'Nomor izin edar', width: 16, text: true },
  { key: 'location', header: 'lokasi_rak', width: 11 },
  { key: 'min_stock', header: 'stok_minimum', note: 'Dalam satuan dasar', width: 12 },
  { key: 'het', header: 'het', note: 'Harga eceran tertinggi per satuan dasar (opsional)', width: 12 },
  { key: 'unit_name_1', header: 'satuan_dasar', required: true, note: 'Wajib; satuan terkecil, contoh: tablet', width: 13 },
  { key: 'price_1', header: 'harga_satuan_dasar', required: true, note: 'Wajib; rupiah bulat', width: 14 },
  { key: 'unit_name_2', header: 'satuan_2', note: 'Contoh: strip', width: 10 },
  { key: 'conversion_2', header: 'isi_satuan_2', note: 'Jumlah satuan dasar, contoh: 10', width: 10 },
  { key: 'price_2', header: 'harga_satuan_2', width: 12 },
  { key: 'unit_barcode_2', header: 'barcode_satuan_2', width: 18, text: true },
  { key: 'unit_name_3', header: 'satuan_3', note: 'Contoh: box', width: 10 },
  { key: 'conversion_3', header: 'isi_satuan_3', note: 'Jumlah satuan dasar, contoh: 100', width: 10 },
  { key: 'price_3', header: 'harga_satuan_3', width: 12 },
  { key: 'unit_barcode_3', header: 'barcode_satuan_3', width: 18, text: true },
];

const HEADER_TO_KEY = new Map(IMPORT_COLUMNS.map((c) => [c.header, c.key]));
const FIELD_TO_HEADER = new Map(IMPORT_COLUMNS.map((c) => [c.key, c.header]));
const normalizeHeader = (h) =>
  String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/[\s-]+/g, '_');

// ---------- Template ----------

export async function buildTemplate(categories) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MediQu';
  const ws = wb.addWorksheet('Obat', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = IMPORT_COLUMNS.map((c) => ({
    header: c.required ? `${c.header}*` : c.header,
    key: c.key,
    width: c.width,
    style: c.text ? { numFmt: '@' } : {},
  }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F6FED' } };
  head.height = 22;
  IMPORT_COLUMNS.forEach((c, i) => {
    if (c.note) ws.getCell(1, i + 1).note = c.note;
  });

  ws.addRow({
    sku: '', barcode: '8990000000017', name: 'Paracetamol 500 mg', generic_name: 'paracetamol', strength: '500 mg',
    dosage_form: 'Tablet', manufacturer: 'Contoh Farma', category: 'Analgesik & Antipiretik', drug_class: 'bebas',
    is_owa: 'tidak', is_precursor: 'tidak', is_oot: 'tidak', max_qty_per_sale: '', cold_storage: 'tidak', nie: 'DBL0000000000A1',
    location: 'A1', min_stock: 100, het: '', unit_name_1: 'tablet', price_1: 500, unit_name_2: 'strip', conversion_2: 10,
    price_2: 4500, unit_barcode_2: '', unit_name_3: 'box', conversion_3: 100, price_3: 42000, unit_barcode_3: '',
  });

  const classList = DRUG_CLASSES.map((c) => c.value).join(',');
  const classCol = IMPORT_COLUMNS.findIndex((c) => c.key === 'drug_class') + 1;
  for (let r = 2; r <= 2000; r += 1) {
    ws.getCell(r, classCol).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [`"${classList}"`],
      showErrorMessage: true,
      errorTitle: 'Golongan tidak valid',
      error: 'Pilih salah satu golongan dari daftar.',
    };
    IMPORT_COLUMNS.forEach((c, i) => {
      if (c.bool) {
        ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ya,tidak"'] };
      }
    });
  }

  const guide = wb.addWorksheet('Petunjuk');
  guide.columns = [{ width: 26 }, { width: 70 }];
  const lines = [
    ['Petunjuk import obat MediQu', ''],
    ['', ''],
    ['1.', 'Isi data mulai baris ke-2 di sheet "Obat". Baris contoh boleh dihapus atau diganti.'],
    ['2.', 'Kolom bertanda * wajib diisi. Harga dalam rupiah bulat tanpa titik/koma desimal (titik ribuan boleh).'],
    ['3.', 'Satuan dasar = satuan terkecil (mis. tablet). Satuan 2 dan 3 opsional; "isi" = jumlah satuan dasar.'],
    ['4.', 'SKU kosong akan dibuat otomatis. SKU atau barcode yang sudah ada akan ditolak (baris ditandai merah).'],
    ['5.', 'Kategori yang belum ada akan dibuat otomatis.'],
    ['6.', 'Simpan sebagai .xlsx (disarankan) atau .csv, maksimal 5 MB / 10.000 baris.'],
    ['', ''],
    ['Golongan yang valid', ''],
    ...DRUG_CLASSES.map((c) => [c.value, c.label]),
    ['', ''],
    ['Kategori yang sudah ada', ''],
    ...categories.map((c) => [c.name, '']),
  ];
  lines.forEach((l) => guide.addRow(l));
  guide.getRow(1).font = { bold: true, size: 14 };
  [10, 12 + DRUG_CLASSES.length].forEach((r) => {
    guide.getRow(r).font = { bold: true };
  });

  return wb.xlsx.writeBuffer();
}

// ---------- Baca file ----------

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  if (typeof value === 'boolean') return value ? 'ya' : 'tidak';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('');
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return cellText(value.text);
    if ('error' in value) return '';
  }
  return String(value).trim();
}

function detectDelimiter(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  return (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
}

export async function readImportFile(buffer, originalName) {
  const ext = path.extname(originalName || '').toLowerCase();
  const wb = new ExcelJS.Workbook();
  if (ext === '.csv') {
    const text = buffer.toString('utf8').replace(/^﻿/, '');
    await wb.csv.read(Readable.from([text]), {
      parserOptions: { delimiter: detectDelimiter(text) },
      map: (v) => v, // jangan ubah barcode/angka menjadi number/tanggal
    });
  } else if (ext === '.xlsx') {
    try {
      await wb.xlsx.load(buffer);
    } catch {
      throw new HttpError(400, 'File Excel tidak bisa dibaca. Pastikan formatnya .xlsx (bukan .xls lama).');
    }
  } else {
    throw new HttpError(400, 'Format file harus .xlsx atau .csv.');
  }
  const ws = wb.getWorksheet('Obat') || wb.worksheets[0];
  if (!ws) throw new HttpError(400, 'File tidak berisi sheet data.');

  const headerRow = ws.getRow(1);
  const columnKeys = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
    columnKeys[col] = HEADER_TO_KEY.get(normalizeHeader(cellText(cell.value))) || null;
  });
  const found = new Set(columnKeys.filter(Boolean));
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !found.has(c.key)).map((c) => c.header);
  if (missing.length) {
    throw new HttpError(400, `Kolom wajib tidak ditemukan: ${missing.join(', ')}. Gunakan template dari tombol "Unduh template".`);
  }

  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = {};
    let any = false;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      const key = columnKeys[col];
      if (!key) return;
      const text = cellText(cell.value);
      if (text !== '') any = true;
      values[key] = text;
    });
    if (any) rows.push({ rowNumber, values });
  });
  if (!rows.length) throw new HttpError(400, 'File tidak berisi baris data.');
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new HttpError(400, `Maksimal ${MAX_IMPORT_ROWS.toLocaleString('id-ID')} baris per import. File berisi ${rows.length.toLocaleString('id-ID')} baris.`);
  }
  return rows;
}

// ---------- Validasi ----------

const TRUE_WORDS = new Set(['ya', 'y', 'yes', 'true', '1', 'x', 'v', 'benar']);
const FALSE_WORDS = new Set(['', 'tidak', 't', 'no', 'n', 'false', '0', '-', 'bukan']);

export function parseBool(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  return undefined;
}

/** Validasi semua baris (aturan sama dengan form obat) + cek duplikat di file & database. */
export async function validateImportRows(rows) {
  const pool = getPool();
  const [cats] = await pool.query('SELECT id, name, is_active FROM categories');
  const catByName = new Map(cats.map((c) => [c.name.trim().toLowerCase(), c]));

  const items = rows.map(({ rowNumber, values }) => {
    const errors = [];
    const warnings = [];
    const body = { ...values, is_active: 'on' };

    const cls = normalizeDrugClass(values.drug_class);
    if (cls === undefined) errors.push(`golongan: "${values.drug_class}" tidak dikenal`);
    body.drug_class = cls || '';

    for (const col of IMPORT_COLUMNS.filter((c) => c.bool)) {
      const b = parseBool(values[col.key]);
      if (b === undefined) errors.push(`${col.header}: isi "ya" atau "tidak"`);
      body[col.key] = b ? 'on' : '';
    }

    let categoryName = null;
    const catText = (values.category || '').trim();
    if (catText) {
      const cat = catByName.get(catText.toLowerCase());
      if (cat) {
        body.category_id = String(cat.id);
        if (!cat.is_active) warnings.push(`kategori "${cat.name}" nonaktif`);
      } else {
        categoryName = catText.slice(0, 100);
        warnings.push(`kategori baru "${categoryName}" akan dibuat`);
      }
    }
    delete body.category;

    const { input } = formToProductInput(body);
    const parsed = productSchema.safeParse(input);
    let data = null;
    if (!parsed.success) {
      const fe = productFieldErrors(parsed.error, input);
      for (const [field, msg] of Object.entries(fe)) {
        if (field === 'drug_class' && cls === undefined) continue;
        errors.push(`${FIELD_TO_HEADER.get(field) || field}: ${msg}`);
      }
    } else {
      data = parsed.data;
    }
    return { rowNumber, values, data, categoryName, errors, warnings };
  });

  // Duplikat di dalam file
  const skuSeen = new Map();
  const codeSeen = new Map();
  for (const it of items) {
    if (!it.data) continue;
    if (it.data.sku) {
      if (skuSeen.has(it.data.sku)) it.errors.push(`sku: sama dengan baris ${skuSeen.get(it.data.sku)}`);
      else skuSeen.set(it.data.sku, it.rowNumber);
    }
    for (const code of [it.data.barcode, ...it.data.units.map((u) => u.barcode)].filter(Boolean)) {
      if (codeSeen.has(code)) it.errors.push(`barcode ${code}: sama dengan baris ${codeSeen.get(code)}`);
      else codeSeen.set(code, it.rowNumber);
    }
  }

  // Duplikat dengan database
  if (skuSeen.size) {
    const [taken] = await pool.query('SELECT sku FROM products WHERE sku IN (?)', [[...skuSeen.keys()]]);
    const takenSet = new Set(taken.map((t) => t.sku.toUpperCase()));
    for (const it of items) if (it.data?.sku && takenSet.has(it.data.sku)) it.errors.push('sku: sudah dipakai obat lain');
  }
  if (codeSeen.size) {
    const conflicts = await findBarcodeConflicts(pool, [...codeSeen.keys()]);
    const byCode = new Map(conflicts.map((c) => [c.barcode, c.name]));
    for (const it of items) {
      if (!it.data) continue;
      for (const code of [it.data.barcode, ...it.data.units.map((u) => u.barcode)].filter(Boolean)) {
        if (byCode.has(code)) it.errors.push(`barcode ${code}: sudah dipakai "${byCode.get(code)}"`);
      }
    }
  }

  const valid = items.filter((i) => i.data && !i.errors.length);
  return { items, validCount: valid.length, errorCount: items.length - valid.length };
}

// ---------- Simpan sementara antara pratinjau & konfirmasi ----------

async function cleanupOldImports() {
  try {
    const files = await fs.readdir(IMPORT_DIR);
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const f of files) {
      const p = path.join(IMPORT_DIR, f);
      const st = await fs.stat(p);
      if (st.mtimeMs < cutoff) await fs.unlink(p).catch(() => {});
    }
  } catch {
    /* folder belum ada */
  }
}

export async function stashImport({ userId, fileName, items }) {
  await fs.mkdir(IMPORT_DIR, { recursive: true });
  await cleanupOldImports();
  const token = randomToken(16);
  const valid = items
    .filter((i) => i.data && !i.errors.length)
    .map((i) => ({ rowNumber: i.rowNumber, data: i.data, categoryName: i.categoryName }));
  await fs.writeFile(path.join(IMPORT_DIR, `${token}.json`), JSON.stringify({ userId, fileName, createdAt: Date.now(), valid }));
  return token;
}

export async function loadStash(token, userId) {
  if (!/^[a-f0-9]{32}$/.test(token || '')) return null;
  try {
    const stash = JSON.parse(await fs.readFile(path.join(IMPORT_DIR, `${token}.json`), 'utf8'));
    return stash.userId === userId ? stash : null;
  } catch {
    return null;
  }
}

export async function dropStash(token) {
  if (!/^[a-f0-9]{32}$/.test(token || '')) return;
  await fs.unlink(path.join(IMPORT_DIR, `${token}.json`)).catch(() => {});
}

// ---------- Simpan ke database ----------

/** Semua baris valid disimpan dalam satu transaksi: berhasil semua atau tidak sama sekali. */
export async function commitImport(stash, { userId, ip }) {
  return withTransaction(async (conn) => {
    const createdCategories = new Map();
    let newCategories = 0;
    for (const row of stash.valid.filter((r) => r.categoryName)) {
      const key = row.categoryName.toLowerCase();
      if (createdCategories.has(key)) continue;
      const [existing] = await conn.execute('SELECT id FROM categories WHERE name = ?', [row.categoryName]);
      let id = existing[0]?.id;
      if (!id) {
        const [res] = await conn.execute('INSERT INTO categories (name) VALUES (?)', [row.categoryName]);
        id = res.insertId;
        newCategories += 1;
        await audit({ userId, action: 'categories_create', entity: 'categories', entityId: id, after: { name: row.categoryName, source: 'import' }, ip }, conn);
      }
      createdCategories.set(key, id);
    }

    const skus = [];
    for (const row of stash.valid) {
      const data = { ...row.data };
      if (row.categoryName) data.category_id = createdCategories.get(row.categoryName.toLowerCase());
      try {
        const { sku } = await insertProduct(conn, data, { userId, ip, auditAction: null });
        skus.push(sku);
      } catch (err) {
        const msg = err.fieldErrors ? Object.values(err.fieldErrors)[0] : err.message;
        throw new HttpError(409, `Baris ${row.rowNumber}: ${msg}. Tidak ada data yang disimpan; unggah ulang file.`);
      }
    }
    await audit(
      { userId, action: 'product_import', entity: 'products', after: { file: stash.fileName, count: skus.length, skus }, ip },
      conn,
    );
    return { count: skus.length, categoriesCreated: newCategories };
  });
}

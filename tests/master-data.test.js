import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toInteger } from '../src/lib/validation.js';
import { buildPagination, parsePage } from '../src/lib/pagination.js';
import { formatSku } from '../src/services/sequence.js';
import { normalizeDrugClass } from '../src/config/drug.js';
import { productSchema, formToProductInput, productFieldErrors } from '../src/modules/products/validators.js';
import { parseBool } from '../src/modules/products/import.js';

const baseBody = (extra = {}) => ({
  _csrf: 'x',
  name: 'Paracetamol 500 mg',
  drug_class: 'bebas',
  is_active: '1',
  unit_name_1: 'Tablet',
  price_1: '1.000',
  ...extra,
});

const parse = (body) => {
  const { input, removeUnitIds } = formToProductInput(body);
  const r = productSchema.safeParse(input);
  return { r, input, removeUnitIds, errors: r.success ? {} : productFieldErrors(r.error, input) };
};

test('toInteger menerima format rupiah Indonesia', () => {
  assert.equal(toInteger('12.500'), 12500);
  assert.equal(toInteger('Rp 12.500'), 12500);
  assert.equal(toInteger('12500'), 12500);
  assert.equal(toInteger('12.500,00'), 12500);
  assert.equal(toInteger(''), null);
  assert.ok(Number.isNaN(toInteger('12,5')));
  assert.ok(Number.isNaN(toInteger('abc')));
});

test('SKU otomatis berformat OBT00001', () => {
  assert.equal(formatSku(1), 'OBT00001');
  assert.equal(formatSku(123456), 'OBT123456');
});

test('normalisasi golongan dari teks Excel', () => {
  assert.equal(normalizeDrugClass('Bebas Terbatas'), 'bebas_terbatas');
  assert.equal(normalizeDrugClass('obat keras'), 'keras');
  assert.equal(normalizeDrugClass('Alat Kesehatan'), 'alkes');
  assert.equal(normalizeDrugClass(''), null);
  assert.equal(normalizeDrugClass('jamu'), undefined);
});

test('parseBool untuk kolom ya/tidak', () => {
  assert.equal(parseBool('Ya'), true);
  assert.equal(parseBool('x'), true);
  assert.equal(parseBool(''), false);
  assert.equal(parseBool('tidak'), false);
  assert.equal(parseBool('mungkin'), undefined);
});

test('paginasi mempertahankan filter dan membatasi halaman', () => {
  const p = buildPagination({ page: 3, perPage: 25, total: 60, basePath: '/obat', query: { q: 'para', status: '' } });
  assert.equal(p.pages, 3);
  assert.equal(p.from, 51);
  assert.equal(p.to, 60);
  assert.equal(p.prev, '/obat?q=para&page=2');
  assert.equal(p.next, null);
  assert.equal(buildPagination({ page: 9, total: 0, basePath: '/x' }).page, 1);
  assert.equal(parsePage('-2'), 1);
});

test('obat minimal valid: nama, golongan, satuan dasar + harga', () => {
  const { r } = parse(baseBody());
  assert.ok(r.success, JSON.stringify(r.error?.issues));
  assert.equal(r.data.units.length, 1);
  assert.equal(r.data.units[0].unit_name, 'tablet', 'nama satuan diseragamkan huruf kecil');
  assert.equal(r.data.units[0].conversion_qty, 1);
  assert.equal(r.data.units[0].sell_price, 1000);
  assert.equal(r.data.sku, null);
  assert.equal(r.data.is_active, true);
});

test('satuan bertingkat: isi harus naik dan nama tidak boleh sama', () => {
  const ok = parse(baseBody({ unit_name_2: 'strip', conversion_2: '10', price_2: '9000', unit_name_3: 'box', conversion_3: '100', price_3: '85.000' }));
  assert.ok(ok.r.success);
  assert.deepEqual(ok.r.data.units.map((u) => u.conversion_qty), [1, 10, 100]);

  const bad = parse(baseBody({ unit_name_2: 'box', conversion_2: '100', price_2: '1', unit_name_3: 'strip', conversion_3: '10', price_3: '1' }));
  assert.ok(bad.errors.conversion_3, 'isi satuan 3 harus lebih besar dari satuan 2');

  const dup = parse(baseBody({ unit_name_2: 'tablet', conversion_2: '10', price_2: '1' }));
  assert.ok(dup.errors.unit_name_2);
});

test('baris satuan kosong diabaikan; satuan lama yang dikosongkan dihapus', () => {
  const { r, removeUnitIds } = parse(baseBody({ unit_id_2: '7', unit_name_2: '', conversion_2: '', price_2: '', unit_id_3: '8', unit_name_3: 'box', conversion_3: '100', price_3: '1', remove_3: '1' }));
  assert.ok(r.success);
  assert.equal(r.data.units.length, 1);
  assert.deepEqual(removeUnitIds.sort(), [7, 8]);
});

test('harga jual tidak boleh melebihi HET (per satuan dasar × isi)', () => {
  const over = parse(baseBody({ het: '900', unit_name_2: 'strip', conversion_2: '10', price_2: '9.500' }));
  assert.ok(over.errors.price_1, 'harga tablet 1.000 > HET 900');
  assert.ok(over.errors.price_2, 'harga strip 9.500 > 9.000');
  const ok = parse(baseBody({ het: '1000', unit_name_2: 'strip', conversion_2: '10', price_2: '10.000' }));
  assert.ok(ok.r.success);
});

test('OWA hanya untuk obat keras', () => {
  assert.ok(parse(baseBody({ is_owa: '1' })).errors.is_owa);
  assert.ok(parse(baseBody({ is_owa: '1', drug_class: 'keras' })).r.success);
});

test('barcode tidak boleh dipakai dua kali dalam satu obat', () => {
  const { errors } = parse(baseBody({ barcode: '899111', unit_name_2: 'box', conversion_2: '10', price_2: '1', unit_barcode_2: '899111' }));
  assert.ok(errors.unit_barcode_2);
});

test('validasi wajib: nama, golongan, harga satuan dasar', () => {
  const { errors } = parse({ name: '', drug_class: 'xx', unit_name_1: 'tablet', price_1: '' });
  assert.ok(errors.name);
  assert.ok(errors.drug_class);
  assert.ok(errors.price_1);
});

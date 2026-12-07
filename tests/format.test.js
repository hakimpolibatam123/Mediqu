process.env.TZ = 'Asia/Jakarta';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRupiah, formatDate, formatDateTime, maskPhone, initials, greeting } from '../src/lib/format.js';

test('formatRupiah memakai format id-ID tanpa desimal', () => {
  assert.equal(formatRupiah(12500), 'Rp 12.500');
  assert.equal(formatRupiah(0), 'Rp 0');
  assert.equal(formatRupiah(1234567.6), 'Rp 1.234.568');
  assert.equal(formatRupiah(-5000), '-Rp 5.000');
  assert.equal(formatRupiah(null), 'Rp 0');
});

test('formatDate dd/mm/yyyy dan jam 24 jam', () => {
  assert.equal(formatDate('2027-03-05'), '05/03/2027');
  assert.equal(formatDateTime(new Date(2026, 11, 7, 21, 5)), '07/12/2026 21:05');
  assert.equal(formatDate(null), '');
});

test('maskPhone menyamarkan bagian tengah nomor', () => {
  assert.equal(maskPhone('081234567890'), '0812****7890');
});

test('initials & greeting', () => {
  assert.equal(initials('Siti Aminah Putri'), 'SA');
  assert.equal(greeting(new Date(2026, 0, 1, 7)), 'Selamat pagi');
  assert.equal(greeting(new Date(2026, 0, 1, 20)), 'Selamat malam');
});

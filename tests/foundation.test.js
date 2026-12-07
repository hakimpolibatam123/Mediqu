import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptSecret, decryptSecret, maskSecret, safeEqual } from '../src/services/crypto.js';
import { formatDocNumber } from '../src/services/sequence.js';
import { registerFailure, lockRemainingMinutes, MAX_FAILED_ATTEMPTS } from '../src/modules/auth/lockout.js';
import { buildNavigation, rolesFor, activeNavKey, hasAnyRole } from '../src/config/navigation.js';
import { mergeWithDefaults } from '../src/services/settings.js';
import { redact } from '../src/services/audit.js';

const KEY = crypto.randomBytes(32).toString('hex');

test('R29: enkripsi AES-256-GCM bolak-balik dan menolak kunci lain', () => {
  const enc = encryptSecret('SB-Mid-server-xyz', KEY);
  assert.match(enc, /^v1:/);
  assert.notEqual(enc, encryptSecret('SB-Mid-server-xyz', KEY), 'IV acak menghasilkan ciphertext berbeda');
  assert.equal(decryptSecret(enc, KEY), 'SB-Mid-server-xyz');
  assert.throws(() => decryptSecret(enc, crypto.randomBytes(32).toString('hex')));
  assert.equal(maskSecret(enc), '••••••');
  assert.equal(encryptSecret('', KEY), null);
});

test('safeEqual', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('R15: format nomor dokumen PREFIX-YYYYMMDD-####', () => {
  assert.equal(formatDocNumber('INV', new Date(2026, 11, 7), 1), 'INV-20261207-0001');
  assert.equal(formatDocNumber('RX', new Date(2027, 0, 31), 123), 'RX-20270131-0123');
});

test('Kunci akun setelah 5 kali gagal selama 15 menit', () => {
  const now = new Date('2026-12-07T10:00:00+07:00');
  let attempts = 0;
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) {
    const r = registerFailure(attempts, now);
    assert.equal(r.locked, false);
    attempts = r.failedAttempts;
  }
  const locked = registerFailure(attempts, now);
  assert.equal(locked.locked, true);
  assert.equal(locked.failedAttempts, 0);
  assert.equal(lockRemainingMinutes(locked.lockedUntil, now), 15);
  assert.equal(lockRemainingMinutes(locked.lockedUntil, new Date(now.getTime() + 16 * 60000)), 0);
});

test('Hak akses menu per peran (Bagian 4)', () => {
  const kasirNav = buildNavigation(['kasir'], '/');
  const keys = kasirNav.groups.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(keys.includes('kasir'));
  assert.ok(!keys.includes('laba-rugi'), 'kasir tidak melihat laba rugi');
  assert.ok(!keys.includes('pengguna'));
  assert.ok(!keys.includes('resep'), 'kasir tidak membuat resep');
  assert.equal(hasAnyRole(['kasir'], rolesFor('laba-rugi')), false);
  assert.equal(hasAnyRole(['admin'], rolesFor('laba-rugi')), true);
  assert.equal(hasAnyRole(['admin'], rolesFor('resep')), false);
  assert.equal(hasAnyRole(['admin', 'apoteker'], rolesFor('resep')), true);

  assert.equal(kasirNav.bottom.length, 4);
  assert.ok(kasirNav.more.length > 0);
});

test('Menu aktif memakai path terpanjang', () => {
  assert.equal(activeNavKey('/'), 'dashboard');
  assert.equal(activeNavKey('/kasir'), 'kasir');
  assert.equal(activeNavKey('/kasir/shift'), 'shift');
  assert.equal(activeNavKey('/stok/123'), 'stok');
  assert.equal(activeNavKey('/pengaturan/antrean-pesan'), 'antrean');
});

test('Pengaturan digabung dengan default', () => {
  const merged = mergeWithDefaults({ a: 1, nested: { x: 1, y: 2 } }, { nested: { y: 3 }, extra: true });
  assert.deepEqual(merged, { a: 1, nested: { x: 1, y: 3 }, extra: true });
});

test('Log audit tidak menyimpan password/PIN/token', () => {
  assert.deepEqual(redact({ username: 'a', password: 'x', nested: { pin_hash: 'y', server_key: 'z' } }), {
    username: 'a',
    password: '••••••',
    nested: { pin_hash: '••••••', server_key: '••••••' },
  });
});

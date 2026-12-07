// Peran & menu (Bagian 4). Satu sumber kebenaran untuk: menu sidebar/bottom nav, dan
// penjaga akses rute (rute modul memakai `rolesFor(key)` agar menu dan akses selalu konsisten).

export const ROLES = Object.freeze(['admin', 'apoteker', 'kasir']);
export const ROLE_LABELS = Object.freeze({ admin: 'Admin', apoteker: 'Apoteker', kasir: 'Kasir' });

const ALL = ROLES;
const ADMIN_APT = ['admin', 'apoteker'];
const ADMIN = ['admin'];
const APT = ['apoteker'];

/** `ready: false` = modul belum dibangun (tahap berikutnya); rute menampilkan halaman "segera tersedia". */
export const NAV_GROUPS = Object.freeze([
  {
    label: 'Utama',
    items: [
      { key: 'dashboard', label: 'Dashboard', short: 'Beranda', path: '/', icon: 'layout-dashboard', roles: ALL, ready: true },
      { key: 'kasir', label: 'Kasir', path: '/kasir', icon: 'shopping-cart', roles: ALL, ready: true },
      { key: 'penjualan', label: 'Riwayat Penjualan', short: 'Penjualan', path: '/penjualan', icon: 'receipt', roles: ALL, ready: true },
      { key: 'resep', label: 'Resep', path: '/resep', icon: 'clipboard-list', roles: APT },
      { key: 'pasien', label: 'Pasien', path: '/pasien', icon: 'users', roles: ALL },
    ],
  },
  {
    label: 'Master Data',
    items: [
      { key: 'obat', label: 'Obat', path: '/obat', icon: 'pill', roles: ALL, ready: true },
      { key: 'kategori', label: 'Kategori', path: '/kategori', icon: 'tags', roles: ADMIN_APT, ready: true },
      { key: 'supplier', label: 'Supplier', path: '/supplier', icon: 'truck', roles: ADMIN_APT, ready: true },
      { key: 'dokter', label: 'Dokter', path: '/dokter', icon: 'stethoscope', roles: ADMIN_APT, ready: true },
    ],
  },
  {
    label: 'Pengadaan',
    items: [
      { key: 'sp', label: 'Surat Pesanan', path: '/pengadaan/sp', icon: 'file-text', roles: ADMIN_APT },
      { key: 'penerimaan', label: 'Penerimaan Barang', path: '/pengadaan/penerimaan', icon: 'package-check', roles: ADMIN_APT, ready: true },
      { key: 'retur', label: 'Retur Supplier', path: '/pengadaan/retur', icon: 'undo-2', roles: ADMIN_APT },
      { key: 'hutang', label: 'Hutang Supplier', path: '/pengadaan/hutang', icon: 'wallet', roles: ADMIN },
    ],
  },
  {
    label: 'Stok',
    items: [
      { key: 'stok', label: 'Daftar Stok', path: '/stok', icon: 'boxes', roles: ALL, ready: true },
      { key: 'defecta', label: 'Defecta', path: '/stok/defecta', icon: 'triangle-alert', roles: ADMIN_APT },
      { key: 'permintaan', label: 'Permintaan Tak Terlayani', path: '/stok/permintaan', icon: 'search-x', roles: ADMIN_APT },
      { key: 'opname', label: 'Stok Opname', path: '/stok/opname', icon: 'clipboard-check', roles: ADMIN_APT },
      { key: 'pemusnahan', label: 'Pemusnahan', path: '/stok/pemusnahan', icon: 'trash-2', roles: ADMIN_APT },
    ],
  },
  {
    label: 'Keuangan',
    items: [
      { key: 'shift', label: 'Shift Kasir', path: '/kasir/shift', icon: 'clock', roles: ALL, ready: true },
      { key: 'biaya', label: 'Biaya Operasional', path: '/keuangan/biaya', icon: 'banknote', roles: ADMIN },
      { key: 'laba-rugi', label: 'Laba Rugi', path: '/keuangan/laba-rugi', icon: 'chart-line', roles: ADMIN },
      { key: 'laporan', label: 'Laporan', path: '/laporan', icon: 'chart-column', roles: ADMIN_APT },
    ],
  },
  {
    label: 'Sistem',
    items: [
      { key: 'pengguna', label: 'Pengguna', path: '/pengguna', icon: 'user-cog', roles: ADMIN },
      { key: 'pengaturan', label: 'Pengaturan', path: '/pengaturan', icon: 'settings', roles: ADMIN },
      { key: 'antrean', label: 'Antrean Pesan', path: '/pengaturan/antrean-pesan', icon: 'mail', roles: ADMIN },
      { key: 'audit', label: 'Log Audit', path: '/audit', icon: 'shield-check', roles: ADMIN },
    ],
  },
]);

export const NAV_ITEMS = Object.freeze(NAV_GROUPS.flatMap((g) => g.items));

/** 4 menu utama bottom navigation (< 768 px) per peran; sisanya di "Lainnya". */
const BOTTOM_NAV = {
  admin: ['dashboard', 'kasir', 'obat', 'laporan'],
  apoteker: ['dashboard', 'resep', 'kasir', 'stok'],
  kasir: ['dashboard', 'kasir', 'penjualan', 'stok'],
};
const PRIMARY_ROLE_ORDER = ['admin', 'apoteker', 'kasir'];

export const hasAnyRole = (userRoles, allowed) => (userRoles || []).some((r) => allowed.includes(r));

export function rolesFor(key) {
  const item = NAV_ITEMS.find((i) => i.key === key);
  if (!item) throw new Error(`Menu tidak dikenal: ${key}`);
  return item.roles;
}

export function primaryRole(userRoles) {
  return PRIMARY_ROLE_ORDER.find((r) => (userRoles || []).includes(r)) || null;
}

/** Item menu aktif = item dengan path terpanjang yang cocok dengan URL saat ini. */
export function activeNavKey(currentPath) {
  let best = null;
  for (const item of NAV_ITEMS) {
    const match =
      item.path === '/' ? currentPath === '/' : currentPath === item.path || currentPath.startsWith(`${item.path}/`);
    if (match && (!best || item.path.length > best.path.length)) best = item;
  }
  return best ? best.key : null;
}

/** Bangun menu yang boleh dilihat pengguna (menu tanpa hak tidak ditampilkan). */
export function buildNavigation(userRoles, currentPath = '/') {
  const activeKey = activeNavKey(currentPath);
  const decorate = (item) => ({ ...item, active: item.key === activeKey });

  const groups = NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => hasAnyRole(userRoles, i.roles)).map(decorate),
  })).filter((g) => g.items.length > 0);

  const visible = groups.flatMap((g) => g.items);
  const primary = primaryRole(userRoles);
  const bottomKeys = (BOTTOM_NAV[primary] || []).filter((k) => visible.some((i) => i.key === k));
  const bottom = bottomKeys.map((k) => visible.find((i) => i.key === k));
  const more = visible.filter((i) => !bottomKeys.includes(i.key));
  const moreActive = more.some((i) => i.active);

  return { groups, bottom, more, moreActive };
}

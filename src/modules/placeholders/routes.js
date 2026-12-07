import { Router } from 'express';
import { NAV_ITEMS } from '../../config/navigation.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireRole } from '../../middleware/roles.js';

/**
 * Halaman sementara untuk menu yang modulnya dibangun di tahap berikutnya.
 * Hak akses sudah diterapkan di sini, jadi aturan 403 per peran bisa diuji sejak Tahap 1.
 * Saat sebuah modul selesai, tandai `ready: true` di navigation.js dan daftarkan rutenya sendiri.
 */
const router = Router();

// Path terpanjang didaftarkan dulu, agar /stok/defecta tidak tertangkap oleh /stok/*rest (hak akses berbeda).
const pending = NAV_ITEMS.filter((i) => !i.ready).sort((a, b) => b.path.length - a.path.length);

for (const item of pending) {
  router.get([item.path, `${item.path}/*rest`], requireAuth, requireRole(item.roles), (req, res) => {
    res.page('system/coming-soon', { title: item.label, item });
  });
}

export default router;

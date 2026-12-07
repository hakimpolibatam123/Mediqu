import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { greeting } from '../../lib/format.js';
import { getSetting } from '../../services/settings.js';

const router = Router();

/**
 * Dashboard per peran (5.2). Tahap 1 hanya kerangka: angka bisnis diisi pada Tahap 9
 * setelah modul penjualan/stok tersedia, jadi kartu menampilkan "—" (bukan angka palsu).
 */
router.get('/', requireAuth, async (req, res) => {
  const profile = await getSetting('pharmacy_profile');
  const quickActions = res.locals.nav.groups
    .flatMap((g) => g.items)
    .filter((i) => i.key !== 'dashboard')
    .slice(0, 8);

  res.page('dashboard/index', {
    title: 'Dashboard',
    greeting: greeting(),
    today: new Date(),
    pharmacyName: profile.name,
    roles: req.user.roles,
    quickActions,
  });
});

export default router;

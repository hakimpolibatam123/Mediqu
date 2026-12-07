import { getPool } from '../config/db.js';

// Nilai default pengaturan (Bagian 12). Disimpan per kunci sebagai JSON di tabel settings.
// Kunci baru yang ditambahkan di tahap berikutnya otomatis digabung saat dibaca.
export const DEFAULT_SETTINGS = Object.freeze({
  pharmacy_profile: {
    name: 'Apotek MediQu',
    address: '',
    phone: '',
    email: '',
    logo_path: null,
    sia_number: '',
    pharmacist_name: '',
    pharmacist_sipa: '',
  },
  sales: {
    default_ppn_pct: 11,
    cashier_discount_limit_pct: 10,
    points_earn_amount: 10000,
    point_redeem_value: 100,
    cash_rounding_100: false,
    compounding_fee: 5000,
    embalase_fee: 1000,
  },
  payment: {
    qris_dynamic_enabled: false,
    mode: 'sandbox',
    midtrans_server_key_enc: null,
    qr_expiry_minutes: 15,
    mdr_pct: 0.7,
    static_qris_image: null,
  },
  receipt: {
    paper_width: '58',
    show_logo: false,
    header: '',
    footer: 'Terima kasih. Semoga lekas sembuh.',
    show_points: true,
    auto_print: true,
    hide_drug_name_on_label: false,
  },
  notifications: {
    daily_summary_time: '07:00',
    refill_reminder_time: '08:00',
    expiry_threshold_days: [30, 60, 90],
    daily_summary_email_enabled: false,
    daily_summary_whatsapp_enabled: false,
    refill_reminder_enabled: false,
  },
});

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function mergeWithDefaults(defaults, stored) {
  if (!isPlainObject(defaults) || !isPlainObject(stored)) return stored ?? defaults;
  const out = { ...defaults };
  for (const [k, v] of Object.entries(stored)) {
    out[k] = isPlainObject(defaults[k]) ? mergeWithDefaults(defaults[k], v) : v;
  }
  return out;
}

const cache = new Map();

export async function getSetting(key) {
  if (cache.has(key)) return cache.get(key);
  const [rows] = await getPool().execute('SELECT value FROM settings WHERE `key` = ?', [key]);
  let stored = null;
  if (rows.length && rows[0].value !== null) {
    try {
      stored = JSON.parse(rows[0].value);
    } catch {
      stored = null;
    }
  }
  const value = DEFAULT_SETTINGS[key] ? mergeWithDefaults(DEFAULT_SETTINGS[key], stored ?? {}) : stored;
  cache.set(key, value);
  return value;
}

export async function setSetting(key, value, conn) {
  const db = conn || getPool();
  await db.execute(
    'INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
    [key, JSON.stringify(value)],
  );
  cache.delete(key);
}

/** Simpan nilai default untuk kunci yang belum ada (tidak menimpa yang sudah diubah pengguna). */
export async function ensureDefaultSettings(pool) {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await pool.execute('INSERT IGNORE INTO settings (`key`, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  }
  cache.clear();
}

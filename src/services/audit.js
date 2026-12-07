import { getPool } from '../config/db.js';
import { logger } from './logger.js';

const SENSITIVE_KEYS = /password|pin|token|secret|server_key|app_password/i;

/** Buang nilai sensitif sebelum disimpan ke log audit. */
export function redact(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.test(k) ? '••••••' : redact(v);
    }
    return out;
  }
  return value;
}

const toJson = (v) => (v === undefined || v === null ? null : JSON.stringify(redact(v)));

/**
 * Catat log audit (R22). `conn` opsional agar bisa ikut transaksi yang sedang berjalan.
 * Kegagalan menulis audit di luar transaksi tidak menggagalkan aksi utama, tetapi dicatat di log.
 */
export async function audit({ userId = null, action, entity = null, entityId = null, before, after, ip = null }, conn) {
  const sql =
    'INSERT INTO audit_logs (user_id, action, entity, entity_id, before_json, after_json, ip) VALUES (?, ?, ?, ?, ?, ?, ?)';
  const params = [userId, action, entity, entityId === null ? null : String(entityId), toJson(before), toJson(after), ip];
  if (conn) {
    await conn.execute(sql, params);
    return;
  }
  try {
    await getPool().execute(sql, params);
  } catch (err) {
    logger.error(`Gagal menulis log audit (${action})`, { err });
  }
}

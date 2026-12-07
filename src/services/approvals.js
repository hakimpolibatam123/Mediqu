import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getPool } from '../config/db.js';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';
import { audit } from './audit.js';
import { randomToken, safeEqual } from './crypto.js';

/**
 * Persetujuan dengan PIN (Bagian 4): PIN 6 digit milik pengguna berwenang → token sekali pakai,
 * berlaku 2 menit, terikat pada satu jenis aksi dan pada pengguna yang memintanya.
 *
 * Untuk persetujuan yang menempel di keranjang POS (OWA, diskon), token langsung ditukar menjadi
 * "grant" bertanda tangan HMAC yang terikat pada id keranjang. Grant ikut dikirim saat transaksi
 * disimpan, sehingga persetujuan tidak hangus selama kasir masih melayani pembayaran.
 */

export const APPROVAL_ACTIONS = Object.freeze({
  owa: { roles: ['apoteker'], label: 'Penyerahan obat wajib apotek (OWA)' },
  discount: { roles: ['admin', 'apoteker'], label: 'Diskon di atas batas kasir' },
  void: { roles: ['admin', 'apoteker'], label: 'Void transaksi' },
  allergy: { roles: ['apoteker'], label: 'Lanjutkan walau ada alergi' },
});

export const TOKEN_TTL_MS = 2 * 60 * 1000;
export const GRANT_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_PIN_FAILURES = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;

const tokens = new Map(); // token -> { action, approverId, approverName, requesterId, context, expiresAt }
const failures = new Map(); // approverId -> { count, lockedUntil }

function sweep(now = Date.now()) {
  for (const [t, v] of tokens) if (v.expiresAt <= now) tokens.delete(t);
}

export class ApprovalError extends HttpError {
  constructor(message, { status = 422, code = 'APPROVAL_INVALID', field } = {}) {
    super(status, message, { code });
    this.field = field;
  }
}

/** Pengguna aktif yang boleh menyetujui aksi ini (punya peran & sudah membuat PIN). */
export async function listApprovers(action) {
  const def = APPROVAL_ACTIONS[action];
  if (!def) return [];
  const [rows] = await getPool().query(
    `SELECT DISTINCT u.id, u.name FROM users u JOIN user_roles r ON r.user_id = u.id
      WHERE u.is_active = 1 AND u.pin_hash IS NOT NULL AND r.role IN (?)
      ORDER BY u.name`,
    [def.roles],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

/** Verifikasi PIN dan terbitkan token sekali pakai. */
export async function issueApproval({ action, approverId, pin, requesterId, context = null, ip = null }) {
  const def = APPROVAL_ACTIONS[action];
  if (!def) throw new ApprovalError('Jenis persetujuan tidak dikenal.');
  const now = Date.now();
  sweep(now);

  const fail = failures.get(approverId);
  if (fail?.lockedUntil > now) {
    const minutes = Math.ceil((fail.lockedUntil - now) / 60000);
    throw new ApprovalError(`PIN dikunci sementara karena terlalu banyak salah. Coba lagi dalam ${minutes} menit.`, { status: 429, code: 'PIN_LOCKED', field: 'pin' });
  }

  const [rows] = await getPool().query(
    `SELECT u.id, u.name, u.pin_hash, u.is_active, GROUP_CONCAT(r.role) AS roles
       FROM users u LEFT JOIN user_roles r ON r.user_id = u.id WHERE u.id = ? GROUP BY u.id`,
    [approverId],
  );
  const approver = rows[0];
  const roles = approver?.roles ? approver.roles.split(',') : [];
  if (!approver || !approver.is_active || !roles.some((r) => def.roles.includes(r))) {
    throw new ApprovalError('Pengguna ini tidak berwenang memberi persetujuan.', { field: 'approver_id' });
  }
  if (!approver.pin_hash) throw new ApprovalError('Pengguna ini belum membuat PIN persetujuan.', { field: 'approver_id' });

  const ok = /^\d{6}$/.test(String(pin || '')) && (await bcrypt.compare(String(pin), approver.pin_hash));
  if (!ok) {
    const count = (fail && fail.lockedUntil <= now ? 0 : fail?.count || 0) + 1;
    const locked = count >= MAX_PIN_FAILURES;
    failures.set(approverId, { count: locked ? 0 : count, lockedUntil: locked ? now + PIN_LOCK_MS : 0 });
    await audit({ userId: requesterId, action: 'approval_failed', entity: 'users', entityId: approverId, after: { action, locked }, ip });
    throw new ApprovalError(locked ? 'PIN salah 5 kali. PIN dikunci 15 menit.' : 'PIN salah.', { status: locked ? 429 : 422, code: locked ? 'PIN_LOCKED' : 'PIN_WRONG', field: 'pin' });
  }
  failures.delete(approverId);

  const token = randomToken(24);
  tokens.set(token, {
    action,
    approverId: Number(approver.id),
    approverName: approver.name,
    requesterId,
    context,
    expiresAt: now + TOKEN_TTL_MS,
  });
  return { token, approver: { id: Number(approver.id), name: approver.name }, expiresInSeconds: TOKEN_TTL_MS / 1000 };
}

/** Pakai token (sekali). Mengembalikan data pemberi persetujuan. */
export function consumeApproval(token, { action, requesterId }) {
  sweep();
  const entry = typeof token === 'string' ? tokens.get(token) : null;
  if (!entry || entry.action !== action || entry.requesterId !== requesterId) {
    throw new ApprovalError('Persetujuan tidak valid atau sudah kedaluwarsa. Masukkan PIN lagi.', { status: 409, code: 'APPROVAL_EXPIRED' });
  }
  tokens.delete(token);
  return { approverId: entry.approverId, approverName: entry.approverName, context: entry.context };
}

// ---------- Grant keranjang (HMAC) ----------

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (data) => crypto.createHmac('sha256', Buffer.from(env.APP_KEY, 'hex')).update(`grant:${data}`).digest('base64url');

/** Grant bertanda tangan: { cartId, userId, action, approverId, approverName, productId?, maxPct?, iat }. */
export function signGrant(payload) {
  const data = b64(JSON.stringify({ ...payload, iat: Date.now() }));
  return `${data}.${sign(data)}`;
}

/** Verifikasi grant; null jika rusak, dipalsukan, kedaluwarsa, atau bukan milik keranjang/pengguna ini. */
export function verifyGrant(grant, { cartId, userId }) {
  if (typeof grant !== 'string' || grant.length > 2000) return null;
  const [data, sig] = grant.split('.');
  if (!data || !sig || !safeEqual(sig, sign(data))) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!p || p.cartId !== cartId || p.userId !== userId || !(Date.now() - p.iat < GRANT_TTL_MS)) return null;
  return p;
}

/** Hanya untuk pengujian. */
export function _resetApprovals() {
  tokens.clear();
  failures.clear();
}

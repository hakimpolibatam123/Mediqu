import crypto from 'node:crypto';

// Enkripsi kredensial layanan luar (R29): AES-256-GCM dengan APP_KEY (32 byte hex).
// Format hasil: v1:<iv base64>:<authTag base64>:<ciphertext base64>

const PREFIX = 'v1';

function keyFromHex(keyHex) {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex || '')) {
    throw new Error('APP_KEY tidak valid (harus 64 karakter hex)');
  }
  return Buffer.from(keyHex, 'hex');
}

export function encryptSecret(plainText, keyHex) {
  if (plainText === null || plainText === undefined || plainText === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFromHex(keyHex), iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(payload, keyHex) {
  if (!payload) return null;
  const [prefix, ivB64, tagB64, dataB64] = String(payload).split(':');
  if (prefix !== PREFIX || !ivB64 || !tagB64 || dataB64 === undefined) {
    throw new Error('Format data terenkripsi tidak dikenali');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFromHex(keyHex), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

/** Nilai yang ditampilkan ke browser untuk kredensial tersimpan (tidak pernah nilai aslinya). */
export const maskSecret = (payload) => (payload ? '••••••' : '');

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

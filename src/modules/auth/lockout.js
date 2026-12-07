// Kunci akun 15 menit setelah 5 kali gagal (5.1). Fungsi murni agar mudah diuji.
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

export function lockRemainingMinutes(lockedUntil, now = new Date()) {
  if (!lockedUntil) return 0;
  const ms = new Date(lockedUntil).getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / 60000) : 0;
}

/** Hitung status setelah satu percobaan gagal. */
export function registerFailure(failedAttempts, now = new Date()) {
  const attempts = Number(failedAttempts || 0) + 1;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    return { failedAttempts: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60000), locked: true };
  }
  return { failedAttempts: attempts, lockedUntil: null, locked: false };
}

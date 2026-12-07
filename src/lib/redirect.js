/** Kembali ke halaman sebelumnya (hanya jika dari host yang sama), selain itu ke `fallback`. */
export function backTo(req, fallback = '/') {
  const ref = req.get('referer');
  if (!ref) return fallback;
  try {
    const url = new URL(ref);
    if (url.host !== req.get('host')) return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}

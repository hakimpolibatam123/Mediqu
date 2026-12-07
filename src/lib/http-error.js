export class HttpError extends Error {
  constructor(status, message, { code, expose = true } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.expose = expose;
  }
}

export const forbidden = (message = 'Anda tidak memiliki hak akses ke halaman ini.') =>
  new HttpError(403, message, { code: 'FORBIDDEN' });

export const notFound = (message = 'Halaman yang Anda cari tidak ditemukan.') =>
  new HttpError(404, message, { code: 'NOT_FOUND' });

/** Permintaan yang mengharapkan JSON (fetch dari halaman). */
export const wantsJson = (req) =>
  req.path.startsWith('/api/') || req.xhr || (req.get('accept') || '').includes('application/json');

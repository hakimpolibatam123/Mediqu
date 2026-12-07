import dayjs from 'dayjs';

// Format tampilan (Bagian 2): Rp 12.500, dd/mm/yyyy, jam 24 jam.

const numberFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export function formatNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? numberFmt.format(Math.round(n)) : '0';
}

export function formatRupiah(value) {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}Rp ${numberFmt.format(Math.abs(n))}`;
}

export function formatDate(value) {
  if (!value) return '';
  const d = dayjs(value);
  return d.isValid() ? d.format('DD/MM/YYYY') : '';
}

export function formatDateTime(value) {
  if (!value) return '';
  const d = dayjs(value);
  return d.isValid() ? d.format('DD/MM/YYYY HH:mm') : '';
}

const longDateFmt = new Intl.DateTimeFormat('id-ID', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Jakarta',
});

export function formatLongDate(value = new Date()) {
  return longDateFmt.format(new Date(value));
}

export function greeting(date = new Date()) {
  const h = dayjs(date).hour();
  if (h < 11) return 'Selamat pagi';
  if (h < 15) return 'Selamat siang';
  if (h < 18) return 'Selamat sore';
  return 'Selamat malam';
}

/** Samarkan nomor HP di struk: 081234567890 -> 0812****7890 */
export function maskPhone(phone) {
  const p = String(phone || '').replace(/\s+/g, '');
  if (p.length < 8) return p;
  return `${p.slice(0, 4)}${'*'.repeat(p.length - 8)}${p.slice(-4)}`;
}

export function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

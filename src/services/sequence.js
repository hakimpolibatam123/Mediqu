import dayjs from 'dayjs';

// Nomor dokumen (R15): PREFIX-YYYYMMDD-####, reset harian, dikunci per baris.
export const DOC_PREFIXES = Object.freeze({
  sale: 'INV',
  prescription: 'RX',
  purchaseOrder: 'SP',
  goodsReceipt: 'GR',
  supplierReturn: 'RS',
  opname: 'OP',
  destruction: 'PM',
});

export function formatDocNumber(prefix, date, value) {
  return `${prefix}-${dayjs(date).format('YYYYMMDD')}-${String(value).padStart(4, '0')}`;
}

/**
 * Ambil nomor berikutnya. WAJIB dipanggil dengan koneksi yang sedang dalam transaksi,
 * agar row lock (SELECT ... FOR UPDATE) menahan nomor sampai transaksi selesai.
 */
export async function nextDocNumber(conn, prefix, date = new Date()) {
  const period = dayjs(date).format('YYYYMMDD');
  await conn.execute('INSERT IGNORE INTO sequences (name, period, last_value) VALUES (?, ?, 0)', [prefix, period]);
  const [rows] = await conn.execute(
    'SELECT last_value FROM sequences WHERE name = ? AND period = ? FOR UPDATE',
    [prefix, period],
  );
  const next = Number(rows[0].last_value) + 1;
  await conn.execute('UPDATE sequences SET last_value = ? WHERE name = ? AND period = ?', [next, prefix, period]);
  return formatDocNumber(prefix, date, next);
}

// SKU otomatis (5.3): OBT00001, OBT00002, … Dilewati jika SKU itu sudah dipakai manual.
export const formatSku = (n) => `OBT${String(n).padStart(5, '0')}`;

export async function nextSku(conn) {
  await conn.execute("INSERT IGNORE INTO sequences (name, period, last_value) VALUES ('SKU', 'ALL', 0)");
  const [rows] = await conn.execute("SELECT last_value FROM sequences WHERE name = 'SKU' AND period = 'ALL' FOR UPDATE");
  let next = Number(rows[0].last_value);
  for (let i = 0; i < 10000; i += 1) {
    next += 1;
    const sku = formatSku(next);
    const [taken] = await conn.execute('SELECT 1 FROM products WHERE sku = ? LIMIT 1', [sku]);
    if (!taken.length) {
      await conn.execute("UPDATE sequences SET last_value = ? WHERE name = 'SKU' AND period = 'ALL'", [next]);
      return sku;
    }
  }
  throw new Error('Gagal membuat SKU otomatis');
}

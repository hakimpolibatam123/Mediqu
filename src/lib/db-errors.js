// Kode error MySQL/MariaDB yang perlu diterjemahkan menjadi pesan ramah.

export const isDuplicateKey = (err) => err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062;

/** Baris masih dirujuk tabel lain (foreign key RESTRICT). */
export const isReferenced = (err) =>
  err?.code === 'ER_ROW_IS_REFERENCED_2' || err?.code === 'ER_ROW_IS_REFERENCED' || err?.errno === 1451;

/** Nama index unik yang dilanggar, mis. "uq_products_sku". */
export function duplicateKeyName(err) {
  const m = /for key '(?:[^.']+\.)?([^']+)'/.exec(err?.sqlMessage || err?.message || '');
  return m ? m[1] : null;
}

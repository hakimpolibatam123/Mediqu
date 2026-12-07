/**
 * R5 Golongan di POS (penjualan langsung tanpa resep). Fungsi murni: dipakai saat item ditambahkan
 * (lewat API pencarian) dan diperiksa ulang di server saat transaksi disimpan.
 */

export const OPEN_CLASSES = Object.freeze(['bebas', 'bebas_terbatas', 'alkes', 'suplemen', 'lainnya']);

/**
 * @returns {{ status: 'allowed'|'needs_approval'|'blocked', approval?: 'owa', message?: string,
 *             requiresCustomerName: boolean, maxQtyBase: number|null }}
 */
export function drugClassRule(product) {
  const restricted = Boolean(product.is_precursor) || Boolean(product.is_oot);
  const base = {
    requiresCustomerName: restricted,
    maxQtyBase: restricted && product.max_qty_per_sale ? Number(product.max_qty_per_sale) : null,
  };
  const cls = product.drug_class;
  if (cls === 'psikotropika' || cls === 'narkotika') {
    return { ...base, status: 'blocked', message: `Obat ${cls} hanya bisa diserahkan melalui resep.` };
  }
  if (cls === 'keras') {
    if (product.is_owa) {
      return { ...base, status: 'needs_approval', approval: 'owa', message: 'Obat keras OWA: perlu persetujuan PIN apoteker.' };
    }
    return { ...base, status: 'blocked', message: 'Obat keras harus melalui resep.' };
  }
  if (OPEN_CLASSES.includes(cls)) return { ...base, status: 'allowed' };
  return { ...base, status: 'blocked', message: 'Golongan obat tidak dikenal.' };
}

/** Label singkat untuk pesan prekursor/OOT. */
export function restrictedLabel(product) {
  if (product.is_precursor && product.is_oot) return 'prekursor/OOT';
  return product.is_precursor ? 'prekursor' : 'OOT';
}

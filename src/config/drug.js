// Golongan obat (Bagian 5.3) dan label tampilannya.
export const DRUG_CLASSES = Object.freeze([
  { value: 'bebas', label: 'Bebas' },
  { value: 'bebas_terbatas', label: 'Bebas Terbatas' },
  { value: 'keras', label: 'Keras' },
  { value: 'psikotropika', label: 'Psikotropika' },
  { value: 'narkotika', label: 'Narkotika' },
  { value: 'alkes', label: 'Alat Kesehatan' },
  { value: 'suplemen', label: 'Suplemen' },
  { value: 'lainnya', label: 'Lainnya' },
]);

export const DRUG_CLASS_VALUES = DRUG_CLASSES.map((c) => c.value);
export const DRUG_CLASS_LABELS = Object.freeze(Object.fromEntries(DRUG_CLASSES.map((c) => [c.value, c.label])));

/** Terima variasi penulisan dari file Excel: "Bebas Terbatas", "bebas-terbatas", "ALKES", dst. */
export function normalizeDrugClass(value) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === '') return null;
  const aliases = { alat_kesehatan: 'alkes', obat_bebas: 'bebas', obat_keras: 'keras', obat_bebas_terbatas: 'bebas_terbatas' };
  const v = aliases[s] || s;
  return DRUG_CLASS_VALUES.includes(v) ? v : undefined;
}

/** Saran bentuk sediaan (input tetap bebas). */
export const DOSAGE_FORMS = Object.freeze([
  'Tablet', 'Kaplet', 'Tablet salut', 'Kapsul', 'Sirup', 'Suspensi', 'Drops', 'Larutan', 'Salep', 'Krim', 'Gel',
  'Tetes mata', 'Tetes telinga', 'Injeksi', 'Suppositoria', 'Inhaler', 'Serbuk', 'Puyer', 'Lainnya',
]);

/** Saran nama satuan. */
export const UNIT_SUGGESTIONS = Object.freeze([
  'tablet', 'kaplet', 'kapsul', 'strip', 'blister', 'box', 'botol', 'tube', 'pcs', 'sachet', 'ampul', 'vial', 'pot', 'pack', 'lusin',
]);

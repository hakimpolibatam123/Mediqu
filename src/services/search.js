import { getPool } from '../config/db.js';

/**
 * Pencarian toleran salah ketik (Bagian 5.6): kemiripan trigram terhadap cache nama produk di memori.
 * Dipakai jika pencarian LIKE menghasilkan < 3 hasil. Cache dibangun ulang setelah 60 detik atau
 * saat data obat berubah (invalidateProductSearchCache).
 */

const TTL_MS = 60 * 1000;
export const FUZZY_THRESHOLD = 0.3;

let cache = null; // { loadedAt, items: [{ id, grams: [Set, Set] }] }
let loading = null;

const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Trigram gaya pg_trgm: setiap kata diberi 2 spasi di depan dan 1 di belakang. */
export function trigrams(text) {
  const set = new Set();
  for (const word of normalize(text).split(' ')) {
    if (!word) continue;
    const w = `  ${word} `;
    for (let i = 0; i < w.length - 2; i += 1) set.add(w.slice(i, i + 3));
  }
  return set;
}

/** Kemiripan Jaccard dua himpunan trigram (0–1). */
export function similarity(a, b) {
  if (!a.size || !b.size) return 0;
  let common = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const g of small) if (large.has(g)) common += 1;
  return common / (a.size + b.size - common);
}

async function load() {
  const [rows] = await getPool().query('SELECT id, name, generic_name FROM products WHERE is_active = 1');
  return {
    loadedAt: Date.now(),
    items: rows.map((r) => ({
      id: Number(r.id),
      grams: [trigrams(r.name), r.generic_name ? trigrams(r.generic_name) : new Set()],
    })),
  };
}

async function getCache() {
  if (cache && Date.now() - cache.loadedAt < TTL_MS) return cache;
  if (!loading) {
    loading = load()
      .then((c) => {
        cache = c;
        return c;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

export function invalidateProductSearchCache() {
  cache = null;
}

/** Id produk paling mirip (urut kemiripan menurun), tidak termasuk `excludeIds`. */
export async function fuzzyProductIds(term, { limit = 10, excludeIds = [] } = {}) {
  const q = trigrams(term);
  if (q.size === 0) return [];
  const { items } = await getCache();
  const skip = new Set(excludeIds.map(Number));
  const scored = [];
  for (const it of items) {
    if (skip.has(it.id)) continue;
    const score = Math.max(similarity(q, it.grams[0]), similarity(q, it.grams[1]));
    if (score >= FUZZY_THRESHOLD) scored.push({ id: it.id, score });
  }
  scored.sort((a, b) => b.score - a.score || a.id - b.id);
  return scored.slice(0, limit).map((s) => s.id);
}

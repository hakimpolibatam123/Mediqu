export const DEFAULT_PER_PAGE = 25;

export function parsePage(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : 1;
}

/**
 * Data untuk partial pagination. `query` = filter aktif (dipertahankan di tautan halaman).
 */
export function buildPagination({ page, perPage = DEFAULT_PER_PAGE, total, basePath, query = {} }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pages);
  const link = (p) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    }
    if (p > 1) params.set('page', String(p));
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  const window = [];
  for (let p = Math.max(1, current - 2); p <= Math.min(pages, current + 2); p += 1) window.push(p);
  return {
    page: current,
    pages,
    total,
    from: total === 0 ? 0 : (current - 1) * perPage + 1,
    to: Math.min(total, current * perPage),
    prev: current > 1 ? link(current - 1) : null,
    next: current < pages ? link(current + 1) : null,
    links: window.map((p) => ({ page: p, href: link(p), current: p === current })),
    offset: (current - 1) * perPage,
    perPage,
  };
}

import type { ProductFilter } from './repo';

/** Подстрока без учёта регистра в title и summary (тот же смысл, что ilike в SupabaseRepo). */
export const matchesQuery = (p: { title: string; summary: string }, q: string): boolean => {
  const n = q.toLowerCase();
  return p.title.toLowerCase().includes(n) || p.summary.toLowerCase().includes(n);
};

export const matchesFilter = (
  p: { sectionId: string | null; title: string; summary: string; format: string; price: number },
  f: ProductFilter,
): boolean =>
  (f.sectionId === undefined || p.sectionId === f.sectionId) &&
  (!f.q || matchesQuery(p, f.q)) &&
  (f.format === undefined || p.format === f.format) &&
  (f.minPrice === undefined || p.price >= f.minPrice) &&
  (f.maxPrice === undefined || p.price <= f.maxPrice);

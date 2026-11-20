import type { AuthorProfile, Product } from '../shared/types';

/** До какого момента автор активен (триал или оплата). 0, если ни того ни другого. */
export function activeUntil(a: AuthorProfile): number {
  return Math.max(a.trialUntil ?? 0, a.paidUntil ?? 0);
}

/**
 * Виден ли товар в каталоге. Тот же предикат живёт в SupabaseRepo (SQL) — менять синхронно.
 * Товар владельца (authorId null) виден, пока опубликован; товар автора — пока активен срок (строго больше now).
 */
export function isVisible(p: Product, author: AuthorProfile | null, now: number): boolean {
  if (p.status !== 'published') return false;
  if (p.authorId === null) return true;
  return author !== null && activeUntil(author) > now;
}

import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { json, UUID } from '../http';
import type { AuthorProfile, Me } from '../../shared/types';
import type { AuthorRow } from '../repo';

const SOURCE = /^r_([a-z0-9_]{2,32})$/;

/** `r_<код>` → источник; иначе null. */
export function sourceOf(startParam?: string): string | null {
  return startParam?.match(SOURCE)?.[1] ?? null;
}

/** `p_<uuid>` → товар; иначе null. */
export function startProductOf(startParam?: string): string | null {
  if (!startParam?.startsWith('p_')) return null;
  const id = startParam.slice(2);
  return UUID.test(id) ? id : null;
}

/** Серверная строка автора → профиль без служебных курсоров. */
export const toAuthorProfile = (row: AuthorRow): AuthorProfile => ({
  userId: row.userId,
  displayName: row.displayName,
  avatarUrl: row.avatarUrl,
  contactUrl: row.contactUrl,
  trialUntil: row.trialUntil,
  paidUntil: row.paidUntil,
});

export async function me(ctx: Ctx, deps: Deps): Promise<Response> {
  const row = await deps.repo.getAuthor(ctx.user.id);
  const author = row && toAuthorProfile(row);
  const body: Me = {
    id: ctx.user.id,
    name: ctx.user.name,
    isAdmin: ctx.isAdmin,
    author,
    startProduct: startProductOf(ctx.startParam),
  };
  return json(200, body);
}

import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { json, UUID } from '../http';
import type { Me } from '../../shared/types';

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

export async function me(ctx: Ctx, deps: Deps): Promise<Response> {
  const row = await deps.repo.getAuthor(ctx.user.id);
  const author = row && {
    userId: row.userId,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    contactUrl: row.contactUrl,
    trialUntil: row.trialUntil,
    paidUntil: row.paidUntil,
  };
  const body: Me = {
    id: ctx.user.id,
    name: ctx.user.name,
    isAdmin: ctx.isAdmin,
    author,
    startProduct: startProductOf(ctx.startParam),
  };
  return json(200, body);
}

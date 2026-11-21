import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { deliverAndAlert } from '../delivery';
import { HttpError, json, UUID } from '../http';
import { authorNamesOf, toCard } from './catalog';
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
    appLink: deps.appLink,
  };
  return json(200, body);
}

/** GET /api/purchases — купленное, новое первым. Товары берём по id (не из каталога): скрытый после покупки всё равно показываем. */
export async function purchases(ctx: Ctx, deps: Deps): Promise<Response> {
  const list = await deps.repo.listPurchases(ctx.user.id);
  const rows = new Map((await deps.repo.getProducts(list.map((p) => p.refId))).map((r) => [r.id, r]));
  const names = await authorNamesOf(deps, [...rows.values()]);
  const items = [];
  for (const p of list) {
    const row = rows.get(p.refId);
    if (!row) continue;
    items.push({ product: toCard(row, new Set(), names), paidAt: p.paidAt as number, delivered: p.deliveredAt !== null });
  }
  return json(200, items);
}

/** POST /api/purchases/:productId/resend → { delivered } */
export async function resend(ctx: Ctx, deps: Deps, productId: string): Promise<Response> {
  const payment = UUID.test(productId) ? await deps.repo.paidPurchase(ctx.user.id, productId) : null;
  if (!payment) throw new HttpError(404, 'Покупка не найдена');
  return json(200, { delivered: (await deliverAndAlert(deps, payment)) === 'delivered' });
}

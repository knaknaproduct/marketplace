import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, HttpError, json, str, UUID } from '../http';
import type { ProductRow } from '../repo';
import { isVisible } from '../visibility';
import { authorNamesOf, toCard, topIdsOf } from './catalog';

const notFound = () => new HttpError(404, 'Товар не найден');

/** Товар, если он существует и виден в каталоге; иначе null. */
async function visibleProduct(deps: Deps, id: string, now: number): Promise<ProductRow | null> {
  const row = await deps.repo.getProduct(id);
  if (!row) return null;
  const author = row.authorId === null ? null : await deps.repo.getAuthor(row.authorId);
  return isVisible(row, author, now) ? row : null;
}

export async function favorites(ctx: Ctx, deps: Deps): Promise<Response> {
  const [list, promos] = await Promise.all([deps.repo.listFavorites(ctx.user.id, ctx.now), deps.repo.activePromotions(ctx.now)]);
  const topIds = topIdsOf(promos);
  const names = await authorNamesOf(deps, list);
  return json(200, list.map((p) => toCard(p, topIds, names)));
}

export async function setFavorite(ctx: Ctx, deps: Deps, id: string, on: boolean): Promise<Response> {
  if (!UUID.test(id)) throw notFound();
  if (on) {
    if (!(await visibleProduct(deps, id, ctx.now))) throw notFound();
    const already = await deps.repo.isFavorite(ctx.user.id, id);
    await deps.repo.setFavorite(ctx.user.id, id, true);
    if (!already) {
      try {
        await deps.repo.addEvent(id, ctx.user.id, 'favorite', ctx.now);
      } catch (e) {
        console.error('addEvent favorite failed', e); // статистика не должна ронять запрос
      }
    }
  } else {
    // Снять можно любое существующее избранное, даже скрытого товара.
    if (!(await deps.repo.getProduct(id))) throw notFound();
    await deps.repo.setFavorite(ctx.user.id, id, false);
  }
  return json(204);
}

export async function addEvent(ctx: Ctx, deps: Deps, b: Record<string, unknown>): Promise<Response> {
  const { productId, type } = b;
  if (typeof productId !== 'string' || !UUID.test(productId)) throw bad('productId: ожидается uuid');
  if (type !== 'buy_click' && type !== 'share') throw bad('type: buy_click или share');
  if (!(await visibleProduct(deps, productId, ctx.now))) throw notFound();
  await deps.repo.addEvent(productId, ctx.user.id, type, ctx.now);
  return json(204);
}

export async function addReport(ctx: Ctx, deps: Deps, b: Record<string, unknown>): Promise<Response> {
  const { productId } = b;
  if (typeof productId !== 'string' || !UUID.test(productId)) throw bad('productId: ожидается uuid');
  const reason = str(b.reason, 'reason', 3, 500);
  // Жалоба на уже скрытый товар допустима — достаточно, что он существует.
  const product = await deps.repo.getProduct(productId);
  if (!product) throw notFound();
  const report = await deps.repo.addReport({ productId, userId: ctx.user.id, reason, at: ctx.now });
  // Кнопки в админку нет: админ-интерфейса пока не существует.
  for (const adminId of deps.adminIds) {
    try {
      const r = await deps.bot.sendMessage(adminId, `Жалоба на «${product.title}»: ${reason}`);
      if (r === 'blocked') console.error(`report notify: admin ${adminId} blocked the bot`);
    } catch (e) {
      console.error(`report notify failed for admin ${adminId}`, e);
    }
  }
  return json(201, { id: report.id });
}

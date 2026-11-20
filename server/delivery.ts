// Выдача файлов купленного товара ботом.
import type { Payment } from '../shared/types';
import type { Deps } from './deps';

export type DeliveryResult = 'delivered' | 'blocked' | 'no_files';

/**
 * Отправляет файлы товара покупателю. Берёт товар напрямую (getProduct), а не из каталога:
 * скрытый или заблокированный товар всё равно выдаётся — человек заплатил.
 * 'delivered' → delivered_at проставлен; 'blocked' → delivered_at остаётся null, у пользователя флаг botBlocked;
 * 'no_files' (товар удалён или без файлов) → ничего не помечается.
 */
export async function deliverPurchase(deps: Deps, p: Payment): Promise<DeliveryResult> {
  const product = await deps.repo.getProduct(p.refId);
  if (!product || product.fileIds.length === 0) return 'no_files';
  const r = await deps.bot.sendFiles(p.userId, product.fileIds, `Спасибо за покупку «${product.title}»! Ваши файлы:`);
  if (r === 'blocked') {
    await deps.repo.setBotBlocked(p.userId, true);
    return 'blocked';
  }
  await deps.repo.setDelivered(p.id, deps.now());
  return 'delivered';
}

/** Оплачено, а выдавать нечего: сообщаем админам, чтобы выдали вручную или вернули деньги. */
export async function alertNoFiles(deps: Deps, p: Payment): Promise<void> {
  const product = await deps.repo.getProduct(p.refId);
  const text = `Оплачен товар без файлов: «${product?.title ?? p.refId}», платёж ${p.id}`;
  console.error(text);
  for (const admin of deps.adminIds) {
    try {
      await deps.bot.sendMessage(admin, text);
    } catch (e) {
      console.error(`alertNoFiles: admin ${admin} not notified`, e);
    }
  }
}

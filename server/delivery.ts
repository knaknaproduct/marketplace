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
  // Оплата на сайте без привязки: слать некому, привязка выдаст файлы сама.
  if (p.userId === null) throw new Error(`выдача: у платежа ${p.id} нет пользователя`);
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

const ALERT_MAX = 4000;

/** Сообщение всем админам (и в лог); сбой одного админа не мешает остальным. */
export async function alertAdmins(deps: Deps, text: string): Promise<void> {
  console.error(text);
  if (text.length > ALERT_MAX) text = text.slice(0, ALERT_MAX - 1) + '…'; // лимит Telegram — 4096
  for (const admin of deps.adminIds) {
    try {
      await deps.bot.sendMessage(admin, text);
    } catch (e) {
      console.error(`alertAdmins: admin ${admin} not notified`, e);
    }
  }
}

const titleOf = async (deps: Deps, p: Payment) => (await deps.repo.getProduct(p.refId))?.title ?? p.refId;

/** Оплачено, а выдавать нечего: сообщаем админам, чтобы выдали вручную или вернули деньги. */
export async function alertNoFiles(deps: Deps, p: Payment): Promise<void> {
  await alertAdmins(deps, `Оплачен товар без файлов: «${await titleOf(deps, p)}», платёж ${p.id}`);
}

/**
 * deliverPurchase, который не бросает: сбой Telegram или пустой товар → алерт админам.
 * 'error' — выдача не удалась (покупатель файлов не получил).
 */
export async function deliverAndAlert(deps: Deps, p: Payment): Promise<DeliveryResult | 'error'> {
  try {
    const r = await deliverPurchase(deps, p);
    if (r === 'no_files') await alertNoFiles(deps, p);
    return r;
  } catch (e) {
    try {
      await alertAdmins(deps, `Оплачено, выдача не удалась: «${await titleOf(deps, p)}», платёж ${p.id}: ${(e as Error).message}`);
    } catch (e2) {
      console.error('deliverAndAlert: alert failed', e2);
    }
    return 'error';
  }
}

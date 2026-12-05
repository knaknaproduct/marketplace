import type { Payment } from '../../shared/types';
import type { Deps } from '../deps';
import { claimCode } from '../links';
import { paymentLink } from '../prodamus';
import type { ProductRow } from '../repo';

export const PENDING_REUSE_SEC = 3600;

/**
 * Подписанная ссылка на оплату платежа. Для покупки с заданным siteUrl покупателя вернут на /paid?c=<код привязки>,
 * а при отказе — на returnPath сайта.
 */
export async function paymentUrl(deps: Deps, payment: Payment, title: string, returnPath?: string): Promise<string> {
  // /paid отвечает только за покупки: подписка, продвижение и услуга возвращаются на обычную страницу Prodamus.
  const site = payment.kind === 'purchase' ? deps.siteUrl : null;
  return paymentLink(deps.prodamus, {
    orderId: payment.id,
    title,
    price: payment.amount,
    ...(site && { urlSuccess: `${site}/paid?c=${await claimCode(deps.linkSecret, payment.id)}` }),
    ...(site && returnPath && { urlReturn: `${site}${returnPath}` }),
  });
}

/** Создаёт pending-платёж и ссылку на оплату; её order_id вернётся в вебхуке как order_num. userId null — оплата на сайте без Telegram. */
export async function createPayment(
  deps: Deps,
  userId: number | null,
  kind: Payment['kind'],
  refId: string,
  amount: number,
  title: string,
  returnPath?: string,
): Promise<{ payment: Payment; url: string }> {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`createPayment: bad amount ${amount}`);
  const payment: Payment = {
    id: crypto.randomUUID(), userId, kind, refId, amount, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null,
  };
  await deps.repo.createPayment(payment);
  return { payment, url: await paymentUrl(deps, payment, title, returnPath) };
}

/**
 * Общий шаг покупки своего товара (приложение и сайт): уже куплено — bought; иначе ссылка на оплату.
 * Повторное нажатие не плодит pending-строки: отдаём новую подписанную ссылку на тот же платёж, если цена не менялась.
 * userId null (сайт без метки): купленное и pending не ищем, платёж каждый раз новый.
 */
export async function startPurchase(
  deps: Deps,
  userId: number | null,
  product: ProductRow,
  now: number,
  returnPath?: string,
): Promise<{ bought: Payment } | { url: string }> {
  if (userId !== null) {
    const bought = await deps.repo.paidPurchase(userId, product.id);
    if (bought) return { bought };
    const pending = await deps.repo.pendingPurchase(userId, product.id, now - PENDING_REUSE_SEC);
    if (pending && pending.amount === product.price) return { url: await paymentUrl(deps, pending, product.title, returnPath) };
  }
  return { url: (await createPayment(deps, userId, 'purchase', product.id, product.price, product.title, returnPath)).url };
}

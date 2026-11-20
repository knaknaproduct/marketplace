import type { Payment } from '../../shared/types';
import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { HttpError, json, UUID } from '../http';
import { paymentLink } from '../prodamus';
import { isVisible } from '../visibility';

const PENDING_REUSE_SEC = 3600;

/** Создаёт pending-платёж и ссылку на оплату; её order_id вернётся в вебхуке как order_num. */
export async function createPayment(
  deps: Deps,
  userId: number,
  kind: Payment['kind'],
  refId: string,
  amount: number,
  title: string,
): Promise<{ payment: Payment; url: string }> {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`createPayment: bad amount ${amount}`);
  const payment: Payment = {
    id: crypto.randomUUID(), userId, kind, refId, amount, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null,
  };
  await deps.repo.createPayment(payment);
  return { payment, url: await paymentLink(deps.prodamus, { orderId: payment.id, title, price: amount }) };
}

/** POST /api/author/subscription → { url } — оплата продления подписки автора (цена и срок из tariffs.sub). */
export async function subscribe(ctx: Ctx, deps: Deps): Promise<Response> {
  const tariff = await deps.repo.getTariff('sub');
  if (!tariff || tariff.price <= 0 || tariff.days <= 0) {
    console.error('subscribe: тариф sub не настроен', tariff);
    throw new HttpError(500, 'Подписка временно недоступна');
  }
  const { url } = await createPayment(deps, ctx.user.id, 'subscription', String(ctx.user.id), tariff.price, tariff.title);
  return json(200, { url });
}

/** POST /api/products/:id/buy → { url } — ссылка на оплату собственного товара. */
export async function buy(ctx: Ctx, deps: Deps, productId: string): Promise<Response> {
  if (!UUID.test(productId)) throw new HttpError(404, 'Не найдено');
  const product = await deps.repo.getProduct(productId);
  const author = product?.authorId == null ? null : await deps.repo.getAuthor(product.authorId);
  if (!product || !isVisible(product, author, ctx.now)) throw new HttpError(404, 'Не найдено');
  if (product.kind !== 'own') throw new HttpError(400, 'Этот товар покупается у автора');
  if (product.price <= 0) throw new HttpError(400, 'Бесплатный товар — напишите нам');
  if (await deps.repo.paidPurchase(ctx.user.id, productId)) throw new HttpError(409, 'Уже куплено');

  // Повторное нажатие не плодит pending-строки: отдаём новую подписанную ссылку на тот же платёж.
  const pending = await deps.repo.pendingPurchase(ctx.user.id, productId, ctx.now - PENDING_REUSE_SEC);
  if (pending && pending.amount === product.price) {
    const url = await paymentLink(deps.prodamus, { orderId: pending.id, title: product.title, price: pending.amount });
    return json(200, { url });
  }
  const { url } = await createPayment(deps, ctx.user.id, 'purchase', productId, product.price, product.title);
  return json(200, { url });
}

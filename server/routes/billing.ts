import type { Payment } from '../../shared/types';
import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { HttpError, json, UUID } from '../http';
import { claimCode } from '../links';
import { paymentLink } from '../prodamus';
import type { ProductRow } from '../repo';
import { isSellable } from '../sellable';
import { isVisible } from '../visibility';
import { freeFrom } from '../promotions';
import type { Promotion } from '../../shared/types';

const PROMO_TYPES: Promotion['type'][] = ['top', 'banner', 'mailing'];

/** Свой и видимый сейчас товар, иначе 400. */
async function ownVisibleProduct(ctx: Ctx, deps: Deps, productId: unknown) {
  if (typeof productId !== 'string' || !UUID.test(productId)) throw new HttpError(400, 'productId: нужен id товара');
  const product = await deps.repo.getProduct(productId);
  if (!product || product.authorId !== ctx.user.id) throw new HttpError(400, 'Продвигать можно только свой товар');
  const author = await deps.repo.getAuthor(ctx.user.id);
  if (!isVisible(product, author, ctx.now)) throw new HttpError(400, 'Товар сейчас не виден в каталоге');
  return product;
}

/** GET /api/author/promotions/offer?productId= → условия и ближайшая свободная дата по каждому виду. */
export async function promotionOffer(ctx: Ctx, deps: Deps, params: URLSearchParams): Promise<Response> {
  const product = await ownVisibleProduct(ctx, deps, params.get('productId'));
  const out = [];
  for (const type of PROMO_TYPES) {
    const t = await deps.repo.getTariff(type);
    if (!t) continue;
    if (type !== 'mailing' && t.slots !== null && t.slots < 1) continue; // мест нет вовсе — вид не предлагаем
    out.push({ type, title: t.title, price: t.price, days: t.days, freeFrom: await freeFrom(deps, type, product.sectionId, t.days, ctx.now) });
  }
  return json(200, out);
}

/** POST /api/author/promotions { productId, type } → { url }; окно ставится при оплате. */
export async function buyPromotion(ctx: Ctx, deps: Deps, b: Record<string, unknown>): Promise<Response> {
  const type = PROMO_TYPES.find((x) => x === b.type);
  if (!type) throw new HttpError(400, 'type: top, banner или mailing');
  const product = await ownVisibleProduct(ctx, deps, b.productId);
  const tariff = await deps.repo.getTariff(type);
  if (!tariff || tariff.price <= 0 || (type !== 'mailing' && tariff.days <= 0)) {
    console.error('buyPromotion: тариф не настроен', type, tariff);
    throw new HttpError(500, 'Продвижение временно недоступно');
  }
  if (type !== 'mailing' && tariff.slots !== null && tariff.slots < 1) throw new HttpError(400, 'Нет свободных мест для этого продвижения');
  const promotionId = crypto.randomUUID();
  const { payment, url } = await createPayment(deps, ctx.user.id, 'promotion', promotionId, tariff.price, `${tariff.title}: ${product.title}`);
  await deps.repo.createPromotion({ id: promotionId, productId: product.id, type, startsAt: null, endsAt: null, paymentId: payment.id });
  return json(200, { url });
}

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

/** POST /api/products/:id/buy → { url } — ссылка на оплату собственного товара. */
export async function buy(ctx: Ctx, deps: Deps, productId: string): Promise<Response> {
  if (!UUID.test(productId)) throw new HttpError(404, 'Не найдено');
  const product = await deps.repo.getProduct(productId);
  const author = product?.authorId == null ? null : await deps.repo.getAuthor(product.authorId);
  if (!product || !isVisible(product, author, ctx.now)) throw new HttpError(404, 'Не найдено');
  if (!isSellable(product)) {
    if (product.kind !== 'own') throw new HttpError(400, 'Этот товар покупается у автора');
    if (product.price <= 0) throw new HttpError(400, 'Бесплатный товар — напишите нам');
    throw new HttpError(400, 'Для публикации своего товара нужны файлы');
  }
  const r = await startPurchase(deps, ctx.user.id, product, ctx.now);
  if ('bought' in r) throw new HttpError(409, 'Уже куплено');
  return json(200, { url: r.url });
}

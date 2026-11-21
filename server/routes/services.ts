import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, json, str, UUID } from '../http';
import type { Order } from '../../shared/types';
import { createPayment } from './billing';

/** GET /api/services → активные услуги. */
export async function listServices(deps: Deps): Promise<Response> {
  return json(200, await deps.repo.listServices(true));
}

/** POST /api/author/orders { serviceId, comment ≤2000 } → { url }; заказ pending_payment, платёж refId = id заказа. */
export async function orderService(ctx: Ctx, deps: Deps, b: Record<string, unknown>): Promise<Response> {
  if (typeof b.serviceId !== 'string' || !UUID.test(b.serviceId)) throw bad('serviceId: нужен id услуги');
  const comment = b.comment === undefined ? '' : str(b.comment, 'comment', 0, 2000);
  const service = await deps.repo.getService(b.serviceId);
  if (!service || !service.active) throw bad('Услуга недоступна');
  if (!Number.isInteger(service.price) || service.price <= 0) throw bad('У услуги не задана цена');
  const order: Order = {
    id: crypto.randomUUID(), authorId: ctx.user.id, serviceId: service.id, comment, status: 'pending_payment', result: null, createdAt: ctx.now,
  };
  await deps.repo.createOrder(order);
  const { url } = await createPayment(deps, ctx.user.id, 'service', order.id, service.price, service.title);
  return json(200, { url });
}

/** GET /api/author/orders → заказы автора, новые первыми. */
export async function listAuthorOrders(ctx: Ctx, deps: Deps): Promise<Response> {
  return json(200, await deps.repo.listOrders(ctx.user.id));
}

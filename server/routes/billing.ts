import type { Payment } from '../../shared/types';
import type { Deps } from '../deps';
import { paymentLink } from '../prodamus';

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

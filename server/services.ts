// Платные услуги: обработчик оплаты заказа.
import type { Payment } from '../shared/types';
import type { Deps } from './deps';
import { UUID } from './http';

/** Оплата услуги: заказ → paid, админам — «Новый заказ» с кнопкой на автора. Заказа нет → бросает (applyPaid алертит). */
export async function serviceHandler(deps: Deps, p: Payment): Promise<void> {
  const order = UUID.test(p.refId) ? await deps.repo.getOrder(p.refId) : null;
  if (!order) throw new Error(`service: заказа ${p.refId} нет (платёж ${p.id})`);
  if (order.status !== 'pending_payment') return; // повтор: уже обработан
  await deps.repo.updateOrder(order.id, { status: 'paid' });

  const [service, user] = await Promise.all([deps.repo.getService(order.serviceId), deps.repo.getUser(order.authorId)]);
  const title = service?.title ?? order.serviceId;
  const name = user?.name || String(order.authorId);
  const url = user?.username ? `https://t.me/${user.username}` : `tg://user?id=${order.authorId}`;
  const text = `Новый заказ: ${title} от ${name}\n${order.comment}`;
  for (const admin of deps.adminIds) {
    try {
      await deps.bot.sendMessage(admin, text, { text: 'Написать автору', url, kind: 'url' });
    } catch (e) {
      console.error(`service: админ ${admin} не уведомлён о заказе ${order.id}`, e);
    }
  }
}

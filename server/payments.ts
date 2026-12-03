// Единственное место побочных эффектов оплаты.
import type { Payment } from '../shared/types';
import type { Deps } from './deps';
import { alertAdmins, deliverAndAlert } from './delivery';
import { formatDateMsk } from './dates';
import { UUID } from './http';
import { promotionHandler } from './promotions';
import { serviceHandler } from './services';


/** Платёж с известным пользователем: обработчики вида работают только с такими. */
export type BoundPayment = Payment & { userId: number };

export type PaymentHandler = (deps: Deps, p: BoundPayment) => Promise<void>;

/** Реестр обработчиков по виду платежа; purchase — здесь, остальные подставляют Task 9–11. */
export const handlers: Record<Payment['kind'], PaymentHandler> = {
  purchase: async (deps, p) => {
    // Вторая оплата того же товара тем же человеком (старая ссылка + новая): деньги взяты дважды.
    const dup = (await deps.repo.listPurchases(p.userId)).find((x) => x.refId === p.refId && x.id !== p.id);
    if (dup) {
      await alertAdmins(deps, `Повторная оплата товара ${p.refId}, нужен возврат: платёж ${p.id} (уже оплачен ${dup.id}), пользователь ${p.userId}`);
      // Первая оплата могла остаться без выдачи (бот был закрыт): выдаём по ней, иначе человек не получит файлов.
      if (dup.deliveredAt === null) await deliverAndAlert(deps, dup);
      try {
        const r = await deps.bot.sendMessage(p.userId, 'Этот товар оплачен дважды. Мы видим вторую оплату и свяжемся с вами.');
        if (r === 'blocked') console.error(`purchase: покупатель ${p.userId} заблокировал бота, о второй оплате не уведомлён`);
      } catch (e) {
        console.error(`purchase: покупатель ${p.userId} не уведомлён о второй оплате`, e);
      }
      return;
    }
    await deliverAndAlert(deps, p);
  },
  subscription: async (deps, p) => {
    const userId = Number(p.refId);
    const tariff = await deps.repo.getTariff('sub');
    if (!tariff || tariff.days <= 0) throw new Error(`subscription: тариф sub не настроен (платёж ${p.id})`);
    const until = Number.isSafeInteger(userId) ? await deps.repo.extendAuthorPaid(userId, tariff.days, deps.now()) : null;
    if (until === null) {
      await alertAdmins(deps, `Оплачена подписка, но автора нет: платёж ${p.id}, пользователь ${p.refId}, нужен возврат или ручное создание автора`);
      return;
    }
    try {
      await deps.bot.sendMessage(userId, `Подписка активна до ${formatDateMsk(until)}`);
    } catch (e) {
      console.error(`subscription: автор ${userId} не уведомлён`, e);
    }
  },
  promotion: promotionHandler,
  service: serviceHandler,
};

/**
 * pending → paid одним атомарным шагом, затем обработчик вида. Повтор вебхука → 'duplicate', обработчик не зовётся.
 * Упавший обработчик не откатывает оплату (деньги уже учтены): ошибка в лог, результат 'applied'.
 * emailHash — отпечаток почты покупателя (по нему потом находят его покупки); самой почты не храним.
 */
export async function applyPaid(
  deps: Deps,
  paymentId: string,
  prodamusId: string,
  now: number,
  emailHash: string | null = null,
): Promise<'applied' | 'duplicate' | 'unknown'> {
  if (!UUID.test(paymentId)) return 'unknown'; // не наш номер заказа; в uuid-колонку такое слать нельзя
  const paid = await deps.repo.markPaid(paymentId, prodamusId, now, emailHash);
  if (!paid) return (await deps.repo.getPayment(paymentId)) ? 'duplicate' : 'unknown';
  // Оплата на сайте без пользователя: обработчики ждут привязки (её делает отдельный шаг), здесь только учёт.
  if (paid.userId === null) return 'applied';
  await runHandler(deps, { ...paid, userId: paid.userId });
  return 'applied';
}

/** Обработчик вида платежа; сбой не бросает: платёж уже paid, повтор вебхука даст 'duplicate' — без алерта сбой никто не увидит. */
export async function runHandler(deps: Deps, p: BoundPayment): Promise<void> {
  try {
    await handlers[p.kind](deps, p);
  } catch (e) {
    await alertAdmins(
      deps,
      `Оплачено, обработка не удалась: ${p.kind}, платёж ${p.id}, пользователь ${p.userId}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

// Единственное место побочных эффектов оплаты.
import type { Payment } from '../shared/types';
import type { Deps } from './deps';
import { alertNoFiles, deliverPurchase } from './delivery';
import { UUID } from './http';

export type PaymentHandler = (deps: Deps, p: Payment) => Promise<void>;

/** Реестр обработчиков по виду платежа; purchase — здесь, остальные подставляют Task 9–11. */
export const handlers: Record<Payment['kind'], PaymentHandler> = {
  purchase: async (deps, p) => {
    if ((await deliverPurchase(deps, p)) === 'no_files') await alertNoFiles(deps, p);
  },
  subscription: async () => {},
  promotion: async () => {},
  service: async () => {},
};

/**
 * pending → paid одним атомарным шагом, затем обработчик вида. Повтор вебхука → 'duplicate', обработчик не зовётся.
 * Упавший обработчик не откатывает оплату (деньги уже учтены): ошибка в лог, результат 'applied'.
 */
export async function applyPaid(
  deps: Deps,
  paymentId: string,
  prodamusId: string,
  now: number,
): Promise<'applied' | 'duplicate' | 'unknown'> {
  if (!UUID.test(paymentId)) return 'unknown'; // не наш номер заказа; в uuid-колонку такое слать нельзя
  const paid = await deps.repo.markPaid(paymentId, prodamusId, now);
  if (!paid) return (await deps.repo.getPayment(paymentId)) ? 'duplicate' : 'unknown';
  try {
    await handlers[paid.kind](deps, paid);
  } catch (e) {
    console.error(`payment ${paid.id} (${paid.kind}) paid, but handler failed`, e);
  }
  return 'applied';
}

// Привязка оплаченной на сайте покупки к Telegram по ссылке t.me/<бот>?start=c_…
import type { Deps } from './deps';
import { deliverAndAlert } from './delivery';
import { parseClaim } from './links';
import { runHandler } from './payments';

const WAIT = 'Ждём подтверждения оплаты. Файлы придут сюда, обычно это занимает пару минут.';
const TAKEN = 'Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.';
const BAD = 'Ссылка не подошла. Откройте её ещё раз из письма о покупке.';

/**
 * Привязывает платёж из кода к человеку и выдаёт файлы. Всё общение с человеком — здесь, сбой отправки не бросает.
 * Файлы выдаёт ровно одна из двух веток: applyPaid (платёж оплачен уже после привязки) или эта
 * (привязка после оплаты): обе меняют одну строку платежа, поэтому одну и ту же покупку выдаст только одна.
 */
export async function claim(deps: Deps, userId: number, code: string): Promise<void> {
  const say = async (text: string) => {
    try {
      await deps.bot.sendMessage(userId, text);
    } catch (e) {
      console.error(`claim: сообщение пользователю ${userId} не отправлено`, e);
    }
  };
  if (!deps.linkSecret) {
    console.error('claim: LINK_SECRET пуст, привязка невозможна');
    return say(BAD);
  }
  const paymentId = await parseClaim(deps.linkSecret, code);
  const found = paymentId ? await deps.repo.getPayment(paymentId) : null;
  // Не покупку (подписку, продвижение) привязывать нельзя: ссылка для неё не выдавалась.
  if (!paymentId || !found || found.kind !== 'purchase') return say(BAD);

  const r = await deps.repo.claimPayment(paymentId, userId);
  if (!r) return say(BAD);
  if (r.result === 'taken') return say(TAKEN);
  const p = r.payment;
  if (p.status !== 'paid') return say(WAIT); // файлы придут из applyPaid, когда оплата дойдёт
  if (r.result === 'own') {
    await deliverAndAlert(deps, p); // повторная ссылка своим: файлы ещё раз
    return;
  }
  await runHandler(deps, { ...p, userId });
}

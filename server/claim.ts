// Привязка оплаченной на сайте покупки к Telegram по ссылке t.me/<бот>?start=c_…
import type { Deps } from './deps';
import { deliverAndAlert } from './delivery';
import { parseClaim } from './links';
import { isStalePending, runHandler } from './payments';

const WAIT = 'Ждём подтверждения оплаты. Файлы придут сюда, обычно это занимает пару минут.';
const STALE = 'Оплата пока не подтвердилась. Если деньги списались, напишите в поддержку, мы проверим.';
const TAKEN = 'Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.';
const CHECK = 'Не получилось проверить покупку. Откройте ссылку ещё раз через минуту.';
const FAIL = 'Оплата прошла, но файлы отправить не получилось. Мы уже знаем об этом и пришлём их вам.';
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
  let r: Awaited<ReturnType<Deps['repo']['claimPayment']>>;
  try {
    const found = paymentId ? await deps.repo.getPayment(paymentId) : null;
    // Не покупку (подписку, продвижение) привязывать нельзя: ссылка для неё не выдавалась.
    if (!paymentId || !found || found.kind !== 'purchase') return say(BAD);
    r = await deps.repo.claimPayment(paymentId, userId);
  } catch (e) {
    console.error('claim: база недоступна', e);
    return say(CHECK);
  }
  if (!r) return say(BAD);
  if (r.result === 'taken') return say(TAKEN);
  const p = r.payment;
  // Файлы придут из applyPaid, когда оплата дойдёт; если она не доходит давно — говорим честно, а не «ждём» вечно.
  if (p.status !== 'paid') return say((await isStalePending(deps, p)) ? STALE : WAIT);
  if (r.result === 'own') {
    // повторная ссылка своим: файлы ещё раз
    if ((await deliverAndAlert(deps, p)) !== 'delivered') await say(FAIL);
    return;
  }
  await runHandler(deps, { ...p, userId });
  // Обработчик сам не сообщает исход: смотрим, есть ли у человека выданная покупка этого товара (админам алерт уже ушёл).
  try {
    const got = (await deps.repo.listPurchases(userId)).some((x) => x.refId === p.refId && x.deliveredAt !== null);
    if (!got) await say(FAIL);
  } catch (e) {
    console.error('claim: исход выдачи не проверен', e);
  }
}

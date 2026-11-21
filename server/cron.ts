// Крон: напоминания и истечения подписки, рассылка о скидках, массовые рассылки.
//
// Бюджет запуска: ≤ 25 сообщений и ≤ 50 подзапросов суммарно (DB + Telegram; лимит Workers).
// Чтений — по одному на категорию (плюс по одному на товар/рассылку), отметки и курсоры пишутся пакетом в конце.
// Порядок расходования сообщений: напоминания → истечения → скидки → рассылки.
import type { Deps } from './deps';
import type { Button } from './bot';
import type { AuthorNoticeMark } from './repo';
import { formatDateMsk } from './dates';
import { DAY } from './slots';
import { activeUntil } from './visibility';

export type CronResult = { reminded: number; expired: number; discounts: number; broadcast: number };

export const CRON_MESSAGE_BUDGET = 25;
const REMIND_WINDOW = 3 * DAY;
/** Сколько товаров со скидкой / рассылок смотрим за запуск: каждый стоит запроса получателей. */
const MAX_PRODUCTS = 5;
const MAX_BROADCASTS = 3;
/** Подряд столько ошибок отправки — считаем, что Telegram недоступен, и останавливаем запуск. */
const MAX_CONSECUTIVE_ERRORS = 3;
/** Аренда от параллельных запусков (scheduled + POST /api/cron); истекает сама, если запуск оборвался. */
const LOCK_TTL = 300;

type Sent = 'ok' | 'blocked' | 'error' | 'halted';

export async function runCron(deps: Deps): Promise<CronResult> {
  const now = deps.now();
  const result: CronResult = { reminded: 0, expired: 0, discounts: 0, broadcast: 0 };
  const lock = await deps.repo.tryCronLock(now, LOCK_TTL);
  if (lock === null) return result; // другой запуск в работе
  let budget = CRON_MESSAGE_BUDGET;
  let errors = 0;
  const blocked = new Set<number>();
  const marks: AuthorNoticeMark[] = [];
  const discountProgress: { productId: string; cursor: number; done: boolean; expectedCursor: number; expectedPrice: number }[] = [];
  const broadcastProgress: { id: string; cursor: number; done: boolean }[] = [];
  const cabinet: Button = { text: 'Открыть кабинет', url: deps.appLink };

  /** Одна отправка: списывает бюджет; 'blocked' запоминается, ошибка не бросает. */
  async function send(chatId: number, text: string, button?: Button): Promise<Sent> {
    if (budget <= 0 || errors >= MAX_CONSECUTIVE_ERRORS) return 'halted';
    budget--;
    try {
      const r = await deps.bot.sendMessage(chatId, text, button);
      errors = 0;
      if (r === 'blocked') blocked.add(chatId);
      return r;
    } catch (e) {
      errors++;
      console.error(`cron: отправка ${chatId} не удалась`, e);
      return 'error';
    }
  }

  /**
   * Рассылает text получателям ids (отсортированы, ids.length ≤ cap+1) начиная после from.
   * Курсор идёт вперёд по успешным и 'blocked'; сбойный получатель, за которым был успех, пропускается.
   * done — список закончился и хвост не сбойный.
   */
  async function pump(ids: number[], from: number, cap: number, text: string): Promise<{ cursor: number; done: boolean; sent: number }> {
    let cursor = from;
    let sent = 0;
    let tailFailed = false;
    let halted = false;
    for (const uid of ids.slice(0, cap)) {
      const r = await send(uid, text);
      if (r === 'halted') {
        halted = true;
        break;
      }
      if (r === 'error') {
        tailFailed = true;
        continue;
      }
      tailFailed = false;
      cursor = uid;
      if (r === 'ok') sent++;
    }
    return { cursor, done: ids.length <= cap && !halted && !tailFailed, sent };
  }

  let failure: unknown;
  try {
    // 1. Напоминания: срок в (now, now+3д], отметка ≠ срока.
    if (budget > 0) {
      for (const a of await deps.repo.authorsToRemind(now, now + REMIND_WINDOW, budget)) {
        const until = activeUntil(a);
        const r = await send(a.userId, `Подписка заканчивается ${formatDateMsk(until)}. Продлите в кабинете автора`, cabinet);
        if (r === 'halted') break;
        if (r === 'error') continue; // не помечаем — повторим в следующий запуск
        marks.push({ userId: a.userId, remindedFor: until });
        if (r === 'ok') result.reminded++;
      }
    }

    // 2. Истечения.
    if (budget > 0) {
      for (const a of await deps.repo.authorsToExpire(now, budget)) {
        const until = activeUntil(a);
        const r = await send(a.userId, 'Подписка закончилась: товары скрыты из каталога, но не удалены. Продлите — и они вернутся', cabinet);
        if (r === 'halted') break;
        if (r === 'error') continue;
        marks.push({ userId: a.userId, expiredNotifiedFor: until });
        if (r === 'ok') result.expired++;
      }
    }

    // 3. Скидки: видимые товары с discountPending; получатели — по курсору discount_cursor.
    if (budget > 0) {
      for (const p of await deps.repo.productsPendingDiscount(now, MAX_PRODUCTS)) {
        if (budget <= 0) break;
        const cap = budget;
        const ids = await deps.repo.favoritersAfter(p.id, p.discountCursor, cap + 1);
        const was = p.oldPrice === null ? '' : ` вместо ${p.oldPrice} ₽`;
        const r = await pump(ids, p.discountCursor, cap, `Скидка на «${p.title}» из вашего избранного: ${p.price} ₽${was}`);
        result.discounts += r.sent;
        discountProgress.push({ productId: p.id, cursor: r.cursor, done: r.done, expectedCursor: p.discountCursor, expectedPrice: p.price });
      }
    }

    // 4. Рассылки: курсор — последний обработанный user.id.
    if (budget > 0) {
      for (const b of await deps.repo.runningBroadcasts(MAX_BROADCASTS)) {
        if (budget <= 0) break;
        const cap = budget;
        const ids = await deps.repo.broadcastRecipients(b.segment, b.cursor, cap + 1);
        const r = await pump(ids, b.cursor, cap, b.text);
        result.broadcast += r.sent;
        broadcastProgress.push({ id: b.id, cursor: r.cursor, done: r.done });
      }
    }
  } catch (e) {
    failure = e;
  }

  // Отметки пишутся пакетом и даже после сбоя: что отправлено — не должно уйти повторно.
  const writes: (() => Promise<void>)[] = [];
  if (marks.length > 0) writes.push(() => deps.repo.markAuthorNotices(marks));
  if (discountProgress.length > 0) writes.push(() => deps.repo.setDiscountProgress(discountProgress));
  for (const b of broadcastProgress) {
    writes.push(() => deps.repo.updateBroadcast(b.id, b.done ? { cursor: b.cursor, status: 'done' } : { cursor: b.cursor }));
  }
  if (blocked.size > 0) writes.push(() => deps.repo.setBotBlockedMany([...blocked]));
  for (const w of writes) {
    try {
      await w();
    } catch (e) {
      console.error('cron: не удалось записать отметки', e);
      failure ??= e;
    }
  }
  try {
    await deps.repo.releaseCronLock(lock);
  } catch (e) {
    console.error('cron: аренда не снята, истечёт по TTL', e);
  }
  if (failure) throw failure;
  return result;
}

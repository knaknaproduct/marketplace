import { claim } from '../claim';
import type { Deps } from '../deps';
import { alertAdmins, deliverAndAlert } from '../delivery';
import { bad, HttpError, json, UUID } from '../http';
import { purchaseLetter } from '../letters';
import { looksLikeEmail } from '../mailer';
import { emailHash } from '../links';
import { applyPaid, type WaitUntil } from '../payments';
import { parseBracketForm, verifyProdamus } from '../prodamus';
import { sourceOf } from './me';
import type { Payment } from '../../shared/types';

const ok = () => new Response('success', { status: 200, headers: { 'content-type': 'text/plain' } });

/** Сумма уведомления ("1000.00") против суммы платежа в рублях; без округления в нашу пользу. */
function sumMatches(sum: unknown, currency: unknown, amount: number): boolean {
  if (currency !== undefined && currency !== 'rub') return false;
  if (typeof sum !== 'string' || !/^\d+(\.\d{1,2})?$/.test(sum)) return false;
  return Math.round(Number(sum) * 100) === amount * 100;
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');
/** Почта для алертов и логов: адрес не отдаём ни в каком виде, кроме первой буквы и домена; не похоже на почту — только «***». */
export function maskEmail(e: string): string {
  const t = e.trim();
  if (!t) return '';
  if (!looksLikeEmail(t)) return '***';
  return `${Array.from(t)[0]}***${t.slice(t.lastIndexOf('@'))}`;
}

/** Телефон для алертов и логов: «***» и последние 4 цифры, только если это похоже на номер (7+ цифр, без букв); иначе «***». */
export function maskPhone(p: string): string {
  const t = p.trim();
  if (!t) return '';
  return /^\+?[\d\s().-]{7,}$/.test(t) ? '***' + t.replace(/\D/g, '').slice(-4) : '***';
}

/** Деньги получены, но не применены: всё, что нужно для ручного разбора/возврата. Админам и в лог (alertAdmins пишет в лог сам). */
async function lost(deps: Deps, reason: string, f: Record<string, unknown>, extra = ''): Promise<void> {
  await alertAdmins(
    deps,
    `prodamus webhook: ${reason}${extra ? ' ' + extra : ''}; order_id=${s(f.order_id)} order_num=${JSON.stringify(s(f.order_num))} ` +
      `sum=${s(f.sum)} currency=${s(f.currency)} email=${maskEmail(s(f.customer_email))} phone=${maskPhone(s(f.customer_phone))}`,
  );
}

/** Письмо с доступом после оплаты. Никогда не бросает: оплата уже учтена, сбой письма — только алерт админам (без адреса). */
async function sendAccessLetter(deps: Deps, payment: Payment, email: string): Promise<void> {
  try {
    // Не прочитался товар — не повод терять письмо: человек заплатил, ссылка в письме важнее названия.
    let title = 'Мини-продукт';
    try {
      title = (await deps.repo.getProduct(payment.refId))?.title ?? title;
    } catch (e) {
      console.error('prodamus webhook: название товара не прочитано, в письме «Мини-продукт»', e instanceof Error ? e.message : e);
    }
    const letter = await purchaseLetter(deps, payment, title);
    await deps.mailer.send(email, letter.subject, letter.text);
  } catch (e) {
    await alertAdmins(deps, `Оплачено, письмо с доступом не отправлено: платёж ${payment.id}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const truthy = (v: unknown) => typeof v === 'string' && v !== '' && v !== '0';

/** POST /api/pay/webhook — уведомление Prodamus (form-urlencoded + заголовок Sign). */
export async function payWebhook(req: Request, deps: Deps, waitUntil?: WaitUntil): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'Метод не поддерживается');
  const fields = parseBracketForm(new URLSearchParams(await req.text()));
  const sign = req.headers.get('sign');
  if (Object.keys(fields).length === 0 || !sign) throw bad('Нет данных или подписи');
  if (!(await verifyProdamus(fields, sign, deps.prodamus.secret))) throw bad('Неверная подпись');

  // Дальше подпись верна: что бы ни случилось, отвечаем 200, чтобы Prodamus не ретраил бесконечно.
  if (fields.payment_status !== 'success') return ok();
  // Пользовательский демо-режим формы подписан боевым ключом — без этой проверки он даёт платный контент даром.
  if (truthy(fields.demo_mode) && !deps.prodamus.allowDemo) {
    await lost(deps, 'demo_mode payment ignored', fields);
    return ok();
  }
  const orderNum = s(fields.order_num);
  const prodamusId = s(fields.order_id);
  const payment = UUID.test(orderNum) ? await deps.repo.getPayment(orderNum) : null;
  // Скидки на стороне payform (промокоды, партнёрка) тоже попадут сюда: сумма меньше платежа — вручную.
  if (payment && !sumMatches(fields.sum, fields.currency, payment.amount)) {
    await lost(deps, 'sum mismatch, not applied', fields, `payment=${payment.id} expected=${payment.amount}`);
    return ok();
  }
  if (!prodamusId) {
    await lost(deps, 'no order_id, not applied', fields);
    return ok();
  }
  const email = s(fields.customer_email).trim();
  const mailable = deps.linkSecret !== '' && looksLikeEmail(email);
  let hash: string | null = null;
  if (mailable) {
    try {
      hash = await emailHash(deps.linkSecret, email);
    } catch (e) {
      console.error('prodamus webhook: отпечаток почты не посчитан', e instanceof Error ? e.message : e); // оплату не останавливаем
    }
  }
  try {
    const r = await applyPaid(deps, orderNum, prodamusId, deps.now(), hash, waitUntil);
    if (r === 'applied' && mailable && payment?.kind === 'purchase') {
      // Почта отвечает до 10 с: после ответа Prodamus, чтобы он не ждал и не ретраил. Статус оплаты уже записан.
      const letter = sendAccessLetter(deps, payment, email);
      if (waitUntil) waitUntil(letter);
      else await letter;
    }
    if (r === 'unknown') await lost(deps, 'unknown order_num', fields);
    if (r === 'duplicate') {
      const cur = await deps.repo.getPayment(orderNum);
      // Тот же заказ оплачен повторно в другом заказе Prodamus (ссылку открыли дважды): деньги взяты дважды.
      if (cur && cur.prodamusId !== prodamusId) {
        await lost(deps, 'DOUBLE PAYMENT, refund needed', fields, `payment=${cur.id} recorded_prodamus_id=${cur.prodamusId}`);
      }
    }
  } catch (e) {
    if ((e as { code?: string }).code !== '23505') throw e;
    await lost(deps, 'prodamus_id already used by another payment', fields);
  }
  return ok();
}

/** Сравнение секретов за постоянное время (по SHA-256, чтобы длина не утекала). */
export async function secretMatches(given: string | null, expected: string): Promise<boolean> {
  if (!expected || given === null) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, expected].map(async (x) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(x)))));
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

type TgMessage = {
  chat?: { id?: number };
  from?: { id?: number; first_name?: string; username?: string };
  text?: string;
  document?: { file_id?: string };
};

async function handleMessage(deps: Deps, m: TgMessage): Promise<void> {
  const from = m.from;
  if (!from || typeof from.id !== 'number') return;
  const start = typeof m.text === 'string' ? /^\/start(?:@\w+)?(?:\s+(.+?))?\s*$/.exec(m.text) : null;
  if (start) {
    const payload = start[1];
    await deps.repo.ensureUser({ id: from.id, name: from.first_name ?? '', username: from.username ?? null, source: sourceOf(payload) });
    await deps.repo.setBotBlocked(from.id, false);
    // Ссылка привязки покупки: вместо приветствия. Досылка прежних покупок не запускается: файлы ушли бы дважды.
    if (payload?.startsWith('c_')) {
      await claim(deps, from.id, payload);
      return;
    }
    const startapp = payload && /^[A-Za-z0-9_-]{1,64}$/.test(payload) ? `?startapp=${payload}` : '';
    try {
      await deps.bot.sendMessage(from.id, 'Добро пожаловать в каталог мини-продуктов!', {
        text: 'Открыть каталог',
        url: deps.appLink + startapp,
      });
    } catch (e) {
      console.error('bot webhook: greeting failed', e);
    }
    // Купил, пока бот был заблокирован → досылаем (не больше 5 за раз — бюджет 50 подзапросов Workers, остальное — следующим /start).
    try {
      for (const p of (await deps.repo.undeliveredPurchases(from.id)).slice(0, 5)) {
        if ((await deliverAndAlert(deps, p)) === 'blocked') break;
      }
    } catch (e) {
      console.error('bot webhook: redelivery failed', e);
    }
    return;
  }
  const fileId = m.document?.file_id;
  if (fileId && deps.adminIds.includes(from.id)) await deps.bot.sendMessage(m.chat?.id ?? from.id, `file_id: ${fileId}`);
}

/** POST /api/bot/webhook — апдейты Telegram. После проверки секрета всегда 200, иначе Telegram будет ретраить. */
export async function botWebhook(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'Метод не поддерживается');
  if (!(await secretMatches(req.headers.get('x-telegram-bot-api-secret-token'), deps.botWebhookSecret))) {
    throw new HttpError(401, 'Нет авторизации');
  }
  try {
    const update = (await req.json()) as { message?: TgMessage };
    if (update?.message) await handleMessage(deps, update.message);
  } catch (e) {
    console.error('bot webhook failed', e);
  }
  return json(200, { ok: true });
}

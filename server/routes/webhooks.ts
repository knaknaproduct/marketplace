import type { Deps } from '../deps';
import { bad, HttpError, UUID } from '../http';
import { applyPaid } from '../payments';
import { parseBracketForm, verifyProdamus } from '../prodamus';

const ok = () => new Response('success', { status: 200, headers: { 'content-type': 'text/plain' } });

/** Сумма уведомления ("1000.00") против суммы платежа в рублях; без округления в нашу пользу. */
function sumMatches(sum: unknown, currency: unknown, amount: number): boolean {
  if (currency !== undefined && currency !== 'rub') return false;
  if (typeof sum !== 'string' || !/^\d+(\.\d{1,2})?$/.test(sum)) return false;
  return Math.round(Number(sum) * 100) === amount * 100;
}

/** POST /api/pay/webhook — уведомление Prodamus (form-urlencoded + заголовок Sign). */
export async function payWebhook(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'Метод не поддерживается');
  const fields = parseBracketForm(new URLSearchParams(await req.text()));
  const sign = req.headers.get('sign');
  if (Object.keys(fields).length === 0 || !sign) throw bad('Нет данных или подписи');
  if (!(await verifyProdamus(fields, sign, deps.prodamus.secret))) throw bad('Неверная подпись');

  // Дальше подпись верна: что бы ни случилось, отвечаем 200, чтобы Prodamus не ретраил бесконечно.
  if (fields.payment_status !== 'success') return ok();
  const orderNum = typeof fields.order_num === 'string' ? fields.order_num : '';
  const prodamusId = typeof fields.order_id === 'string' ? fields.order_id : '';
  const payment = orderNum && UUID.test(orderNum) ? await deps.repo.getPayment(orderNum) : null;
  if (payment && !sumMatches(fields.sum, fields.currency, payment.amount)) {
    console.error(`prodamus webhook: sum mismatch for payment ${payment.id}: paid ${String(fields.sum)} ${String(fields.currency)}, expected ${payment.amount}`);
    return ok();
  }
  if (!prodamusId) {
    console.error(`prodamus webhook: no order_id for payment ${orderNum}`);
    return ok();
  }
  const r = await applyPaid(deps, orderNum, prodamusId, deps.now());
  if (r === 'unknown') console.error(`prodamus webhook: unknown order_num ${JSON.stringify(orderNum)}`);
  return ok();
}

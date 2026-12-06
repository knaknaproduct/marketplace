import type { Payment } from '../../shared/types';
import { FakeBot } from '../helpers';
import { id, prod } from './engagement-setup';
import { ADMIN, marketSetup, postPaid } from './market-setup';

const PROD = id(1);
const PAY = id(100);

const payment = (over: Partial<Payment> = {}): Payment => ({
  id: PAY, userId: 7, kind: 'purchase', refId: PROD, amount: 500, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null, ...over,
});

/** Бот, у которого выдача файлов ждёт, пока тест не откроет ворота. */
class GatedBot extends FakeBot {
  open!: () => void;
  gate = new Promise<void>((r) => (this.open = r));
  async sendFiles(chatId: number, fileIds: string[], caption: string) {
    await this.gate;
    return super.sendFiles(chatId, fileIds, caption);
  }
}

function env(over: Partial<Payment> = {}, bot: FakeBot = new GatedBot()) {
  const s = marketSetup({ bot });
  s.repo.seed({ products: [prod({ id: PROD, title: 'Бюджет' })], payments: [payment(over)] });
  const pending: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void pending.push(p);
  const pay = (fields: Record<string, string> = { customer_email: 'anna@mail.ru' }) =>
    postPaid((r) => s.handle(r, waitUntil), PAY, fields);
  const adminTexts = () => s.bot.calls.flatMap((c) => (c.kind === 'message' && c.chatId === ADMIN ? [c.text] : []));
  return { ...s, pay, pending, adminTexts, bot: s.bot as GatedBot };
}

const tick = () => new Promise<'blocked'>((r) => setTimeout(() => r('blocked'), 20));

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('вебхук Prodamus: выдача и письмо после ответа', () => {
  test('ответ уходит до выдачи файлов и письма; потом файлы и письмо доходят', async () => {
    const e = env();
    const send = e.mailer.send.bind(e.mailer);
    e.mailer.send = async (...a) => { await new Promise((x) => setTimeout(x, 60)); return send(...a); }; // медленная почта
    const res = await Promise.race([e.pay(), tick()]);
    expect(res).not.toBe('blocked'); // ответ получен, хотя выдача ждёт ворот
    expect((res as Response).status).toBe(200);
    expect((await e.repo.getPayment(PAY))?.status).toBe('paid'); // статус записан до ответа
    expect(e.bot.calls.filter((c) => c.kind === 'files')).toEqual([]);
    expect(e.mailer.sent).toEqual([]);
    e.bot.open();
    await Promise.all(e.pending);
    expect(e.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(1);
    expect(e.mailer.sent).toHaveLength(1);
    expect((await e.repo.getPayment(PAY))?.deliveredAt).not.toBeNull();
  });

  test('сбой выдачи в отложенной части: админы узнают, письмо всё равно уходит', async () => {
    const e = env();
    e.bot.sendFiles = async () => { throw new Error('Telegram упал'); };
    expect((await e.pay()).status).toBe(200);
    expect(e.pending.length).toBeGreaterThan(0);
    await Promise.all(e.pending);
    expect(e.adminTexts().join('\n')).toContain('выдача не удалась');
    expect(e.mailer.sent).toHaveLength(1);
  });

  test('сбой письма в отложенной части: алерт админам без адреса', async () => {
    const e = env();
    e.bot.open();
    e.mailer.fail = true;
    expect((await e.pay()).status).toBe(200);
    expect(e.pending.length).toBeGreaterThan(0);
    await Promise.all(e.pending);
    expect(e.adminTexts().join('\n')).toContain('письмо с доступом не отправлено');
    expect(e.adminTexts().join('\n')).not.toContain('anna@');
  });

  test('повтор уведомления: файлы и письмо второй раз не уходят', async () => {
    const e = env();
    e.bot.open();
    await e.pay();
    await Promise.all(e.pending);
    await e.pay();
    await Promise.all(e.pending);
    expect(e.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(1);
    expect(e.mailer.sent).toHaveLength(1);
  });

  test('без waitUntil всё делается до ответа', async () => {
    const e = env({}, new FakeBot());
    const res = await postPaid(e.handle, PAY, { customer_email: 'anna@mail.ru' });
    expect(res.status).toBe(200);
    expect(e.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(1);
    expect(e.mailer.sent).toHaveLength(1);
  });

  test('товар не прочитался: письмо уходит с названием «Мини-продукт», сбой в логе', async () => {
    const e = env({ userId: null }, new FakeBot());
    e.repo.getProduct = async () => { throw new Error('база недоступна'); };
    await postPaid(e.handle, PAY, { customer_email: 'anna@mail.ru' });
    expect(e.mailer.sent).toHaveLength(1);
    expect(e.mailer.sent[0].subject).toBe('Ваша покупка: Мини-продукт');
    expect(vi.mocked(console.error).mock.calls.map((c) => String(c[0])).join('\n')).toContain('название товара');
  });
});

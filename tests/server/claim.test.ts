import { claimCode } from '../../server/links';
import { claim } from '../../server/claim';
import type { Payment } from '../../shared/types';
import { FakeBot } from '../helpers';
import { id, NOW, prod } from './engagement-setup';
import { marketSetup, postPaid } from './market-setup';

const PROD = id(1);
const PAY = id(100);
const WAIT = 'Ждём подтверждения оплаты. Файлы придут сюда, обычно это занимает пару минут.';
const TAKEN = 'Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.';
const STALE = 'Оплата пока не подтвердилась. Если деньги списались, напишите в поддержку, мы проверим.';
const BAD = 'Ссылка не подошла. Откройте её ещё раз из письма о покупке.';
const DUP = 'Этот товар оплачен дважды. Мы видим вторую оплату и свяжемся с вами.';
const FAIL = 'Оплата прошла, но файлы отправить не получилось. Мы уже знаем об этом и пришлём их вам.';
const CHECK = 'Не получилось проверить покупку. Откройте ссылку ещё раз через минуту.';

const payment = (over: Partial<Payment> = {}): Payment => ({
  id: PAY, userId: null, kind: 'purchase', refId: PROD, amount: 500, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null, ...over,
});

class ThrowingBot extends FakeBot {
  failTexts: string[] = [];
  async sendMessage(chatId: number, text: string, button?: Parameters<FakeBot['sendMessage']>[2]) {
    if (this.failTexts.includes(text)) throw new Error('telegram down');
    return super.sendMessage(chatId, text, button);
  }
}

async function env(opts: { payments?: Payment[]; bot?: FakeBot; linkSecret?: string } = {}) {
  const clock = { t: NOW };
  const s = marketSetup({ bot: opts.bot, now: () => clock.t });
  if (opts.linkSecret !== undefined) s.deps.linkSecret = opts.linkSecret;
  s.repo.seed({ products: [prod({ id: PROD, title: 'Гайд' })], payments: opts.payments ?? [payment()] });
  const code = await claimCode('ls', PAY);
  const start = (userId: number, c: string | null = code) =>
    s.handle(new Request('http://x/api/bot/webhook', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 's' },
      body: JSON.stringify({
        update_id: 1,
        message: { message_id: 1, chat: { id: userId }, from: { id: userId, first_name: 'U' + userId }, text: c === null ? '/start' : `/start ${c}` },
      }),
    }));
  const pay = (payId = PAY) => postPaid(s.handle, payId);
  const files = () => s.bot.calls.flatMap((c) => (c.kind === 'files' ? [c] : []));
  const texts = (userId: number) => s.bot.calls.flatMap((c) => (c.kind === 'message' && c.chatId === userId ? [c.text] : []));
  return { ...s, code, start, pay, files, texts, clock };
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

test('оплата → /start: файлы один раз', async () => {
  const e = await env();
  await e.pay(); await e.start(7);
  expect(e.files().map((f) => f.chatId)).toEqual([7]);
  expect(e.files()[0].fileIds).toEqual(['f1']);
  expect((await e.repo.getPayment(PAY))?.deliveredAt).toBe(NOW);
});

test('/start → оплата: «Ждём подтверждения», потом файлы один раз', async () => {
  const e = await env();
  await e.start(7);
  expect(e.texts(7)).toEqual([WAIT]);
  expect(e.files()).toHaveLength(0);
  await e.pay();
  expect(e.files().map((f) => f.chatId)).toEqual([7]);
});

test('оплата и /start одновременно, при любом наложении шагов: файлы один раз', async () => {
  const ticks = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  for (let d = -30; d <= 30; d++) {
    const e = await env();
    await Promise.all([
      ticks(Math.max(0, d)).then(() => e.pay()),
      ticks(Math.max(0, -d)).then(() => e.start(7)),
    ]);
    expect(e.files().map((f) => f.chatId), `сдвиг ${d}`).toEqual([7]);
  }
});

test('повтор своим — файлы ещё раз, чужим — отказ', async () => {
  const e = await env();
  await e.pay(); await e.start(7); await e.start(7); await e.start(8);
  expect(e.files().map((f) => f.chatId)).toEqual([7, 7]);
  expect(e.texts(8)).toEqual([TAKEN]);
  expect((await e.repo.getPayment(PAY))?.userId).toBe(7);
});

test('повтор своим до оплаты — снова «Ждём подтверждения»', async () => {
  const e = await env();
  await e.start(7); await e.start(7);
  expect(e.texts(7)).toEqual([WAIT, WAIT]);
  expect(e.files()).toHaveLength(0);
});

test('оплата не подтверждается больше 30 минут: вместо «Ждём» — «пока не подтвердилась»; ровно 30 минут ещё «Ждём»', async () => {
  const e = await env();
  e.clock.t = NOW + 30 * 60;
  await e.start(7);
  e.clock.t = NOW + 30 * 60 + 1;
  await e.start(7);
  expect(e.texts(7)).toEqual([WAIT, STALE]);
  expect(e.files()).toHaveLength(0);
});

test('поддельный код: платёж не тронут', async () => {
  const e = await env();
  await e.pay(); await e.start(7, e.code.slice(0, -1) + (e.code.endsWith('A') ? 'B' : 'A'));
  expect((await e.repo.getPayment(PAY))?.userId).toBeNull();
  expect(e.texts(7)).toEqual([BAD]);
  expect(e.files()).toHaveLength(0);
});

test('верная подпись, но платежа нет → тот же отказ', async () => {
  const e = await env({ payments: [] });
  expect((await e.start(7)).status).toBe(200);
  expect(e.texts(7)).toEqual([BAD]);
});

test('платёж не покупка → отказ, не привязан', async () => {
  const e = await env({ payments: [payment({ kind: 'subscription', refId: '7' })] });
  await e.start(7);
  expect(e.texts(7)).toEqual([BAD]);
  expect((await e.repo.getPayment(PAY))?.userId).toBeNull();
});

test('пустой LINK_SECRET: c_-ссылка → отказ и ошибка в лог, 200', async () => {
  const e = await env({ linkSecret: '' });
  expect((await e.start(7)).status).toBe(200);
  expect(e.texts(7)).toEqual([BAD]);
  expect(console.error).toHaveBeenCalled();
  expect((await e.repo.getPayment(PAY))?.userId).toBeNull();
});

test('оплата без пользователя применяется без обращения к боту', async () => {
  const e = await env();
  await e.pay();
  expect((await e.repo.getPayment(PAY))?.status).toBe('paid');
  expect(e.bot.calls).toEqual([]);
});

test('c_-ссылка вместо приветствия, прежние невыданные покупки не досылаются', async () => {
  const OLD = id(101);
  const e = await env({ payments: [payment(), payment({ id: OLD, userId: 7, refId: id(2), status: 'paid', prodamusId: 'old', paidAt: NOW - 5 })] });
  e.repo.seed({ products: [prod({ id: id(2), fileIds: ['f2'] })] });
  await e.pay(); await e.start(7);
  expect(e.files().map((f) => f.chatId)).toEqual([7]);
  expect(e.texts(7)).toEqual([]);
  expect((await e.repo.getPayment(OLD))?.deliveredAt).toBeNull();
});

test('другие /start не затронуты: без кода и r_… — приветствие', async () => {
  const e = await env();
  await e.start(7, null); await e.start(8, 'r_abc'); await e.start(9, 'p_' + PROD);
  expect(e.texts(7)).toEqual(['Добро пожаловать в каталог мини-продуктов!']);
  expect(e.texts(8)).toEqual(['Добро пожаловать в каталог мини-продуктов!']);
  expect(e.texts(9)).toEqual(['Добро пожаловать в каталог мини-продуктов!']);
});

test('сбой отправки в claim не теряет привязку и выдачу', async () => {
  const bot = new ThrowingBot();
  bot.failTexts = [WAIT];
  const e = await env({ bot });
  expect((await e.start(7)).status).toBe(200);
  expect((await e.repo.getPayment(PAY))?.userId).toBe(7);
  await e.pay();
  expect(e.files().map((f) => f.chatId)).toEqual([7]);
});

test('отказ тоже не бросает при сбое отправки', async () => {
  const bot = new ThrowingBot();
  bot.failTexts = [BAD];
  const e = await env({ bot });
  await expect(claim(e.deps, 7, 'c_bad')).resolves.toBeUndefined();
  await expect(claim(e.deps, 7, e.code)).resolves.toBeUndefined();
  bot.failTexts = [WAIT, TAKEN];
  await expect(claim(e.deps, 8, e.code)).resolves.toBeUndefined();
});

describe('вторая оплата уже купленного товара', () => {
  const FIRST = id(102);
  const owned = () => payment({ id: FIRST, userId: 7, status: 'paid', prodamusId: 'first', paidAt: NOW - 100, deliveredAt: NOW - 90 });

  test('через привязку: человеку сообщение, файлов нет, админу алерт', async () => {
    const e = await env({ payments: [owned(), payment()] });
    await e.pay(); await e.start(7);
    expect(e.texts(7)).toEqual([DUP]);
    expect(e.files()).toHaveLength(0);
    expect(e.texts(99)).toHaveLength(1);
  });

  test('через оплату привязанного платежа: то же сообщение', async () => {
    const e = await env({ payments: [owned(), payment({ userId: 7 })] });
    await e.pay();
    expect(e.texts(7)).toEqual([DUP]);
    expect(e.files()).toHaveLength(0);
  });

  const undelivered = () => owned(); // платёж первый, привязан, но файлы не ушли
  const first = (e: Awaited<ReturnType<typeof env>>) => e.repo.getPayment(FIRST);

  test('первая покупка не выдана: через /start c_ — файлы по первой, сообщение, алерт', async () => {
    const e = await env({ payments: [{ ...undelivered(), deliveredAt: null }, payment()] });
    await e.pay(); await e.start(7);
    expect(e.files().map((f) => f.chatId)).toEqual([7]);
    expect((await first(e))?.deliveredAt).toBe(NOW);
    expect(e.texts(7)).toEqual([DUP]);
    expect(e.texts(99)).toHaveLength(1);
  });

  test('первая покупка не выдана: через вебхук привязанного платежа — то же', async () => {
    const e = await env({ payments: [{ ...undelivered(), deliveredAt: null }, payment({ userId: 7 })] });
    await e.pay();
    expect(e.files().map((f) => f.chatId)).toEqual([7]);
    expect(e.texts(7)).toEqual([DUP]);
  });

  test('заблокированный бот при невыданной первой: сообщение всё равно пытаются отправить, не бросает', async () => {
    const bot = new FakeBot();
    bot.result = 'blocked';
    const e = await env({ bot, payments: [{ ...undelivered(), deliveredAt: null }, payment({ userId: 7 })] });
    expect((await e.pay()).status).toBe(200);
    expect(e.texts(7)).toEqual([DUP]);
    expect((await first(e))?.deliveredAt).toBeNull();
  });

  test('сбой отправки сообщения не бросает, админ всё равно оповещён', async () => {
    const bot = new ThrowingBot();
    bot.failTexts = [DUP];
    const e = await env({ bot, payments: [owned(), payment({ userId: 7 })] });
    expect((await e.pay()).status).toBe(200);
    expect(e.texts(99)).toHaveLength(1);
  });
});

describe('ответы покупателю при сбоях', () => {
  test('getPayment бросает → просьба повторить', async () => {
    const e = await env();
    vi.spyOn(e.repo, 'getPayment').mockRejectedValue(new Error('db'));
    await e.start(7);
    expect(e.texts(7)).toEqual([CHECK]);
  });

  test('claimPayment бросает → просьба повторить, привязки нет', async () => {
    const e = await env();
    vi.spyOn(e.repo, 'claimPayment').mockRejectedValue(new Error('db'));
    await e.pay(); await e.start(7);
    expect(e.texts(7)).toEqual([CHECK]);
    expect((await e.repo.getPayment(PAY))?.userId).toBeNull();
  });

  test('товар без файлов: первая привязка и повтор — сообщение о сбое, админам алерт', async () => {
    const e = await env();
    e.repo.seed({ products: [prod({ id: PROD, fileIds: [] })] });
    await e.pay(); await e.start(7); await e.start(7);
    expect(e.texts(7)).toEqual([FAIL, FAIL]);
    expect(e.texts(99).length).toBeGreaterThan(0);
  });

  test('выдача упала: сообщение о сбое', async () => {
    const e = await env();
    vi.spyOn(e.bot, 'sendFiles').mockRejectedValue(new Error('tg'));
    await e.pay(); await e.start(7);
    expect(e.texts(7)).toEqual([FAIL]);
  });

  test('файлы ушли — сообщения о сбое нет', async () => {
    const e = await env();
    await e.pay(); await e.start(7); await e.start(7);
    expect(e.texts(7)).toEqual([]);
  });
});

import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { applyPaid, handlers } from '../../server/payments';
import { createPayment } from '../../server/routes/billing';
import type { Deps } from '../../server/deps';
import { FakeBot, FakeMailer, signInitData } from '../helpers';
import { author, DAY, id, NOW, prod, TOKEN } from './engagement-setup';

const U = 7;
const ADMIN = 99;

function setup() {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const deps: Deps = {
    repo, bot, botToken: TOKEN, now: () => NOW, adminIds: [ADMIN],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: 'k' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  };
  const handle = makeHandler(deps);
  const call = async (method: string, path: string, userId = U) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW) },
    }));
  /** Подписка: платёж, как его создаст сайт, → вебхук. Маршрута в приложении нет. */
  const subscribe = async (userId = U) => {
    const tariff = (await repo.getTariff('sub'))!;
    const { payment } = await createPayment(deps, userId, 'subscription', String(userId), tariff.price, tariff.title);
    expect(await applyPaid(deps, payment.id, 'pr-' + payment.id, NOW)).toBe('applied');
    return payment.id;
  };
  return { repo, bot, deps, call, subscribe };
}

const paidUntilOf = async (s: ReturnType<typeof setup>, userId = U) => (await s.repo.getAuthor(userId))!.paidUntil;

test('оплачено при paidUntil=now+5д → now+35д', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, NOW + 5 * DAY));
  await s.subscribe();
  expect(await paidUntilOf(s)).toBe(NOW + 35 * DAY);
});

test('оплачено при истёкшей → now+30д', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, NOW - 20 * DAY, NOW - 10 * DAY));
  await s.subscribe();
  expect(await paidUntilOf(s)).toBe(NOW + 30 * DAY);
});

test('trialUntil=now+10д, paidUntil=null → now+40д', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, NOW + 10 * DAY, null));
  await s.subscribe();
  expect(await paidUntilOf(s)).toBe(NOW + 40 * DAY);
});

test('платёж подписки по тарифу sub: сумма 500, ссылка с order_id', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  const { payment, url } = await createPayment(s.deps, U, 'subscription', String(U), 500, 'Подписка');
  expect(new URL(url).searchParams.get('order_id')).toBe(payment.id);
  const p = (await s.repo.getPayment(payment.id))!;
  expect(p).toMatchObject({ kind: 'subscription', refId: String(U), amount: 500, userId: U, status: 'pending' });
});

test('автору уходит «Подписка активна до дд.мм.гггг» (Москва)', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  await s.subscribe();
  // NOW+30д = 1_702_592_000 → 14.12.2023 22:13 UTC → 15.12.2023 01:13 МСК
  expect(s.bot.calls).toEqual([{ kind: 'message', chatId: U, text: 'Подписка активна до 15.12.2023', button: undefined }]);
});

test('товары истёкшего автора снова видны в /products после оплаты', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, NOW - 20 * DAY, NOW - 10 * DAY));
  s.repo.seed({ products: [prod({ id: id(1), authorId: U })] });
  const ids = async () => ((await (await s.call('GET', '/products')).json()) as any).items.map((i: any) => i.id);
  expect(await ids()).toEqual([]);
  await s.subscribe();
  expect(await ids()).toEqual([id(1)]);
  expect((await s.repo.getProduct(id(1)))!.status).toBe('published');
});

test('в приложении подписку не оплатить: маршрута нет даже у автора, платёж не создаётся', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  expect((await s.call('POST', '/author/subscription')).status).toBe(404);
  expect(await s.repo.listPurchases(U)).toEqual([]);
  expect((await s.repo.getAuthor(U))!.paidUntil).toBeNull();
});

test('повтор вебхука не продлевает второй раз', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  const orderId = await s.subscribe();
  expect(await applyPaid(s.deps, orderId, 'pr-' + orderId, NOW)).toBe('duplicate');
  expect(await paidUntilOf(s)).toBe(NOW + 30 * DAY);
});

test('оплачено, а автора нет → алерт админам, без исключения', async () => {
  const s = setup();
  await handlers.subscription(s.deps, {
    id: id(9), userId: U, kind: 'subscription', refId: String(U), amount: 500, status: 'paid', prodamusId: 'x', paidAt: NOW, deliveredAt: null,
  });
  expect(s.bot.calls).toHaveLength(1);
  expect(s.bot.calls[0]).toMatchObject({ kind: 'message', chatId: ADMIN });
  expect((s.bot.calls[0] as any).text).toContain(String(U));
});

test('сбой sendMessage автору не бросает из обработчика, срок продлён', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  s.bot.sendMessage = async () => { throw new Error('tg down'); };
  await s.subscribe();
  expect(await paidUntilOf(s)).toBe(NOW + 30 * DAY);
  err.mockRestore();
});

test('обработчик упал после оплаты (нет тарифа sub) → алерт админам, applyPaid applied', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  const orderId = (await createPayment(s.deps, U, 'subscription', String(U), 500, 'Подписка автора')).payment.id;
  s.repo.setTariff({ code: 'sub', title: 'Подписка автора', price: 500, days: 0, slots: null });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await applyPaid(s.deps, orderId, 'pr1', NOW)).toBe('applied');
  err.mockRestore();
  expect(await paidUntilOf(s)).toBeNull();
  expect(s.bot.calls).toHaveLength(1);
  expect(s.bot.calls[0]).toMatchObject({ kind: 'message', chatId: ADMIN });
  const text = (s.bot.calls[0] as any).text as string;
  expect(text).toContain(`Оплачено, обработка не удалась: subscription, платёж ${orderId}, пользователь ${U}`);
  expect(await applyPaid(s.deps, orderId, 'pr1', NOW)).toBe('duplicate');
});

test('extendAuthorPaid бросает → алерт админам с текстом ошибки', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  s.repo.extendAuthorPaid = async () => { throw new Error('db down'); };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await s.subscribe();
  err.mockRestore();
  expect((s.bot.calls[0] as any).text).toMatch(/db down$/);
  expect(s.bot.calls[0]).toMatchObject({ chatId: ADMIN });
});

test('тариф изменили между ссылкой и оплатой → дни из тарифа на момент вебхука', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, null));
  const orderId = (await createPayment(s.deps, U, 'subscription', String(U), 500, 'Подписка автора')).payment.id;
  s.repo.setTariff({ code: 'sub', title: 'Подписка автора', price: 500, days: 60, slots: null });
  await applyPaid(s.deps, orderId, 'pr1', NOW);
  expect(await paidUntilOf(s)).toBe(NOW + 60 * DAY);
});

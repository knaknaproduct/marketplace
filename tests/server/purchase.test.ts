import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { applyPaid } from '../../server/payments';
import type { Deps } from '../../server/deps';
import { FakeBot, signInitData } from '../helpers';
import { author, DAY, id, NOW, prod, TOKEN } from './engagement-setup';

const BUYER = 5;
const ADMIN = 99;

function setup() {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const deps: Deps = {
    repo, bot, botToken: TOKEN, now: () => NOW, adminIds: [ADMIN],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: 'k' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's',
  };
  const handle = makeHandler(deps);
  const call = async (method: string, path: string, userId = BUYER) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW) },
    }));
  const pay = async (paymentId: string, pid = 'pr1') => applyPaid(deps, paymentId, pid, NOW);
  return { repo, bot, deps, call, pay };
}

const orderOf = (url: string) => new URL(url).searchParams.get('order_id')!;

async function buy(s: ReturnType<typeof setup>, productId: string, userId = BUYER) {
  const r = await s.call('POST', `/products/${productId}/buy`, userId);
  return { status: r.status, body: (await r.json()) as { url?: string; error?: string } };
}

test('buy → оплата → sendFiles с fileIds, GET /purchases delivered:true', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Гайд', price: 500, fileIds: ['a', 'b'] })] });
  const { status, body } = await buy(s, id(1));
  expect(status).toBe(200);
  expect(await s.pay(orderOf(body.url!))).toBe('applied');
  expect(s.bot.calls).toEqual([{ kind: 'files', chatId: BUYER, fileIds: ['a', 'b'], caption: 'Спасибо за покупку «Гайд»! Ваши файлы:' }]);
  const list = (await (await s.call('GET', '/purchases')).json()) as any[];
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ product: { id: id(1), title: 'Гайд' }, paidAt: NOW, delivered: true });
  expect(JSON.stringify(list)).not.toContain('fileIds');
});

test('бот заблокирован → delivered:false, botBlocked; resend после разблокировки доставляет', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  await s.repo.ensureUser({ id: BUYER, name: 'U', username: null, source: null });
  s.bot.result = 'blocked';
  await s.pay(orderOf((await buy(s, id(1))).body.url!));
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])[0].delivered).toBe(false);
  expect((await s.repo.getUser(BUYER))!.botBlocked).toBe(true);

  s.bot.result = 'ok';
  const r = await s.call('POST', `/purchases/${id(1)}/resend`);
  expect(await r.json()).toEqual({ delivered: true });
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])[0].delivered).toBe(true);
});

test('resend, пока бот блокирован → delivered:false', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  s.bot.result = 'blocked';
  await s.pay(orderOf((await buy(s, id(1))).body.url!));
  expect(await (await s.call('POST', `/purchases/${id(1)}/resend`)).json()).toEqual({ delivered: false });
});

test('товар скрыт после покупки: файлы выдаются, покупка видна, buy → 404', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const { body } = await buy(s, id(1));
  await s.repo.updateProduct(null, id(1), { status: 'blocked' });
  await s.pay(orderOf(body.url!));
  expect(s.bot.calls).toHaveLength(1);
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])).toHaveLength(1);
  expect((await buy(s, id(1), 6)).status).toBe(404);
});

test('товар без файлов: не выдан, админам уведомление', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Пустой', price: 500, fileIds: [] })] });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { body } = await buy(s, id(1));
  await s.pay(orderOf(body.url!));
  err.mockRestore();
  expect(s.bot.calls).toEqual([
    { kind: 'message', chatId: ADMIN, text: `Оплачен товар без файлов: «Пустой», платёж ${orderOf(body.url!)}`, button: undefined },
  ]);
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])[0].delivered).toBe(false);
});

test('товар удалён после оплаты: уведомление с refId, в списке покупок пропущен', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const { body } = await buy(s, id(1));
  await s.repo.deleteProduct(null, id(1));
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await s.pay(orderOf(body.url!));
  err.mockRestore();
  expect((s.bot.calls[0] as any).text).toContain(`«${id(1)}»`);
  expect(await (await s.call('GET', '/purchases')).json()).toEqual([]);
});

test('buy: external → 400, бесплатный → 400, невидимый и неизвестный → 404, не-uuid → 404', async () => {
  const s = setup();
  s.repo.seed({
    products: [
      prod({ id: id(1), kind: 'external', buyUrl: 'https://t.me/a', authorId: 7 }),
      prod({ id: id(2), price: 0 }),
      prod({ id: id(3), status: 'draft' }),
    ],
  });
  s.repo.upsertAuthor(author(7, NOW + DAY));
  expect(await buy(s, id(1))).toEqual({ status: 400, body: { error: 'Этот товар покупается у автора' } });
  expect(await buy(s, id(2))).toEqual({ status: 400, body: { error: 'Бесплатный товар — напишите нам' } });
  expect((await buy(s, id(3))).status).toBe(404);
  expect((await buy(s, id(9))).status).toBe(404);
  expect((await buy(s, 'nope')).status).toBe(404);
});

test('buy: повторная покупка → 409 «Уже куплено»', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  await s.pay(orderOf((await buy(s, id(1))).body.url!));
  expect(await buy(s, id(1))).toEqual({ status: 409, body: { error: 'Уже куплено' } });
});

test('buy: свежий pending переиспользуется, старый (>1ч) — нет', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const a = orderOf((await buy(s, id(1))).body.url!);
  const b = orderOf((await buy(s, id(1))).body.url!);
  expect(b).toBe(a);
  // тот же товар, другой покупатель — своя ссылка
  expect(orderOf((await buy(s, id(1), 6)).body.url!)).not.toBe(a);
  // pending старше часа не подходит
  const s2 = setup();
  s2.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const old = new MemoryRepo(() => NOW - 2 * 3600);
  old.seed({ products: [prod({ id: id(1), price: 500 })] });
  await old.createPayment({ id: id(50), userId: BUYER, kind: 'purchase', refId: id(1), amount: 500, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null });
  expect(await old.pendingPurchase(BUYER, id(1), NOW - 3600)).toBeNull();
  expect((await s.repo.pendingPurchase(BUYER, id(1), NOW - 3600))!.id).toBe(a);
});

test('resend без оплаты → 404; не-uuid → 404', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  expect(await (await s.call('POST', `/purchases/${id(1)}/resend`)).json()).toEqual({ error: 'Покупка не найдена' });
  expect((await s.call('POST', '/purchases/zzz/resend')).status).toBe(404);
});

test('GET /purchases: новые оплаченные первыми, pending не показываются, чужие не видны', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 }), prod({ id: id(2), price: 500 }), prod({ id: id(3), price: 500 })] });
  const o1 = orderOf((await buy(s, id(1))).body.url!);
  const o2 = orderOf((await buy(s, id(2))).body.url!);
  await buy(s, id(3)); // pending
  await s.repo.markPaid(o1, 'x1', NOW - 100);
  await s.repo.markPaid(o2, 'x2', NOW - 10);
  const list = (await (await s.call('GET', '/purchases')).json()) as any[];
  expect(list.map((x) => x.product.id)).toEqual([id(2), id(1)]);
  expect(await (await s.call('GET', '/purchases', 6)).json()).toEqual([]);
});

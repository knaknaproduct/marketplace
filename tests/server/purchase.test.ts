import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { applyPaid } from '../../server/payments';
import { startPurchase } from '../../server/routes/billing';
import type { Deps } from '../../server/deps';
import { FakeBot, FakeMailer, signInitData } from '../helpers';
import { id, NOW, prod, TOKEN } from './engagement-setup';

const BUYER = 5;
const ADMIN = 99;

function setup() {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const deps: Deps = {
    repo, bot, botToken: TOKEN, now: () => NOW, adminIds: [ADMIN],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: 'k' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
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

/** Покупка, как её начинает сайт: ссылка на оплату или уже оплаченный платёж. */
async function buy(s: ReturnType<typeof setup>, productId: string, userId = BUYER) {
  const r = await startPurchase(s.deps, userId, (await s.repo.getProduct(productId))!, NOW);
  return 'url' in r ? { url: r.url } : { bought: r.bought };
}

test('покупка → оплата → sendFiles с fileIds, GET /purchases delivered:true', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Гайд', price: 500, fileIds: ['a', 'b'] })] });
  const { url } = await buy(s, id(1));
  expect(await s.pay(orderOf(url!))).toBe('applied');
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
  await s.pay(orderOf((await buy(s, id(1))).url!));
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
  await s.pay(orderOf((await buy(s, id(1))).url!));
  expect(await (await s.call('POST', `/purchases/${id(1)}/resend`)).json()).toEqual({ delivered: false });
});

test('товар скрыт после покупки: файлы выдаются, покупка видна', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const { url } = await buy(s, id(1));
  await s.repo.updateProduct(null, id(1), { status: 'blocked' });
  await s.pay(orderOf(url!));
  expect(s.bot.calls).toHaveLength(1);
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])).toHaveLength(1);
});

test('товар без файлов: не выдан, админам уведомление', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Пустой', price: 500 })] });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { url } = await buy(s, id(1));
  await s.repo.adminUpdateProduct(id(1), { fileIds: [] }); // файлы убрали после создания ссылки
  await s.pay(orderOf(url!));
  err.mockRestore();
  expect(s.bot.calls).toEqual([
    { kind: 'message', chatId: ADMIN, text: `Оплачен товар без файлов: «Пустой», платёж ${orderOf(url!)}`, button: undefined },
  ]);
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])[0].delivered).toBe(false);
});

test('товар удалён после оплаты: уведомление с refId, в списке покупок пропущен', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const { url } = await buy(s, id(1));
  await s.repo.deleteProduct(null, id(1));
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await s.pay(orderOf(url!));
  err.mockRestore();
  expect((s.bot.calls[0] as any).text).toContain(`«${id(1)}»`);
  expect(await (await s.call('GET', '/purchases')).json()).toEqual([]);
});

test('повторная покупка: платёж уже оплачен, новой ссылки нет', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  await s.pay(orderOf((await buy(s, id(1))).url!));
  expect(await buy(s, id(1))).toEqual({ bought: expect.objectContaining({ kind: 'purchase', refId: id(1), status: 'paid', userId: BUYER }) });
});

test('покупка: свежий pending переиспользуется, старый (>1ч) — нет', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const a = orderOf((await buy(s, id(1))).url!);
  const b = orderOf((await buy(s, id(1))).url!);
  expect(b).toBe(a);
  // тот же товар, другой покупатель — своя ссылка
  expect(orderOf((await buy(s, id(1), 6)).url!)).not.toBe(a);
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
  const o1 = orderOf((await buy(s, id(1))).url!);
  const o2 = orderOf((await buy(s, id(2))).url!);
  await buy(s, id(3)); // pending
  await s.repo.markPaid(o1, 'x1', NOW - 100);
  await s.repo.markPaid(o2, 'x2', NOW - 10);
  const list = (await (await s.call('GET', '/purchases')).json()) as any[];
  expect(list.map((x) => x.product.id)).toEqual([id(2), id(1)]);
  expect(await (await s.call('GET', '/purchases', 6)).json()).toEqual([]);
});

const silent = () => vi.spyOn(console, 'error').mockImplementation(() => {});
const adminTexts = (s: ReturnType<typeof setup>) =>
  s.bot.calls.filter((c) => c.kind === 'message' && c.chatId === ADMIN).map((c) => (c as any).text as string);

test('sendFiles бросает при оплате: оплата остаётся, админам алерт, delivered:false', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Гайд', price: 500 })] });
  const err = silent();
  const o = orderOf((await buy(s, id(1))).url!);
  s.bot.sendFiles = async () => { throw new Error('Telegram 400: wrong file_id'); };
  expect(await s.pay(o)).toBe('applied');
  expect(adminTexts(s)).toEqual([`Оплачено, выдача не удалась: «Гайд», платёж ${o}: Telegram 400: wrong file_id`]);
  expect((await s.repo.getPayment(o))!.status).toBe('paid');
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])[0].delivered).toBe(false);
  err.mockRestore();
});

test('алерт админам обрезается до 4000 символов (лимит Telegram 4096)', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Гайд', price: 500 })] });
  const err = silent();
  const o = orderOf((await buy(s, id(1))).url!);
  s.bot.sendFiles = async () => { throw new Error('x'.repeat(10_000)); };
  await s.pay(o);
  const [t] = adminTexts(s);
  expect(t.length).toBe(4000);
  expect(t.startsWith('Оплачено, выдача не удалась')).toBe(true);
  err.mockRestore();
});

test('resend: sendFiles бросает → 200 {delivered:false} и алерт; no_files → алерт', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 }), prod({ id: id(2), title: 'Пусто', price: 500 })] });
  const err = silent();
  await s.pay(orderOf((await buy(s, id(1))).url!), 'a');
  const url2 = (await buy(s, id(2))).url!;
  await s.repo.adminUpdateProduct(id(2), { fileIds: [] });
  await s.pay(orderOf(url2), 'b');
  s.bot.calls.length = 0;
  s.bot.sendFiles = async () => { throw new Error('429'); };
  const r = await s.call('POST', `/purchases/${id(1)}/resend`);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ delivered: false });
  expect(adminTexts(s)[0]).toContain('выдача не удалась');
  s.bot.calls.length = 0;
  expect(await (await s.call('POST', `/purchases/${id(2)}/resend`)).json()).toEqual({ delivered: false });
  expect(adminTexts(s)[0]).toContain('Оплачен товар без файлов: «Пусто»');
  err.mockRestore();
});

test('покупка: pending со старой ценой не переиспользуется', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const a = orderOf((await buy(s, id(1))).url!);
  await s.repo.updateProduct(null, id(1), { price: 700 });
  const b = (await buy(s, id(1))).url!;
  expect(orderOf(b)).not.toBe(a);
  expect(new URL(b).searchParams.get('products[0][price]')).toBe('700');
});

test('двойная оплата того же товара: вторая не выдаёт файлы, админам — нужен возврат', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 })] });
  const err = silent();
  const o1 = orderOf((await buy(s, id(1))).url!);
  await s.pay(o1, 'a');
  // вторая pending — как если бы старая ссылка осталась открытой
  await s.repo.createPayment({ id: id(60), userId: BUYER, kind: 'purchase', refId: id(1), amount: 500, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null });
  s.bot.calls.length = 0;
  await s.pay(id(60), 'b');
  err.mockRestore();
  expect(s.bot.calls.filter((c) => c.kind === 'files')).toEqual([]);
  expect(adminTexts(s)[0]).toContain(`Повторная оплата товара ${id(1)}, нужен возврат: платёж ${id(60)}`);
});

test('GET /purchases: товары одним запросом, без getProduct на каждую покупку', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1), price: 500 }), prod({ id: id(2), price: 500 })] });
  await s.pay(orderOf((await buy(s, id(1))).url!), 'a');
  await s.pay(orderOf((await buy(s, id(2))).url!), 'b');
  const one = vi.spyOn(s.repo, 'getProduct');
  const many = vi.spyOn(s.repo, 'getProducts');
  expect(((await (await s.call('GET', '/purchases')).json()) as any[])).toHaveLength(2);
  expect(one).not.toHaveBeenCalled();
  expect(many).toHaveBeenCalledTimes(1);
});

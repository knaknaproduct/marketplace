import { applyPaid } from '../../server/payments';
import type { Service } from '../../shared/types';
import { author, id, NOW } from './engagement-setup';
import { ADMIN, marketSetup } from './market-setup';

const SVC: Service = { id: id(500), title: 'Аудит продукта', description: 'Разберём', price: 3000, active: true };
const AUTHOR = 7;

async function seeded() {
  const s = marketSetup();
  s.repo.seed({ services: [SVC, { ...SVC, id: id(501), title: 'Скрытая', active: false }, { ...SVC, id: id(502), title: 'Бесплатная', price: 0 }] });
  await s.repo.upsertAuthor(author(AUTHOR, NOW + 86_400));
  return s;
}

const order = async (s: Awaited<ReturnType<typeof seeded>>, body: unknown, uid = AUTHOR, user = {}) => s.call('POST', '/author/orders', uid, body, user);

async function paidOrder(s: Awaited<ReturnType<typeof seeded>>, user: { username?: string } = {}) {
  const r = await order(s, { serviceId: SVC.id, comment: 'Нужен разбор обложки' }, AUTHOR, { first_name: 'Аня', ...user });
  expect(r.status).toBe(200);
  const { url } = (await r.json()) as { url: string };
  const payId = new URL(url).searchParams.get('order_id')!;
  expect(await applyPaid(s.deps, payId, 'pr-1', NOW)).toBe('applied');
  return payId;
}

test('GET /api/services — только активные', async () => {
  const s = await seeded();
  const r = await s.call('GET', '/services', 5);
  expect(r.status).toBe(200);
  const list = (await r.json()) as Service[];
  expect(list.map((x) => x.id).sort()).toEqual([SVC.id, id(502)].sort());
});

test('заказ → pending_payment + платёж refId=id заказа, сумма = цена услуги', async () => {
  const s = await seeded();
  const r = await order(s, { serviceId: SVC.id, comment: 'привет' });
  const { url } = (await r.json()) as { url: string };
  const pay = (await s.repo.getPayment(new URL(url).searchParams.get('order_id')!))!;
  const [o] = await s.repo.listOrders(AUTHOR);
  expect(o).toMatchObject({ authorId: AUTHOR, serviceId: SVC.id, comment: 'привет', status: 'pending_payment', result: null });
  expect(pay).toMatchObject({ kind: 'service', refId: o.id, amount: 3000, userId: AUTHOR, status: 'pending' });
});

test('валидация: неактивная, несуществующая, не-uuid, цена 0, комментарий > 2000 → 400; не автор → 403', async () => {
  const s = await seeded();
  expect((await order(s, { serviceId: id(501), comment: '' })).status).toBe(400);
  expect((await order(s, { serviceId: id(999), comment: '' })).status).toBe(400);
  expect((await order(s, { serviceId: 'nope', comment: '' })).status).toBe(400);
  expect((await order(s, { serviceId: id(502), comment: '' })).status).toBe(400);
  expect((await order(s, { serviceId: SVC.id, comment: 'x'.repeat(2001) })).status).toBe(400);
  expect((await order(s, { serviceId: SVC.id, comment: 'x'.repeat(2000) })).status).toBe(200);
  expect((await order(s, { serviceId: SVC.id, comment: '' }, 8)).status).toBe(403);
});

test('оплата → paid, админу: услуга, имя, комментарий и кнопка tg://user?id без username', async () => {
  const s = await seeded();
  const payId = await paidOrder(s);
  const [o] = await s.repo.listOrders(AUTHOR);
  expect(o.status).toBe('paid');
  expect(payId).toBeTruthy();
  expect(s.bot.calls).toEqual([
    {
      kind: 'message', chatId: ADMIN, text: 'Новый заказ: Аудит продукта от Аня\nНужен разбор обложки',
      button: { text: 'Написать автору', url: `tg://user?id=${AUTHOR}`, kind: 'url' },
    },
  ]);
});

test('с username кнопка ведёт на https://t.me/<username>', async () => {
  const s = await seeded();
  await paidOrder(s, { username: 'anya' });
  expect(s.bot.calls[0]).toMatchObject({ button: { url: 'https://t.me/anya', kind: 'url' } });
});

test('оплата без заказа — обработчик бросает, applyPaid алертит админов', async () => {
  const s = await seeded();
  const payId = crypto.randomUUID();
  await s.repo.createPayment({ id: payId, userId: AUTHOR, kind: 'service', refId: id(777), amount: 3000, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null });
  expect(await applyPaid(s.deps, payId, 'pr-x', NOW)).toBe('applied');
  expect(s.bot.calls).toHaveLength(1);
  expect(s.bot.calls[0]).toMatchObject({ chatId: ADMIN });
  expect((s.bot.calls[0] as { text: string }).text).toContain('Оплачено, обработка не удалась: service');
});

test('GET /author/orders — заказы автора', async () => {
  const s = await seeded();
  await paidOrder(s);
  const r = await s.call('GET', '/author/orders', AUTHOR);
  const list = (await r.json()) as { status: string; serviceId: string }[];
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ status: 'paid', serviceId: SVC.id });
  expect(await (await s.call('GET', '/author/orders', 8)).status).toBe(403);
});

test('админ: done без result → 400; done с result → сообщение автору', async () => {
  const s = await seeded();
  await paidOrder(s);
  const [o] = await s.repo.listOrders(AUTHOR);
  s.bot.calls.length = 0;
  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'done' })).status).toBe(400);
  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'done', result: '  ' })).status).toBe(400);
  expect((await s.repo.getOrder(o.id))!.status).toBe('paid');
  expect(s.bot.calls).toHaveLength(0);

  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'in_work' })).status).toBe(200);
  expect(s.bot.calls).toHaveLength(0);
  const r = await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'done', result: 'https://docs/x' });
  expect(r.status).toBe(200);
  expect(await s.repo.getOrder(o.id)).toMatchObject({ status: 'done', result: 'https://docs/x' });
  expect(s.bot.calls).toEqual([
    { kind: 'message', chatId: AUTHOR, text: 'Ваш заказ «Аудит продукта» готов: https://docs/x', button: undefined },
  ]);
});

test('админ: неоплаченный заказ менять нельзя, несуществующий → 404, неверный статус → 400', async () => {
  const s = await seeded();
  const r = await order(s, { serviceId: SVC.id, comment: '' });
  expect(r.status).toBe(200);
  const [o] = await s.repo.listOrders(AUTHOR);
  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'in_work' })).status).toBe(400);
  expect((await s.admin('PATCH', `/admin/orders/${id(888)}`, { status: 'in_work' })).status).toBe(404);
  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'weird' })).status).toBe(400);
});

test('админ GET /orders возвращает заказы с названием услуги', async () => {
  const s = await seeded();
  await paidOrder(s);
  const list = (await (await s.admin('GET', '/admin/orders')).json()) as { serviceTitle: string; status: string }[];
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ serviceTitle: 'Аудит продукта', status: 'paid' });
});

test('админ: из done выхода нет — любое изменение → 400, сообщение автору не повторяется', async () => {
  const s = await seeded();
  await paidOrder(s);
  const [o] = await s.repo.listOrders(AUTHOR);
  expect((await s.admin('PATCH', `/admin/orders/${o.id}`, { status: 'done', result: 'r1' })).status).toBe(200);
  s.bot.calls.length = 0;
  for (const body of [{ status: 'in_work' }, { status: 'paid' }, { status: 'done', result: 'r2' }]) {
    expect((await s.admin('PATCH', `/admin/orders/${o.id}`, body)).status).toBe(400);
  }
  expect(await s.repo.getOrder(o.id)).toMatchObject({ status: 'done', result: 'r1' });
  expect(s.bot.calls).toHaveLength(0);
});

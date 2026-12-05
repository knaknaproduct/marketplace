import { applyPaid } from '../../server/payments';
import { createPayment } from '../../server/routes/billing';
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

/** Заказ и платёж, как их создаст сайт (в приложении маршрутов заказа нет); имя и username — из профиля пользователя. */
const order = async (s: Awaited<ReturnType<typeof seeded>>, comment: string, user: { first_name?: string; username?: string } = {}) => {
  await s.repo.ensureUser({ id: AUTHOR, name: user.first_name ?? 'Аня', username: user.username ?? null, source: null });
  const o = { id: crypto.randomUUID(), authorId: AUTHOR, serviceId: SVC.id, comment, status: 'pending_payment' as const, result: null, createdAt: NOW };
  await s.repo.createOrder(o);
  const { payment } = await createPayment(s.deps, AUTHOR, 'service', o.id, SVC.price, SVC.title);
  return { order: o, payment };
};

async function paidOrder(s: Awaited<ReturnType<typeof seeded>>, user: { username?: string } = {}) {
  const { payment } = await order(s, 'Нужен разбор обложки', user);
  expect(await applyPaid(s.deps, payment.id, 'pr-1', NOW)).toBe('applied');
  return payment.id;
}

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
  const { order: o } = await order(s, '');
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

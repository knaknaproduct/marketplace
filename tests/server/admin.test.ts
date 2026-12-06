import type { Broadcast, Collection, Payment, Section, Service, Tariff } from '../../shared/types';
import { author, DAY, id, NOW, prod } from './engagement-setup';
import { claimCode } from '../../server/links';
import { ADMIN, APP, marketSetup } from './market-setup';

const NOT_ADMIN = 5;
const validOwn = { title: 'Шаблон бюджета', summary: 'Таблица для учёта доходов', price: 500, format: 'table', fileIds: ['f1', 'f2'], status: 'published' };

test('любой /api/admin/* не-админу → 403', async () => {
  const s = marketSetup();
  const cases: [string, string, unknown?][] = [
    ['GET', '/admin/sections'], ['GET', '/admin/products'], ['GET', '/admin/tariffs'], ['POST', '/admin/sections', {}], ['PATCH', `/admin/sections/${id(1)}`, {}], ['DELETE', `/admin/sections/${id(1)}`],
    ['GET', '/admin/collections'], ['POST', '/admin/collections', {}], ['GET', '/admin/services'], ['POST', '/admin/services', {}],
    ['PATCH', '/admin/tariffs/sub', {}], ['POST', '/admin/promo-links', {}], ['GET', '/admin/promo-links'],
    ['POST', '/admin/products', {}], ['PATCH', `/admin/products/${id(1)}`, {}], ['POST', `/admin/products/${id(1)}/block`],
    ['POST', `/admin/products/${id(1)}/unblock`], ['GET', '/admin/reports?status=open'], ['POST', `/admin/reports/${id(1)}`, {}],
    ['POST', '/admin/promotions', {}], ['GET', '/admin/orders'], ['PATCH', `/admin/orders/${id(1)}`, {}],
    ['GET', '/admin/summary'], ['GET', '/admin/unclaimed'], ['POST', `/admin/payments/${id(1)}/assign`, { userId: 7 }], ['GET', '/admin/site-links'], ['PUT', '/admin/site-links', { on: false }], ['GET', '/admin/broadcasts/count?segment=all'], ['POST', '/admin/broadcasts', {}], ['GET', '/admin/unknown'],
  ];
  for (const [m, p, b] of cases) expect([m, p, (await s.call(m, p, NOT_ADMIN, b)).status]).toEqual([m, p, 403]);
});

test('hide блокирует товар, он пропадает из каталога; все открытые жалобы на него → hidden, чужие не тронуты', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), title: 'Плохой' }), prod({ id: id(2), title: 'Хороший' })] });
  const r1 = await s.repo.addReport({ productId: id(1), userId: 10, reason: 'мошенничество', at: NOW });
  await s.repo.addReport({ productId: id(1), userId: 11, reason: 'обман', at: NOW });
  await s.repo.addReport({ productId: id(2), userId: 12, reason: 'не нравится', at: NOW });
  const before = (await (await s.call('GET', '/products', NOT_ADMIN)).json()) as { items: { id: string }[] };
  expect(before.items.map((x) => x.id).sort()).toEqual([id(1), id(2)]);

  expect((await s.admin('POST', `/admin/reports/${r1.id}`, { action: 'hide' })).status).toBe(200);
  expect((await s.repo.getProduct(id(1)))!.status).toBe('blocked');
  const after = (await (await s.call('GET', '/products', NOT_ADMIN)).json()) as { items: { id: string }[] };
  expect(after.items.map((x) => x.id)).toEqual([id(2)]);
  expect(await s.repo.listReports('hidden')).toHaveLength(2);
  expect((await s.repo.listReports('open')).map((r) => r.productId)).toEqual([id(2)]);
});

test('reject → rejected, товар не тронут; список по статусу; неверный action/статус → 400, нет жалобы → 404', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1) })] });
  const r = await s.repo.addReport({ productId: id(1), userId: 10, reason: 'x', at: NOW });
  const open = (await (await s.admin('GET', '/admin/reports?status=open')).json()) as { id: string }[];
  expect(open.map((x) => x.id)).toEqual([r.id]);
  expect((await s.admin('GET', '/admin/reports?status=weird')).status).toBe(400);
  expect((await s.admin('POST', `/admin/reports/${r.id}`, { action: 'nuke' })).status).toBe(400);
  expect((await s.admin('POST', `/admin/reports/${id(404)}`, { action: 'reject' })).status).toBe(404);
  expect((await s.admin('POST', `/admin/reports/${r.id}`, { action: 'reject' })).status).toBe(200);
  expect((await s.repo.getProduct(id(1)))!.status).toBe('published');
  expect(await s.repo.listReports('rejected')).toHaveLength(1);
});

test('статистика промо-ссылки: пользователи, авторы, оплаченные покупки и выручка по source', async () => {
  const s = marketSetup();
  const pay = (n: number, userId: number, amount: number, status: Payment['status'] = 'paid', kind: Payment['kind'] = 'purchase'): Payment => ({
    id: id(n), userId, kind, refId: id(1), amount, status, prodamusId: null, paidAt: status === 'paid' ? NOW : null, deliveredAt: null,
  });
  expect((await s.admin('POST', '/admin/promo-links', { code: 'ads_1', label: 'Реклама', trialDays: 14 })).status).toBe(200);
  expect((await s.admin('POST', '/admin/promo-links', { code: 'other', label: '', trialDays: 0 })).status).toBe(200);
  for (const [uid, src] of [[21, 'ads_1'], [22, 'ads_1'], [23, 'ads_1'], [24, null], [25, 'other']] as const) {
    await s.repo.ensureUser({ id: uid, name: 'u' + uid, username: null, source: src });
  }
  await s.repo.upsertAuthor(author(21, null, NOW + DAY));
  await s.repo.upsertAuthor(author(24, null, NOW + DAY));
  s.repo.seed({ payments: [pay(1, 21, 500), pay(2, 22, 300), pay(3, 23, 700, 'pending'), pay(4, 24, 100), pay(5, 21, 900, 'paid', 'subscription')] });

  const list = (await (await s.admin('GET', '/admin/promo-links')).json()) as Record<string, unknown>[];
  const ads = list.find((l) => l.code === 'ads_1')!;
  expect(ads).toMatchObject({ label: 'Реклама', trialDays: 14, link: `${APP}?startapp=r_ads_1`, users: 3, authors: 1, purchases: 2, revenuePurchases: 800, revenueAuthors: 900 });
  expect(ads).not.toHaveProperty('revenue');
  expect(list.find((l) => l.code === 'other')).toMatchObject({ users: 1, authors: 0, purchases: 0, revenuePurchases: 0, revenueAuthors: 0 });
});

test('дубль code → 409; неверный code/trialDays → 400', async () => {
  const s = marketSetup();
  expect((await s.admin('POST', '/admin/promo-links', { code: 'abc', label: 'x', trialDays: 7 })).status).toBe(200);
  expect((await s.admin('POST', '/admin/promo-links', { code: 'abc', label: 'y', trialDays: 7 })).status).toBe(409);
  for (const code of ['A', 'a', 'Abc', 'a b', 'x'.repeat(33), 'ab-c', 5]) {
    expect([code, (await s.admin('POST', '/admin/promo-links', { code, label: '', trialDays: 7 })).status]).toEqual([code, 400]);
  }
  expect((await s.admin('POST', '/admin/promo-links', { code: 'okcode', label: '', trialDays: -1 })).status).toBe(400);
  expect((await s.admin('POST', '/admin/promo-links', { code: 'okcode', label: '', trialDays: 1.5 })).status).toBe(400);
});

test('свой товар: authorId=null, kind=own, fileIds хранятся, но /api/products/:id их не отдаёт', async () => {
  const s = marketSetup();
  const r = await s.admin('POST', '/admin/products', validOwn);
  expect(r.status).toBe(200);
  const p = (await r.json()) as { id: string };
  expect(await s.repo.getProduct(p.id)).toMatchObject({ authorId: null, kind: 'own', fileIds: ['f1', 'f2'], status: 'published', discountPending: false, discountCursor: 0 });
  const page = await (await s.call('GET', `/products/${p.id}`, NOT_ADMIN)).json();
  expect(page).not.toHaveProperty('fileIds');
  expect(page).toMatchObject({ title: 'Шаблон бюджета', kind: 'own', authorId: null });
});

test('создание своего товара: валидация и картинки admin/', async () => {
  const s = marketSetup();
  expect((await s.admin('POST', '/admin/products', { ...validOwn, title: 'x' })).status).toBe(400);
  expect((await s.admin('POST', '/admin/products', { ...validOwn, fileIds: 'f1' })).status).toBe(400);
  expect((await s.admin('POST', '/admin/products', { ...validOwn, fileIds: [1] })).status).toBe(400);
  expect((await s.admin('POST', '/admin/products', { ...validOwn, price: -1 })).status).toBe(400);
  const img = `/api/img/admin/${crypto.randomUUID()}.png`;
  const ok = await s.admin('POST', '/admin/products', { ...validOwn, coverUrl: img });
  expect(ok.status).toBe(200);
  expect(((await ok.json()) as { coverUrl: string }).coverUrl).toBe(img);
  expect((await s.admin('POST', '/admin/products', { ...validOwn, coverUrl: `/api/img/7/${crypto.randomUUID()}.png` })).status).toBe(400);
  // publish без buyUrl допустим у своего товара
  expect((await s.admin('POST', '/admin/products', { ...validOwn, buyUrl: null })).status).toBe(200);
});

test('PATCH своего товара: правит и заблокированный, снижение цены discountPending не ставит и курсор не трогает; чужой → 400', async () => {
  const s = marketSetup();
  await s.repo.upsertAuthor(author(7, NOW + DAY));
  s.repo.seed({ products: [
    prod({ id: id(1), price: 500, discountPending: false, discountCursor: 5 }),
    prod({ id: id(2), status: 'blocked' }),
    prod({ id: id(3), authorId: 7, kind: 'external' }),
  ] });
  const r = await s.admin('PATCH', `/admin/products/${id(1)}`, { price: 300, fileIds: ['n1'] });
  expect(r.status).toBe(200);
  expect(await s.repo.getProduct(id(1))).toMatchObject({ price: 300, fileIds: ['n1'], discountPending: false, discountCursor: 5 });
  expect((await s.admin('PATCH', `/admin/products/${id(2)}`, { title: 'Новое имя' })).status).toBe(200);
  expect((await s.repo.getProduct(id(2)))!.title).toBe('Новое имя');
  expect((await s.admin('PATCH', `/admin/products/${id(2)}`, { status: 'published' })).status).toBe(400);
  expect((await s.admin('PATCH', `/admin/products/${id(3)}`, { title: 'Чужой товар' })).status).toBe(400);
  expect((await s.admin('PATCH', `/admin/products/${id(99)}`, { title: 'Нет такого' })).status).toBe(404);
  expect((await s.admin('PATCH', `/admin/products/nope`, { title: 'Нет такого' })).status).toBe(404);
});

test('block/unblock: работает и на уже заблокированных (не пропускает blocked), unblock → draft', async () => {
  const s = marketSetup();
  await s.repo.upsertAuthor(author(7, NOW + DAY));
  s.repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external' }), prod({ id: id(2), status: 'blocked' })] });
  expect((await s.admin('POST', `/admin/products/${id(1)}/block`)).status).toBe(200);
  expect((await s.repo.getProduct(id(1)))!.status).toBe('blocked');
  expect((await s.admin('POST', `/admin/products/${id(1)}/block`)).status).toBe(200); // идемпотентно
  expect((await s.admin('POST', `/admin/products/${id(1)}/unblock`)).status).toBe(200);
  expect((await s.repo.getProduct(id(1)))!.status).toBe('draft');
  expect((await s.admin('POST', `/admin/products/${id(2)}/unblock`)).status).toBe(200);
  expect((await s.admin('POST', `/admin/products/${id(1)}/unblock`)).status).toBe(400); // не заблокирован
  expect((await s.admin('POST', `/admin/products/${id(99)}/block`)).status).toBe(404);
});

test('CRUD разделов, коллекций и услуг', async () => {
  const s = marketSetup();
  const sec = (await (await s.admin('POST', '/admin/sections', { title: 'Шаблоны', emoji: '📚', sort: 2 })).json()) as Section;
  expect(sec).toMatchObject({ title: 'Шаблоны', emoji: '📚', sort: 2 });
  expect((await s.admin('POST', '/admin/sections', { title: '', emoji: '', sort: 0 })).status).toBe(400);
  expect(((await (await s.admin('PATCH', `/admin/sections/${sec.id}`, { title: 'Новые' })).json()) as Section).title).toBe('Новые');
  expect(((await (await s.admin('GET', '/admin/sections')).json()) as Section[]).map((x) => x.id)).toEqual([sec.id]);
  expect((await s.admin('PATCH', `/admin/sections/${id(9)}`, { title: 'Нет' })).status).toBe(404);
  expect((await s.admin('DELETE', `/admin/sections/${sec.id}`)).status).toBe(204);
  expect((await s.admin('DELETE', `/admin/sections/${sec.id}`)).status).toBe(404);

  s.repo.seed({ products: [prod({ id: id(1) })] });
  const col = (await (await s.admin('POST', '/admin/collections', { title: 'Подборка', description: 'д', sort: 1, productIds: [id(1)] })).json()) as Collection;
  expect(col).toMatchObject({ title: 'Подборка', productIds: [id(1)] });
  expect((await s.admin('POST', '/admin/collections', { title: 'Подборка', description: '', sort: 1, productIds: ['bad'] })).status).toBe(400);
  expect(((await (await s.admin('PATCH', `/admin/collections/${col.id}`, { productIds: [] })).json()) as Collection).productIds).toEqual([]);
  expect((await s.admin('DELETE', `/admin/collections/${col.id}`)).status).toBe(204);

  const svc = (await (await s.admin('POST', '/admin/services', { title: 'Аудит', description: 'Разбор', price: 2000, active: true })).json()) as Service;
  expect(svc).toMatchObject({ title: 'Аудит', price: 2000, active: true });
  expect((await s.admin('POST', '/admin/services', { title: 'Аудит', description: '', price: -5, active: true })).status).toBe(400);
  expect(((await (await s.admin('PATCH', `/admin/services/${svc.id}`, { active: false })).json()) as Service).active).toBe(false);
  expect(((await (await s.admin('GET', '/admin/services')).json()) as Service[])).toHaveLength(1);
  await s.repo.upsertAuthor(author(7, NOW + DAY));
  await s.repo.createOrder({ id: id(60), authorId: 7, serviceId: svc.id, comment: '', status: 'paid', result: null, createdAt: NOW });
  expect((await s.admin('DELETE', `/admin/services/${svc.id}`)).status).toBe(409); // есть заказы
});

test('PATCH тарифа: price/days/slots; неверные значения → 400; неизвестный код → 404', async () => {
  const s = marketSetup();
  const t = (await (await s.admin('PATCH', '/admin/tariffs/sub', { price: 900, days: 45 })).json()) as Tariff;
  expect(t).toMatchObject({ code: 'sub', price: 900, days: 45 });
  expect((await s.repo.getTariff('sub'))).toMatchObject({ price: 900, days: 45 });
  expect(((await (await s.admin('PATCH', '/admin/tariffs/top', { slots: null })).json()) as Tariff).slots).toBeNull();
  expect((await s.admin('PATCH', '/admin/tariffs/sub', { price: -1 })).status).toBe(400);
  expect((await s.admin('PATCH', '/admin/tariffs/sub', { days: 1.5 })).status).toBe(400);
  expect((await s.admin('PATCH', '/admin/tariffs/sub', { slots: 'a' })).status).toBe(400);
  expect((await s.admin('PATCH', '/admin/tariffs/zzz', { price: 1 })).status).toBe(404);
});

test('промо без платежа: окно из слотов тарифа (3 занятых баннера → старт после ближайшего конца)', async () => {
  const s = marketSetup();
  s.repo.seed({
    products: [prod({ id: id(1) }), prod({ id: id(2) })],
    promotions: [1, 2, 3].map((n) => ({ id: id(70 + n), productId: id(2), type: 'banner' as const, startsAt: NOW - DAY, endsAt: NOW + n * DAY, paymentId: null })),
  });
  const r = await s.admin('POST', '/admin/promotions', { productId: id(1), type: 'banner', days: 7 });
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ productId: id(1), type: 'banner', startsAt: NOW + DAY, endsAt: NOW + 8 * DAY, paymentId: null });
  const top = await (await s.admin('POST', '/admin/promotions', { productId: id(1), type: 'top', days: 3 })).json();
  expect(top).toMatchObject({ startsAt: NOW, endsAt: NOW + 3 * DAY });
  expect((await s.admin('POST', '/admin/promotions', { productId: id(1), type: 'weird', days: 3 })).status).toBe(400);
  expect((await s.admin('POST', '/admin/promotions', { productId: id(1), type: 'top', days: 0 })).status).toBe(400);
  expect((await s.admin('POST', '/admin/promotions', { productId: id(99), type: 'top', days: 3 })).status).toBe(404);
  expect((await s.admin('POST', '/admin/promotions', { productId: 'bad', type: 'top', days: 3 })).status).toBe(400);
});

test('сводка: выручка по видам за период, продажи своих товаров, новые пользователи и авторы', async () => {
  const s = marketSetup();
  const pay = (n: number, kind: Payment['kind'], amount: number, paidAt: number | null, ref = id(1)): Payment => ({
    id: id(n), userId: 21, kind, refId: ref, amount, status: paidAt === null ? 'pending' : 'paid', prodamusId: null, paidAt, deliveredAt: null,
  });
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Бюджет' }), prod({ id: id(2), title: 'Шаблон' })],
    payments: [
      pay(1, 'purchase', 500, NOW - DAY), pay(2, 'purchase', 500, NOW - 2 * DAY), pay(3, 'purchase', 300, NOW - DAY, id(2)),
      pay(4, 'subscription', 500, NOW - DAY), pay(5, 'promotion', 700, NOW - DAY),
      pay(6, 'purchase', 999, NOW - 40 * DAY), pay(7, 'purchase', 999, null),
    ],
  });
  await s.repo.ensureUser({ id: 31, name: 'a', username: null, source: null });
  await s.repo.upsertAuthor(author(31, NOW + DAY));
  const r = await s.admin('GET', '/admin/summary?days=30');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({
    revenue: { purchase: 1300, subscription: 500, promotion: 700, service: 0 },
    ownSales: [
      { productId: id(1), title: 'Бюджет', count: 2, sum: 1000 },
      { productId: id(2), title: 'Шаблон', count: 1, sum: 300 },
    ],
    newUsers: 2, // 31 и сам админ (ensureUser при запросе)
    newAuthors: 1,
  });
  const wide = (await (await s.admin('GET', '/admin/summary?days=60')).json()) as { revenue: { purchase: number } };
  expect(wide.revenue.purchase).toBe(2299);
  expect((await s.admin('GET', '/admin/summary?days=0')).status).toBe(400);
  expect((await s.admin('GET', '/admin/summary?days=abc')).status).toBe(400);
  expect((await s.admin('GET', '/admin/summary')).status).toBe(200); // по умолчанию 30
});

test('рассылки: count по сегментам без заблокировавших, создание, валидация', async () => {
  const s = marketSetup();
  for (const uid of [1, 2, 3, 4]) await s.repo.ensureUser({ id: uid, name: 'u', username: null, source: null });
  await s.repo.setBotBlocked(4, true);
  await s.repo.upsertAuthor(author(1, NOW + DAY));
  await s.repo.upsertAuthor(author(4, NOW + DAY));
  s.repo.seed({ payments: [{ id: id(1), userId: 2, kind: 'purchase', refId: id(9), amount: 1, status: 'paid', prodamusId: null, paidAt: NOW, deliveredAt: null }] });
  const cnt = async (seg: string) => ((await (await s.admin('GET', `/admin/broadcasts/count?segment=${seg}`)).json()) as { count: number }).count;
  expect(await cnt('all')).toBe(4); // 1, 2, 3 и сам админ
  expect(await cnt('authors')).toBe(1);
  expect(await cnt('buyers')).toBe(1);
  expect((await s.admin('GET', '/admin/broadcasts/count?segment=vip')).status).toBe(400);
  expect((await s.admin('GET', '/admin/broadcasts/count')).status).toBe(400);

  const r = await s.admin('POST', '/admin/broadcasts', { text: 'Привет!', segment: 'authors' });
  expect(r.status).toBe(200);
  const b = (await r.json()) as Broadcast;
  expect(b).toMatchObject({ text: 'Привет!', segment: 'authors', cursor: 0, status: 'running' });
  expect(await s.repo.runningBroadcasts(10)).toHaveLength(1);
  expect((await s.admin('POST', '/admin/broadcasts', { text: '', segment: 'all' })).status).toBe(400);
  expect((await s.admin('POST', '/admin/broadcasts', { text: 'x'.repeat(4001), segment: 'all' })).status).toBe(400);
  expect((await s.admin('POST', '/admin/broadcasts', { text: 'x'.repeat(4000), segment: 'all' })).status).toBe(200);
  expect((await s.admin('POST', '/admin/broadcasts', { text: 'ok', segment: 'vip' })).status).toBe(400);
});

test('админ — бот не вызывается при обычных операциях', async () => {
  const s = marketSetup();
  await s.admin('POST', '/admin/products', validOwn);
  expect(s.bot.calls).toHaveLength(0);
  expect(ADMIN).toBe(99);
});

describe('публикация своего товара требует файлов', () => {
  const MSG = 'Для публикации своего товара нужны файлы';
  const errOf = async (r: Response) => ((await r.json()) as { error: string }).error;

  test('создание published без fileIds или с [] → 400; draft без файлов можно', async () => {
    const s = marketSetup();
    const { fileIds: _f, ...noFiles } = validOwn;
    const r1 = await s.admin('POST', '/admin/products', noFiles);
    expect([r1.status, await errOf(r1)]).toEqual([400, MSG]);
    expect((await s.admin('POST', '/admin/products', { ...validOwn, fileIds: [] })).status).toBe(400);
    expect((await s.admin('POST', '/admin/products', { ...noFiles, status: 'draft' })).status).toBe(200);
  });

  test('PATCH: fileIds [] у published, публикация черновика без файлов → 400; с файлами → 200', async () => {
    const s = marketSetup();
    s.repo.seed({ products: [prod({ id: id(1) }), prod({ id: id(2), status: 'draft', fileIds: [] })] });
    expect((await s.admin('PATCH', `/admin/products/${id(1)}`, { fileIds: [] })).status).toBe(400);
    expect((await s.repo.getProduct(id(1)))!.fileIds).toEqual(['f1']);
    expect((await s.admin('PATCH', `/admin/products/${id(1)}`, { fileIds: [], status: 'draft' })).status).toBe(200);
    expect((await s.admin('PATCH', `/admin/products/${id(2)}`, { status: 'published' })).status).toBe(400);
    expect((await s.admin('PATCH', `/admin/products/${id(2)}`, { status: 'published', fileIds: ['x'] })).status).toBe(200);
  });
});

test('услуга: цена ≥ 1 при создании и правке', async () => {
  const s = marketSetup();
  expect((await s.admin('POST', '/admin/services', { title: 'Аудит', description: '', price: 0, active: true })).status).toBe(400);
  const svc = (await (await s.admin('POST', '/admin/services', { title: 'Аудит', description: '', price: 1, active: true })).json()) as Service;
  expect((await s.admin('PATCH', `/admin/services/${svc.id}`, { price: 0 })).status).toBe(400);
});

test('промо админа: товар должен быть опубликован (draft/blocked → 400)', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), status: 'draft' }), prod({ id: id(2), status: 'blocked' }), prod({ id: id(3) })] });
  for (const n of [1, 2]) expect((await s.admin('POST', '/admin/promotions', { productId: id(n), type: 'top', days: 3 })).status).toBe(400);
  expect((await s.admin('POST', '/admin/promotions', { productId: id(3), type: 'top', days: 3 })).status).toBe(200);
});

test('GET /admin/products: свои товары всех статусов с fileIds, без чужих; GET /admin/tariffs: все четыре', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), authorId: null, kind: 'own', status: 'draft', fileIds: [] }), prod({ id: id(2), authorId: null, kind: 'own', status: 'blocked', fileIds: ['f'] }), prod({ id: id(3), authorId: 1, kind: 'external', buyUrl: 'https://x' })] });
  const list = (await (await s.admin('GET', '/admin/products')).json()) as { id: string; status: string; fileIds: string[] }[];
  expect(list.map((x) => x.id).sort()).toEqual([id(1), id(2)]);
  expect(list.find((x) => x.id === id(2))).toMatchObject({ status: 'blocked', fileIds: ['f'] });
  const t = (await (await s.admin('GET', '/admin/tariffs')).json()) as Tariff[];
  expect(t.map((x) => x.code).sort()).toEqual(['banner', 'mailing', 'sub', 'top']);
});

// --- Непривязанные оплаты ---

const sitePay = (n: number, over: Partial<Payment> = {}): Payment => ({
  id: id(n), userId: null, kind: 'purchase', refId: id(1), amount: 490, status: 'paid', prodamusId: 'p' + n, paidAt: NOW - DAY, deliveredAt: null, ...over,
});
const TAKEN = 'Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.';

test('GET /admin/unclaimed: только оплаты старше суток без пользователя; название товара, «Мини-продукт» без товара', async () => {
  const s = marketSetup();
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Гайд' })],
    payments: [
      sitePay(10, { paidAt: NOW - DAY }), sitePay(11, { paidAt: NOW - DAY + 1 }), sitePay(12, { paidAt: NOW - DAY - 5, refId: id(9) }),
      sitePay(13, { userId: 7 }), sitePay(14, { status: 'pending', paidAt: null }),
    ],
  });
  const r = await s.admin('GET', '/admin/unclaimed');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual([
    { id: id(12), title: 'Мини-продукт', amount: 490, paidAt: NOW - DAY - 5 },
    { id: id(10), title: 'Гайд', amount: 490, paidAt: NOW - DAY },
  ]);
});

test('assign: непривязанная покупка → пользователю 7, файлы ушли ему, delivered: true', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), fileIds: ['f1'] })], payments: [sitePay(10)] });
  await s.repo.ensureUser({ id: 7, name: 'U7', username: null, source: null });
  const r = await s.admin('POST', `/admin/payments/${id(10)}/assign`, { userId: 7 });
  expect([r.status, await r.json()]).toEqual([200, { delivered: true }]);
  expect(s.bot.calls.filter((c) => c.kind === 'files').map((c) => c.chatId)).toEqual([7]);
  expect(await s.repo.getPayment(id(10))).toMatchObject({ userId: 7, deliveredAt: NOW });
});

test('assign: перепривязка выданной покупки с 7 на 8 — файлы уходят 8, /start от 7 получает отказ', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), fileIds: ['f1'] })], payments: [sitePay(10, { userId: 7, deliveredAt: NOW - 100 })] });
  await s.repo.ensureUser({ id: 8, name: 'U8', username: null, source: null });
  expect(await (await s.admin('POST', `/admin/payments/${id(10)}/assign`, { userId: 8 })).json()).toEqual({ delivered: true });
  expect(s.bot.calls.filter((c) => c.kind === 'files').map((c) => c.chatId)).toEqual([8]);
  const code = await claimCode('ls', id(10));
  await s.handle(new Request('http://x/api/bot/webhook', {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 's' },
    body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: 7 }, from: { id: 7, first_name: 'U7' }, text: `/start ${code}` } }),
  }));
  expect(s.bot.calls.filter((c) => c.kind === 'message' && c.chatId === 7).map((c) => (c as { text: string }).text)).toEqual([TAKEN]);
});

test('assign: бот заблокирован или файлов нет → привязка есть, delivered: false', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1), fileIds: ['f1'] }), prod({ id: id(2), fileIds: [] })], payments: [sitePay(10), sitePay(11, { refId: id(2) })] });
  await s.repo.ensureUser({ id: 7, name: 'U7', username: null, source: null });
  s.bot.result = 'blocked';
  expect(await (await s.admin('POST', `/admin/payments/${id(10)}/assign`, { userId: 7 })).json()).toEqual({ delivered: false });
  s.bot.result = 'ok';
  expect(await (await s.admin('POST', `/admin/payments/${id(11)}/assign`, { userId: 7 })).json()).toEqual({ delivered: false });
  expect((await s.repo.getPayment(id(11)))!.userId).toBe(7);
  vi.restoreAllMocks();
});

test('assign: у человека уже есть эта покупка — 409, файлы не уходят, платёж не тронут; сама перепривязываемая оплата не мешает', async () => {
  const s = marketSetup();
  s.repo.seed({
    products: [prod({ id: id(1), fileIds: ['f1'] }), prod({ id: id(2), fileIds: ['f2'] })],
    payments: [sitePay(10), sitePay(11, { userId: 7, refId: id(1), deliveredAt: NOW - 50 }), sitePay(12, { userId: 7, refId: id(2) })],
  });
  await s.repo.ensureUser({ id: 7, name: 'U7', username: null, source: null });
  const r = await s.admin('POST', `/admin/payments/${id(10)}/assign`, { userId: 7 });
  expect([r.status, await r.json()]).toEqual([409, { error: 'У этого человека уже есть эта покупка' }]);
  expect(s.bot.calls).toEqual([]);
  expect((await s.repo.getPayment(id(10)))!.userId).toBeNull();
  // Перепривязка той же оплаты тому же человеку (ему же уже принадлежит) — не дубль самой себя.
  const again = await s.admin('POST', `/admin/payments/${id(12)}/assign`, { userId: 7 });
  expect([again.status, await again.json()]).toEqual([200, { delivered: true }]);
});

test('assign: ошибки — нет пользователя, неверный userId, не покупка / не оплачено, неизвестный и неверный id', async () => {
  const s = marketSetup();
  s.repo.seed({ products: [prod({ id: id(1) })], payments: [sitePay(10), sitePay(11, { kind: 'subscription' }), sitePay(12, { status: 'pending', paidAt: null })] });
  await s.repo.ensureUser({ id: 7, name: 'U7', username: null, source: null });
  const err = async (pid: string, b: unknown) => {
    const r = await s.admin('POST', `/admin/payments/${pid}/assign`, b);
    return [r.status, ((await r.json()) as { error: string }).error];
  };
  expect(await err(id(10), { userId: 98 })).toEqual([400, 'Пользователь ещё не запускал бота']);
  for (const userId of ['7', 0, -1, 1.5, 2 ** 60, null]) expect(await err(id(10), { userId })).toEqual([400, 'Нужен Telegram id']);
  expect(await err(id(10), {})).toEqual([400, 'Нужен Telegram id']);
  expect(await err(id(11), { userId: 7 })).toEqual([400, 'Можно привязать только оплаченную покупку']);
  expect(await err(id(12), { userId: 7 })).toEqual([400, 'Можно привязать только оплаченную покупку']);
  expect((await s.admin('POST', `/admin/payments/${id(404)}/assign`, { userId: 7 })).status).toBe(404);
  expect((await s.admin('POST', '/admin/payments/zzz/assign', { userId: 7 })).status).toBe(404);
  expect((await s.repo.getPayment(id(10)))!.userId).toBeNull();
  expect(s.bot.calls).toEqual([]);
});

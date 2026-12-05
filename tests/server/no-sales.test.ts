// Приложение покупателя не показывает цен и ссылок на оплату; адрес сайта есть только в siteUrl страницы товара.
import { runCron } from '../../server/cron';
import { formatDateMsk } from '../../server/dates';
import { parseUserTag } from '../../server/links';
import type { Payment } from '../../shared/types';
import { author, DAY, id, NOW, prod } from './engagement-setup';
import { marketSetup } from './market-setup';

const SITE = 'https://polka.test';
const BUYER = 7;
const PRODUCT = id(1);
const PRICE_RE = /49137|59137|pay\.author|payform|"price"|"oldPrice"|"buyUrl"/;
const paid = (userId: number, refId: string): Payment => ({
  id: id(300), userId, kind: 'purchase', refId, amount: 49137, status: 'paid', prodamusId: 'x', paidAt: NOW, deliveredAt: NOW,
});

function shop(opts: { siteUrl?: string | null } = {}) {
  const s = marketSetup({ siteUrl: opts.siteUrl === undefined ? SITE : opts.siteUrl });
  s.repo.upsertAuthor(author(11, NOW + DAY));
  s.repo.seed({
    products: [
      prod({ id: PRODUCT, title: 'Гайд', price: 49137, oldPrice: 59137 }),
      prod({ id: id(2), title: 'У автора', authorId: 11, kind: 'external', buyUrl: 'https://pay.author/x', price: 49137, oldPrice: 59137 }),
      prod({ id: id(3), title: 'Скрытый автора', authorId: 11, kind: 'external', status: 'draft', buyUrl: 'https://pay.author/y', price: 49137 }),
    ],
    favorites: [{ userId: BUYER, productId: PRODUCT }],
    payments: [paid(BUYER, id(2))],
  });
  const body = async (path: string, userId = BUYER) => (await s.call('GET', path, userId)).text();
  const json = async (path: string, userId = BUYER) => (await s.call('GET', path, userId)).json();
  return { ...s, body, json };
}

const PATHS = ['/home', '/products', `/products/${PRODUCT}`, `/products/${id(2)}`, '/favorites', '/purchases', '/me'];

test.each(PATHS)('%s без цен и ссылок на оплату', async (path) => {
  expect(await shop().body(path)).not.toMatch(PRICE_RE);
});

test('метка в siteUrl принадлежит тому, кто спросил, и ведёт на страницу товара', async () => {
  const s = shop();
  const { siteUrl } = await s.json(`/products/${PRODUCT}`, 7);
  const u = new URL(siteUrl);
  expect(u.origin + u.pathname).toBe(`${SITE}/p/${PRODUCT}`);
  expect(await parseUserTag('ls', u.searchParams.get('u')!, NOW)).toBe(7);
  const other = new URL((await s.json(`/products/${PRODUCT}`, 8)).siteUrl);
  expect(await parseUserTag('ls', other.searchParams.get('u')!, NOW)).toBe(8);
});

test('выключатель выключен: адреса сайта нет ни в одном ответе, siteUrl null', async () => {
  const s = shop();
  await s.repo.setSiteLinks(false);
  for (const path of PATHS) expect(await s.body(path), path).not.toContain('polka.test');
  expect((await s.json(`/products/${PRODUCT}`)).siteUrl).toBeNull();
});

test('адрес сайта вне siteUrl страницы товара не встречается и при включённом выключателе', async () => {
  const s = shop();
  for (const path of PATHS.filter((p) => !p.startsWith('/products/'))) expect(await s.body(path), path).not.toContain('polka.test');
});

test('siteUrl null: сайта нет, товар куплен, товар не виден в каталоге (в том числе своему автору)', async () => {
  const noSite = shop({ siteUrl: null });
  expect((await noSite.json(`/products/${PRODUCT}`)).siteUrl).toBeNull();
  const s = shop();
  expect((await s.json(`/products/${id(2)}`)).siteUrl).toBeNull(); // куплен
  expect((await s.json(`/products/${id(2)}`, 8)).siteUrl).toMatch(new RegExp(`^${SITE}/p/${id(2)}\\?u=`)); // другому — есть
  expect((await s.json(`/products/${id(3)}`, 11)).siteUrl).toBeNull(); // свой черновик
});

test('сбой чтения выключателя не ломает страницу товара: siteUrl null, ошибка в журнале', async () => {
  const s = shop();
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(s.repo, 'getSiteLinks').mockRejectedValue(new Error('db down'));
  const r = await s.call('GET', `/products/${PRODUCT}`, BUYER);
  expect(r.status).toBe(200);
  expect((await r.json()).siteUrl).toBeNull();
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

test('POST /products/:id/buy больше нет: 404', async () => {
  const s = shop();
  const r = await s.call('POST', `/products/${PRODUCT}/buy`, BUYER);
  expect(r.status).toBe(404);
  expect(await s.repo.pendingPurchase(BUYER, PRODUCT, 0)).toBeNull();
});

test('каталог: сортировки по цене — 400, параметры цены игнорируются', async () => {
  const s = shop();
  for (const sort of ['price_asc', 'price_desc']) expect((await s.call('GET', `/products?sort=${sort}`)).status, sort).toBe(400);
  expect((await s.call('GET', '/products?sort=new')).status).toBe(200);
  const ids = async (qs: string) => ((await s.json(`/products${qs}`)) as { items: { id: string }[] }).items.map((x) => x.id);
  expect(await ids('?minPrice=60000&maxPrice=70000')).toEqual(await ids(''));
  expect((await s.call('GET', '/products?minPrice=abc')).status).toBe(200);
});

test('дисклеймер товара автора не говорит про покупку и оплату', async () => {
  const s = shop();
  const { disclaimer } = await s.json(`/products/${id(2)}`, 8);
  expect(disclaimer).toBe('Площадка не несёт ответственности за товары авторов.');
});

describe('GET/PUT /admin/site-links', () => {
  test('админ читает и меняет, ответ — { on, siteUrl }', async () => {
    const s = shop();
    expect(await (await s.admin('GET', '/admin/site-links')).json()).toEqual({ on: true, siteUrl: SITE });
    const r = await s.admin('PUT', '/admin/site-links', { on: false });
    expect([r.status, await r.json()]).toEqual([200, { on: false, siteUrl: SITE }]);
    expect(await s.repo.getSiteLinks()).toBe(false);
    expect(await (await s.admin('PUT', '/admin/site-links', { on: true })).json()).toEqual({ on: true, siteUrl: SITE });
  });

  test('сайта нет: siteUrl null', async () => {
    const s = shop({ siteUrl: null });
    expect(await (await s.admin('GET', '/admin/site-links')).json()).toEqual({ on: true, siteUrl: null });
  });

  test('не админ: 403, значение прежнее', async () => {
    const s = shop();
    expect((await s.call('GET', '/admin/site-links', BUYER)).status).toBe(403);
    expect((await s.call('PUT', '/admin/site-links', BUYER, { on: false })).status).toBe(403);
    expect(await s.repo.getSiteLinks()).toBe(true);
  });

  test.each([{}, { on: 'yes' }, { on: 1 }, { on: null }, { on: false, x: 1 }, { off: true }])('тело %j → 400, значение прежнее', async (b) => {
    const s = shop();
    expect((await s.admin('PUT', '/admin/site-links', b)).status).toBe(400);
    expect(await s.repo.getSiteLinks()).toBe(true);
  });

  test('другие методы и пути: 404', async () => {
    const s = shop();
    expect((await s.admin('POST', '/admin/site-links', { on: true })).status).toBe(404);
    expect((await s.admin('GET', '/admin/site-links/x')).status).toBe(404);
  });
});

describe('кабинет автора и крон без продаж', () => {
  const AUTHOR = 11;
  test.each([
    ['POST', '/author/subscription'], ['POST', '/author/promotions'], ['GET', '/author/promotions/offer'],
    ['POST', '/author/orders'], ['GET', '/author/orders'], ['GET', '/services'],
  ])('%s %s → 404', async (m, p) => {
    const s = shop();
    expect((await s.call(m, p, AUTHOR, m === 'POST' ? {} : undefined)).status).toBe(404);
  });

  test('свои продвижения автору по-прежнему отдаются', async () => {
    expect((await shop().call('GET', '/author/promotions', AUTHOR)).status).toBe(200);
  });

  test('крон: напоминание автору без призыва оплатить и без кнопки', async () => {
    const s = marketSetup();
    const until = NOW + DAY;
    await s.repo.upsertAuthor(author(21, null, until));
    await runCron(s.deps);
    expect(s.bot.calls).toEqual([
      { kind: 'message', chatId: 21, text: `Подписка заканчивается ${formatDateMsk(until)}. После этого товары скроются из каталога, но не удалятся.`, button: undefined },
    ]);
  });

  test('крон: окончание подписки без призыва оплатить и без кнопки', async () => {
    const s = marketSetup();
    await s.repo.upsertAuthor(author(21, NOW - 3600, null));
    await runCron(s.deps);
    expect(s.bot.calls).toEqual([
      { kind: 'message', chatId: 21, text: 'Подписка закончилась: товары скрыты из каталога, но не удалены.', button: undefined },
    ]);
  });

  test('крон: о скидке на избранное не пишем', async () => {
    const s = marketSetup();
    s.repo.seed({ products: [prod({ id: id(5), price: 200, oldPrice: 300, discountPending: true })], favorites: [{ userId: BUYER, productId: id(5) }] });
    await runCron(s.deps);
    expect(s.bot.calls).toEqual([]);
  });

  test('снижение цены автором и админом не ставит discountPending', async () => {
    const s = shop();
    s.repo.seed({ products: [prod({ id: id(6), authorId: 11, kind: 'external', buyUrl: 'https://t.me/x', price: 500, oldPrice: null, discountPending: false }), prod({ id: id(7), price: 500, oldPrice: null, discountPending: false })] });
    expect((await s.call('PATCH', `/author/products/${id(6)}`, AUTHOR, { price: 400 })).status).toBe(200);
    expect((await s.admin('PATCH', `/admin/products/${id(7)}`, { price: 400 })).status).toBe(200);
    expect((await s.repo.getProduct(id(6)))!.discountPending).toBe(false);
    expect((await s.repo.getProduct(id(7)))!.discountPending).toBe(false);
  });
});

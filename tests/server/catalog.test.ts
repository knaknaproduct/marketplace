import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import type { ProductRow } from '../../server/repo';
import { FakeBot, FakeMailer, signInitData } from '../helpers';

const TOKEN = '123:abc';
const NOW = 1_700_000_000;
const DAY = 86_400;
const DISCLAIMER = 'Площадка не несёт ответственности за товары авторов. Покупка и оплата — напрямую у автора.';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SEC = id(900);
const SEC2 = id(901);

const author = (userId: number, trialUntil: number | null, paidUntil: number | null = null) => ({
  userId, displayName: 'Автор' + userId, avatarUrl: null, contactUrl: 'https://t.me/a' + userId,
  trialUntil, paidUntil, remindedFor: null, expiredNotifiedFor: null,
});

let n = 0;
const prod = (over: Partial<ProductRow> & { id: string }): ProductRow => ({
  authorId: null, sectionId: SEC, title: 'Товар', summary: '', description: 'd', coverUrl: null, previewUrls: [],
  price: 100, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null, status: 'published',
  createdAt: NOW - 1000 - ++n, fileIds: ['f1'], discountPending: true, discountCursor: 0, ...over,
});

function setup() {
  const repo = new MemoryRepo(() => NOW);
  const handle = makeHandler({
    repo, bot: new FakeBot(), botToken: TOKEN, now: () => NOW, adminIds: [],
    prodamus: { shopUrl: '', secret: '' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  });
  const get = async (path: string, userId = 1) =>
    handle(new Request('http://x/api' + path, {
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW) },
    }));
  return { repo, get };
}

/** Сид: 2 товара владельца, 2 активного автора (11), 1 истёкшего (12), 1 черновик автора 11. */
async function seeded() {
  const s = setup();
  await s.repo.upsertAuthor(author(11, NOW + DAY));
  await s.repo.upsertAuthor(author(12, NOW - DAY, NOW - 1));
  s.repo.seed({
    sections: [{ id: SEC, title: 'Раздел', emoji: '📚', sort: 1 }],
    products: [
      prod({ id: id(1), title: 'Владелец старый', createdAt: NOW - 500 }),
      prod({ id: id(2), title: 'Владелец новый', createdAt: NOW - 100 }),
      prod({ id: id(3), authorId: 11, kind: 'external', title: 'Автор свежий', summary: 'Шаблон Бюджет семьи', createdAt: NOW - 50 }),
      prod({ id: id(4), authorId: 11, kind: 'external', title: 'Автор топ', createdAt: NOW - 900 }),
      prod({ id: id(5), authorId: 12, kind: 'external', title: 'Истёкший', createdAt: NOW - 10 }),
      prod({ id: id(6), authorId: 11, kind: 'external', title: 'Черновик', status: 'draft', createdAt: NOW - 5 }),
    ],
    promotions: [
      { id: id(70), productId: id(4), type: 'top', startsAt: NOW - DAY, endsAt: NOW + DAY, paymentId: null },
    ],
  });
  return s;
}

const ids = (cards: { id: string }[]) => cards.map((c) => c.id);

test('sort=default: топ → владелец → остальные по новизне; истёкший и черновик скрыты', async () => {
  const { get } = await seeded();
  const r = await get(`/products?section=${SEC}`);
  const body = await r.json();
  expect(ids(body.items)).toEqual([id(4), id(2), id(1), id(3)]);
  expect(body.next).toBeNull();
  expect(body.items.map((c: { badge: string | null }) => c.badge)).toEqual(['top', 'own', 'own', null]);
});

test('Review Focus 3: истёкший автор и черновик не видны нигде, карточка 404 чужому и 200 автору', async () => {
  const { repo, get } = await seeded();
  repo.seed({
    collections: [{ id: id(80), title: 'К', description: '', sort: 1, productIds: [id(5), id(6), id(3)] }],
    promotions: [{ id: id(71), productId: id(5), type: 'banner', startsAt: null, endsAt: NOW + DAY, paymentId: null }],
  });
  const home = await (await get('/home')).json();
  const all = JSON.stringify(home);
  expect(all).not.toContain(id(5));
  expect(all).not.toContain(id(6));
  expect(ids(home.collections[0].products)).toEqual([id(3)]);
  expect(home.banners).toEqual([]);

  const list = await (await get('/products')).json();
  expect(ids(list.items)).not.toContain(id(5));
  expect(ids(list.items)).not.toContain(id(6));

  const sim = await (await get(`/products/${id(1)}`)).json();
  expect(ids(sim.similar)).not.toContain(id(5));
  expect(ids(sim.similar)).not.toContain(id(6));

  expect((await get(`/products/${id(5)}`, 1)).status).toBe(404);
  expect((await get(`/products/${id(5)}`, 12)).status).toBe(200);
  expect((await get(`/products/${id(6)}`, 1)).status).toBe(404);
  expect((await get(`/products/${id(6)}`, 11)).status).toBe(200);
  expect((await get('/products/not-a-uuid')).status).toBe(404);
  expect((await get(`/products/${id(999)}`)).status).toBe(404);
});

test('поиск q без учёта регистра по title и summary; пустой q — без фильтра; спецсимволы буквальны', async () => {
  const { repo, get } = await seeded();
  repo.seed({ products: [prod({ id: id(7), title: '100% готово_к' })] });
  const r = await (await get(`/products?q=${encodeURIComponent('  БЮДЖЕТ ')}`)).json();
  expect(ids(r.items)).toEqual([id(3)]);
  const t = await (await get(`/products?q=${encodeURIComponent('влад')}`)).json();
  expect(ids(t.items)).toEqual([id(2), id(1)]);
  expect(ids((await (await get('/products?q=%25')).json()).items)).toEqual([id(7)]);
  expect((await (await get('/products?q=')).json()).items.length).toBe(5);
  expect((await get(`/products?q=${'я'.repeat(101)}`)).status).toBe(400);
});

test('фильтры, сортировки и страницы по 20', async () => {
  const { repo, get } = await seeded();
  repo.seed({
    products: Array.from({ length: 25 }, (_, i) =>
      prod({ id: id(100 + i), sectionId: SEC2, price: 1000 + i, format: i % 2 ? 'audio' : 'pdf', createdAt: NOW - 2000 + i })),
  });
  const p1 = await (await get(`/products?section=${SEC2}&sort=price_desc`)).json();
  expect(p1.items).toHaveLength(20);
  expect(p1.items[0].id).toBe(id(124));
  expect(p1.next).toBe(20);
  const p2 = await (await get(`/products?section=${SEC2}&sort=price_desc&offset=20`)).json();
  expect(p2.items).toHaveLength(5);
  expect(p2.next).toBeNull();
  const asc = await (await get(`/products?section=${SEC2}&sort=price_asc`)).json();
  expect(asc.items[0].id).toBe(id(100));
  const nw = await (await get(`/products?section=${SEC2}&sort=new`)).json();
  expect(nw.items[0].id).toBe(id(124));
  const f = await (await get(`/products?section=${SEC2}&format=audio&minPrice=1003&maxPrice=1007`)).json();
  expect(ids(f.items).sort()).toEqual([id(103), id(105), id(107)]);
});

test('неверные параметры → 400 с русским сообщением', async () => {
  const { get } = await seeded();
  for (const qs of ['sort=bogus', 'format=exe', 'minPrice=abc', 'maxPrice=-5', 'offset=-1', 'offset=1.5', 'section=zzz']) {
    const r = await get('/products?' + qs);
    expect(r.status, qs).toBe(400);
    expect((await r.json()).error).toMatch(/[а-яА-Я]/);
  }
});

test('карточка: similar ≤ 6, без себя, сначала владелец того же раздела; чужие разделы не попадают', async () => {
  const { repo, get } = await seeded();
  repo.seed({
    products: [
      ...Array.from({ length: 6 }, (_, i) => prod({ id: id(200 + i), authorId: 11, kind: 'external', createdAt: NOW - 3000 + i })),
      prod({ id: id(210), sectionId: SEC2 }),
    ],
  });
  const p = await (await get(`/products/${id(3)}`)).json();
  expect(p.similar).toHaveLength(6);
  expect(ids(p.similar)).not.toContain(id(3));
  expect(ids(p.similar)).not.toContain(id(210));
  expect(ids(p.similar).slice(0, 2)).toEqual([id(2), id(1)]);
  const lone = await (await get(`/products/${id(210)}`)).json();
  expect(lone.similar).toEqual([]);
});

test('disclaimer у external, null у own; fileIds/discountPending не отдаются; автор, isFavorite, purchased; событие view', async () => {
  const { repo, get } = await seeded();
  repo.seed({
    favorites: [{ userId: 1, productId: id(3) }],
    payments: [
      { id: id(300), userId: 1, kind: 'purchase', refId: id(3), amount: 100, status: 'paid', prodamusId: null, paidAt: NOW, deliveredAt: null },
      { id: id(301), userId: 2, kind: 'purchase', refId: id(3), amount: 100, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null },
    ],
  });
  const ext = await get(`/products/${id(3)}`);
  const raw = await ext.text();
  expect(raw).not.toContain('fileIds');
  expect(raw).not.toContain('discountPending');
  const e = JSON.parse(raw);
  expect(e.disclaimer).toBe(DISCLAIMER);
  expect(e.author).toEqual({ name: 'Автор11', contactUrl: 'https://t.me/a11' });
  expect(e.isFavorite).toBe(true);
  expect(e.purchased).toBe(true);
  const other = await (await get(`/products/${id(3)}`, 2)).json();
  expect(other.isFavorite).toBe(false);
  expect(other.purchased).toBe(false);
  const own = await (await get(`/products/${id(1)}`)).json();
  expect(own.disclaimer).toBeNull();
  expect(own.author).toBeNull();
  expect(repo.events().filter((x) => x.type === 'view' && x.productId === id(3))).toHaveLength(2);
  // автор собственные просмотры не накручивает
  await get(`/products/${id(3)}`, 11);
  expect(repo.events().filter((x) => x.productId === id(3))).toHaveLength(2);
});

test('banners: активные промо banner (включая без платежа); истёкшие и будущие не учитываются; fresh — 10 новых', async () => {
  const { repo, get } = await seeded();
  repo.seed({
    promotions: [
      { id: id(72), productId: id(1), type: 'banner', startsAt: null, endsAt: NOW + DAY, paymentId: null },
      { id: id(73), productId: id(2), type: 'banner', startsAt: NOW - DAY, endsAt: NOW, paymentId: null },
      { id: id(74), productId: id(3), type: 'banner', startsAt: NOW - DAY, endsAt: NOW - 1, paymentId: id(300) },
      { id: id(75), productId: id(4), type: 'banner', startsAt: NOW + 10, endsAt: NOW + DAY, paymentId: null },
    ],
    products: Array.from({ length: 12 }, (_, i) => prod({ id: id(400 + i), createdAt: NOW - 20 - i })),
  });
  const home = await (await get('/home')).json();
  expect(ids(home.banners)).toEqual([id(1)]);
  expect(home.sections).toHaveLength(1);
  expect(home.fresh).toHaveLength(10);
  expect(home.fresh[0].id).toBe(id(400)); // самый новый видимый
  expect(ids(home.fresh)).not.toContain(id(5));
  expect(JSON.stringify(home)).not.toContain('fileIds');
});

test('сбой addEvent не превращает карточку в 500', async () => {
  const { repo, get } = await seeded();
  repo.addEvent = async () => {
    throw new Error('db down');
  };
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await get(`/products/${id(1)}`);
  expect(r.status).toBe(200);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

test('потолок выборки: при превышении отбрасываются самые старые', async () => {
  const repo = new MemoryRepo(() => NOW, 3);
  repo.seed({
    products: [1, 2, 3, 4].map((i) => prod({ id: id(500 + i), createdAt: NOW - 100 + i })),
  });
  const rows = await repo.listVisibleProducts({}, NOW);
  expect(rows.map((r) => r.id)).toEqual([id(504), id(503), id(502)]);
});

test('карточки несут имя автора: товар автора — имя, товар владельца — null (список, главная, похожие)', async () => {
  const { get } = await seeded();
  const byTitle = (items: { title: string; author: string | null }[]) => Object.fromEntries(items.map((c) => [c.title, c.author]));
  const list = await (await get(`/products?section=${SEC}`)).json();
  expect(byTitle(list.items)).toEqual({ 'Автор топ': 'Автор11', 'Автор свежий': 'Автор11', 'Владелец новый': null, 'Владелец старый': null });
  const home = await (await get('/home')).json();
  expect(home.fresh.find((c: { id: string }) => c.id === id(3)).author).toBe('Автор11');
  expect(home.fresh.find((c: { id: string }) => c.id === id(1)).author).toBeNull();
  const page = await (await get(`/products/${id(1)}`)).json();
  expect(byTitle(page.similar)['Автор свежий']).toBe('Автор11');
});

test('getAuthors падает → /home и /products отдают 200, author = null', async () => {
  const { repo, get } = await seeded();
  repo.getAuthors = async () => {
    throw new Error('db down');
  };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const home = await get('/home');
  expect(home.status).toBe(200);
  expect((await home.json()).fresh.find((c: { id: string }) => c.id === id(3)).author).toBeNull();
  const list = await get(`/products?section=${SEC}`);
  expect(list.status).toBe(200);
  expect((await list.json()).items.every((c: { author: string | null }) => c.author === null)).toBe(true);
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

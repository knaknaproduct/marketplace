import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { FakeBot, FakeMailer, signInitData } from '../helpers';
import { author, DAY, id, NOW, prod, TOKEN } from './engagement-setup';

const SECTION = id(900);
const COVER = '/api/img/7/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
const valid = {
  title: 'Чек-лист запуска', summary: 'Короткое описание товара', description: 'Длинное описание', sectionId: SECTION,
  price: 500, oldPrice: null, format: 'pdf', buyUrl: 'https://t.me/shop', coverUrl: COVER, previewUrls: [], status: 'draft',
};

function setup(adminIds: number[] = []) {
  const repo = new MemoryRepo(() => NOW);
  repo.seed({ sections: [{ id: SECTION, title: 'Раздел', emoji: '📘', sort: 1 }] });
  const handle = makeHandler({
    repo, bot: new FakeBot(), botToken: TOKEN, now: () => NOW, adminIds,
    prodamus: { shopUrl: '', secret: '' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  });
  const raw = async (method: string, path: string, userId: number, init: { body?: BodyInit; headers?: Record<string, string>; startParam?: string } = {}) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: {
        'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW, init.startParam ? { start_param: init.startParam } : {}),
        ...init.headers,
      },
      body: init.body,
    }));
  const call = (method: string, path: string, userId: number, body?: unknown) =>
    raw(method, path, userId, { body: body === undefined ? undefined : JSON.stringify(body) });
  const makeAuthor = (userId: number) => repo.upsertAuthor(author(userId, NOW + 10 * DAY));
  return { repo, handle, raw, call, makeAuthor };
}

describe('POST /api/author', () => {
  test('создаёт автора без триала; повтор меняет только имя и контакт', async () => {
    const { call, repo } = setup();
    const r = await call('POST', '/author', 7, { displayName: 'Иван', contactUrl: 'https://t.me/ivan' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      userId: 7, displayName: 'Иван', avatarUrl: null, contactUrl: 'https://t.me/ivan', trialUntil: null, paidUntil: null,
    });
    await repo.upsertAuthor({ ...(await repo.getAuthor(7))!, paidUntil: 123, remindedFor: 5 });
    await call('POST', '/author', 7, { displayName: 'Иван 2', contactUrl: 'https://t.me/ivan2' });
    expect(await repo.getAuthor(7)).toMatchObject({ displayName: 'Иван 2', contactUrl: 'https://t.me/ivan2', paidUntil: 123, remindedFor: 5 });
  });

  test('сохранение профиля не затирает оплату, пришедшую между чтением и записью', async () => {
    const { call, repo } = setup();
    await repo.upsertAuthor({ ...author(7, NOW + 10 * DAY), paidUntil: 100 });
    const orig = repo.getAuthor.bind(repo);
    repo.getAuthor = async (id: number) => {
      const r = await orig(id);
      await repo.extendAuthorPaid(id, 30, NOW); // вебхук оплаты прилетает после чтения профиля
      return r;
    };
    const r = await call('POST', '/author', 7, { displayName: 'Новое имя', contactUrl: 'https://t.me/n' });
    expect(r.status).toBe(200);
    const after = (await orig(7))!;
    expect(after.displayName).toBe('Новое имя');
    expect(after.paidUntil).toBeGreaterThan(NOW + 29 * DAY);
  });

  test('промо-ссылка trialDays=30 → trialUntil=now+2592000; повтор не продлевает', async () => {
    const { raw, repo } = setup();
    repo.seed({ promoLinks: [{ code: 'promo30', label: 'x', trialDays: 30, createdAt: 1 }] });
    const body = JSON.stringify({ displayName: 'Иван', contactUrl: 'https://t.me/ivan' });
    const r = await raw('POST', '/author', 7, { body, startParam: 'r_promo30' });
    expect((await r.json()).trialUntil).toBe(NOW + 2_592_000);
    const again = await raw('POST', '/author', 7, { body });
    expect((await again.json()).trialUntil).toBe(NOW + 2_592_000);
    expect((await repo.getAuthor(7))!.trialUntil).toBe(NOW + 2_592_000);
  });

  test('неизвестная ссылка и trialDays=0 → trialUntil null', async () => {
    const { raw, repo } = setup();
    repo.seed({ promoLinks: [{ code: 'zero', label: '', trialDays: 0, createdAt: 1 }] });
    const body = JSON.stringify({ displayName: 'Иван', contactUrl: 'https://t.me/ivan' });
    expect((await (await raw('POST', '/author', 7, { body, startParam: 'r_zero' })).json()).trialUntil).toBeNull();
    expect((await (await raw('POST', '/author', 8, { body, startParam: 'r_nope' })).json()).trialUntil).toBeNull();
  });

  test('валидация имени и contactUrl', async () => {
    const { call } = setup();
    for (const b of [
      { displayName: 'И', contactUrl: 'https://t.me/x' },
      { displayName: 'И'.repeat(61), contactUrl: 'https://t.me/x' },
      { displayName: 'Иван', contactUrl: 'http://t.me/x' },
      { displayName: 'Иван', contactUrl: 'javascript:alert(1)' },
      { displayName: 'Иван', contactUrl: 'https://u:p@t.me/x' },
      { displayName: 'Иван' },
    ]) expect((await call('POST', '/author', 7, b)).status).toBe(400);
  });
});

describe('товары автора', () => {
  test('не-автор → 403 на всех маршрутах кабинета', async () => {
    const { call } = setup();
    expect((await call('GET', '/author/products', 5)).status).toBe(403);
    expect((await call('POST', '/author/products', 5, valid)).status).toBe(403);
    expect((await call('PATCH', `/author/products/${id(1)}`, 5, {})).status).toBe(403);
    expect((await call('DELETE', `/author/products/${id(1)}`, 5)).status).toBe(403);
    expect((await call('GET', '/author/stats?days=7', 5)).status).toBe(403);
  });

  test('создание: kind=external, свой authorId, лишние поля игнорируются; в ответе нет fileIds', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    const r = await call('POST', '/author/products', 7, { ...valid, kind: 'own', authorId: 99, fileIds: ['x'], id: id(5), discountPending: true });
    expect(r.status).toBe(200);
    const p = await r.json();
    expect(p).toMatchObject({ kind: 'external', authorId: 7, status: 'draft', title: 'Чек-лист запуска', createdAt: NOW });
    expect(p.id).not.toBe(id(5));
    expect(p).not.toHaveProperty('fileIds');
    expect(p).not.toHaveProperty('discountPending');
    expect(await repo.getProduct(p.id)).toMatchObject({ fileIds: [], discountPending: false, authorId: 7, kind: 'external' });
  });

  test('список: только свои, все статусы', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [
      prod({ id: id(1), authorId: 7, kind: 'external', status: 'draft' }),
      prod({ id: id(2), authorId: 7, kind: 'external', status: 'blocked' }),
      prod({ id: id(3), authorId: 8, kind: 'external' }),
      prod({ id: id(4) }),
    ] });
    const list = await (await call('GET', '/author/products', 7)).json();
    expect(list.map((p: { id: string }) => p.id).sort()).toEqual([id(1), id(2)]);
    expect(list[0]).not.toHaveProperty('fileIds');
  });

  test('валидация полей создания → 400', async () => {
    const { call, makeAuthor } = setup();
    await makeAuthor(7);
    const bads: Record<string, unknown>[] = [
      { title: 'ab' }, { title: 'a'.repeat(121) }, { summary: 'коротко' }, { summary: 'a'.repeat(301) },
      { description: 'a'.repeat(5001) }, { sectionId: id(1) }, { sectionId: 'not-uuid' },
      { price: -1 }, { price: 100001 }, { price: 1.5 }, { price: '5' },
      { oldPrice: 500 }, { oldPrice: 100 }, { format: 'zip' },
      { status: 'blocked' }, { status: 'weird' },
      { buyUrl: 'javascript:alert(1)' }, { buyUrl: 'http://t.me/x' }, { buyUrl: 'https://u:p@t.me/x' },
      { buyUrl: 'https://t.me/' + 'a'.repeat(500) }, { buyUrl: 'https:' }, { buyUrl: 5 },
      { coverUrl: 'https://evil.example/x.png' }, { coverUrl: '/api/img/../x.png' },
      { previewUrls: [COVER, COVER, COVER, COVER] }, { previewUrls: ['https://evil/x.png'] }, { previewUrls: 'x' },
      { status: 'published', buyUrl: null },
    ];
    for (const over of bads) {
      const r = await call('POST', '/author/products', 7, { ...valid, ...over });
      expect([JSON.stringify(over), r.status]).toEqual([JSON.stringify(over), 400]);
    }
    expect((await call('POST', '/author/products', 7, { title: 'Только заголовок' })).status).toBe(400);
  });

  test('допустимые значения: https://t.me/x, sectionId null, oldPrice > price, 3 превью, price 0', async () => {
    const { call, makeAuthor } = setup();
    await makeAuthor(7);
    const ok = await call('POST', '/author/products', 7, {
      ...valid, status: 'published', sectionId: null, price: 0, oldPrice: 1, previewUrls: [COVER, COVER, COVER],
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: 'published', sectionId: null, price: 0, oldPrice: 1 });
  });

  test('PATCH чужого или несуществующего товара → 404, DELETE → 404', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    await makeAuthor(8);
    repo.seed({ products: [prod({ id: id(1), authorId: 8, kind: 'external' }), prod({ id: id(2) })] });
    for (const pid of [id(1), id(2), id(3), 'not-uuid']) {
      expect((await call('PATCH', `/author/products/${pid}`, 7, { title: 'Взлом заголовка' })).status).toBe(404);
      expect((await call('DELETE', `/author/products/${pid}`, 7)).status).toBe(404);
    }
    expect((await repo.getProduct(id(1)))!.title).toBe('Товар');
  });

  test('PATCH меняет поля, игнорирует kind/authorId/fileIds/createdAt', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', status: 'draft', buyUrl: 'https://t.me/x', fileIds: [] })] });
    const r = await call('PATCH', `/author/products/${id(1)}`, 7, {
      title: 'Новый заголовок', kind: 'own', authorId: 99, fileIds: ['z'], createdAt: 5, status: 'published',
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ title: 'Новый заголовок', status: 'published', kind: 'external', authorId: 7, createdAt: NOW - 1000 });
    expect(await repo.getProduct(id(1))).toMatchObject({ fileIds: [] });
  });

  test('PATCH: публикация без buyUrl → 400; status:blocked → 400', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', status: 'draft', buyUrl: null })] });
    expect((await call('PATCH', `/author/products/${id(1)}`, 7, { status: 'published' })).status).toBe(400);
    expect((await call('PATCH', `/author/products/${id(1)}`, 7, { status: 'blocked' })).status).toBe(400);
    expect((await call('PATCH', `/author/products/${id(1)}`, 7, { status: 'published', buyUrl: 'https://t.me/x' })).status).toBe(200);
  });

  test('заблокированный товар: любой PATCH → 400, ничего не меняется', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', status: 'blocked', buyUrl: 'https://t.me/x' })] });
    for (const b of [{ status: 'published' }, { status: 'draft' }, { title: 'Исправил заголовок' }]) {
      expect((await call('PATCH', `/author/products/${id(1)}`, 7, b)).status).toBe(400);
    }
    expect(await repo.getProduct(id(1))).toMatchObject({ status: 'blocked', title: 'Товар' });
  });

  test('заблокировали между чтением и записью → 400, статус blocked не затёрт', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', buyUrl: 'https://t.me/x' })] });
    const orig = repo.updateProduct.bind(repo);
    repo.updateProduct = async (aid, pid, patch) => {
      await repo.seed({ products: [{ ...(await repo.getProduct(pid))!, status: 'blocked' }] }); // админ блокирует
      return orig(aid, pid, patch);
    };
    const r = await call('PATCH', `/author/products/${id(1)}`, 7, { title: 'Новый заголовок' });
    expect(r.status).toBe(400);
    expect(await repo.getProduct(id(1))).toMatchObject({ status: 'blocked', title: 'Товар' });
  });

  test('PATCH пишет только присланные ключи: конкурентные правки других полей не затираются', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', buyUrl: 'https://t.me/x', price: 500 })] });
    const orig = repo.updateProduct.bind(repo);
    let patchSeen: object = {};
    repo.updateProduct = async (aid, pid, patch) => {
      patchSeen = patch;
      await orig(aid, pid, { description: 'правка из другого окна', price: 450 });
      return orig(aid, pid, patch);
    };
    const r = await call('PATCH', `/author/products/${id(1)}`, 7, { title: 'Новый заголовок', kind: 'own' });
    expect(r.status).toBe(200);
    expect(patchSeen).toEqual({ title: 'Новый заголовок' });
    expect(await repo.getProduct(id(1))).toMatchObject({ title: 'Новый заголовок', description: 'правка из другого окна', price: 450, status: 'published' });
  });

  test('coverUrl/previewUrls только из своих загрузок (/api/img/<свой id>/)', async () => {
    const { call, makeAuthor } = setup();
    await makeAuthor(7);
    const foreign = '/api/img/8/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
    const adminImg = '/api/img/admin/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
    for (const over of [{ coverUrl: foreign }, { coverUrl: adminImg }, { previewUrls: [COVER, foreign] }]) {
      expect((await call('POST', '/author/products', 7, { ...valid, ...over })).status).toBe(400);
    }
  });

  test('buyUrl сохраняется нормализованным (u.href)', async () => {
    const { call, makeAuthor } = setup();
    await makeAuthor(7);
    const r = await call('POST', '/author/products', 7, { ...valid, buyUrl: 'https://T.me' });
    expect((await r.json()).buyUrl).toBe('https://t.me/');
  });

  test('снижение цены у published ставит discountPending, повышение и draft — нет', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    const base = { authorId: 7, kind: 'external' as const, buyUrl: 'https://t.me/x', discountPending: false, discountCursor: 0, price: 500 };
    repo.seed({ products: [
      prod({ ...base, id: id(1) }), prod({ ...base, id: id(2) }), prod({ ...base, id: id(3), status: 'draft' }),
    ] });
    await call('PATCH', `/author/products/${id(1)}`, 7, { price: 400 });
    await call('PATCH', `/author/products/${id(2)}`, 7, { price: 600 });
    await call('PATCH', `/author/products/${id(3)}`, 7, { price: 100 });
    expect((await repo.getProduct(id(1)))!.discountPending).toBe(true);
    expect((await repo.getProduct(id(2)))!.discountPending).toBe(false);
    expect((await repo.getProduct(id(3)))!.discountPending).toBe(false);
  });

  test('PATCH: цена выше старой цены → 400', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external', buyUrl: 'https://t.me/x', price: 500, oldPrice: 800 })] });
    expect((await call('PATCH', `/author/products/${id(1)}`, 7, { price: 900 })).status).toBe(400);
    expect((await call('PATCH', `/author/products/${id(1)}`, 7, { price: 900, oldPrice: null })).status).toBe(200);
  });

  test('DELETE: FK-нарушение 23503 (продвижение появилось после проверки) → 409', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [prod({ id: id(1), authorId: 7, kind: 'external' })] });
    repo.deleteProduct = async () => { throw Object.assign(new Error('fk'), { code: '23503' }); };
    const r = await call('DELETE', `/author/products/${id(1)}`, 7);
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe('У товара есть продвижения — его можно снять с публикации');
  });

  test('DELETE: свой → 204 и удалён; с продвижением → 409 и остаётся', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({
      products: [prod({ id: id(1), authorId: 7, kind: 'external' }), prod({ id: id(2), authorId: 7, kind: 'external' })],
      promotions: [{ id: id(50), productId: id(2), type: 'top', startsAt: null, endsAt: NOW + 5, paymentId: null }],
    });
    expect((await call('DELETE', `/author/products/${id(1)}`, 7)).status).toBe(204);
    expect(await repo.getProduct(id(1))).toBeNull();
    const r = await call('DELETE', `/author/products/${id(2)}`, 7);
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe('У товара есть продвижения — его можно снять с публикации');
    expect(await repo.getProduct(id(2))).not.toBeNull();
  });
});

describe('картинки', () => {
  const png = (n: number) => new Uint8Array(n).fill(7);
  const upload = (s: ReturnType<typeof setup>, userId: number, bytes: Uint8Array, type = 'image/png', q = 'type=cover') =>
    s.raw('POST', `/author/images?${q}`, userId, { body: bytes as BodyInit, headers: { 'content-type': type } });

  test('автор: загрузка → url, путь images/<userId>/<uuid>.png; отдача без авторизации с кэшем', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const r = await upload(s, 7, png(100));
    expect(r.status).toBe(200);
    const { url } = await r.json();
    expect(url).toMatch(/^\/api\/img\/7\/[0-9a-f-]{36}\.png$/);
    const get = await s.handle(new Request('http://x' + url)); // без x-init-data
    expect(get.status).toBe(200);
    expect(get.headers.get('content-type')).toBe('image/png');
    expect(get.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(png(100));
  });

  test('тип по content-type: jpeg → .jpg, webp → .webp; параметры content-type допустимы', async () => {
    const s = setup();
    await s.makeAuthor(7);
    expect((await (await upload(s, 7, png(5), 'image/jpeg', 'type=preview')).json()).url).toMatch(/\.jpg$/);
    expect((await (await upload(s, 7, png(5), 'image/webp; charset=binary')).json()).url).toMatch(/\.webp$/);
  });

  test('админ без профиля автора, ?for=admin → images/admin/', async () => {
    const s = setup([1]);
    const { url } = await (await upload(s, 1, png(10), 'image/png', 'type=cover&for=admin')).json();
    expect(url).toMatch(/^\/api\/img\/admin\/[0-9a-f-]{36}\.png$/);
  });

  test('админ, он же автор: ?for=admin → admin/, без — своя папка; обложка из кабинета принимается', async () => {
    const s = setup([1]);
    await s.makeAuthor(1);
    const own = (await (await upload(s, 1, png(10))).json()).url as string;
    expect(own).toMatch(/^\/api\/img\/1\/[0-9a-f-]{36}\.png$/);
    const adm = (await (await upload(s, 1, png(10), 'image/png', 'type=cover&for=admin')).json()).url as string;
    expect(adm).toMatch(/^\/api\/img\/admin\//);
    const base = { ...valid, coverUrl: own };
    expect((await s.call('POST', '/author/products', 1, base)).status).toBe(200);
  });

  test('?for=admin не-админу игнорируется → своя папка', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const { url } = await (await upload(s, 7, png(10), 'image/png', 'type=cover&for=admin')).json();
    expect(url).toMatch(/^\/api\/img\/7\//);
  });

  test('не автор и не админ → 403', async () => {
    const s = setup();
    expect((await upload(s, 5, png(10))).status).toBe(403);
  });

  test('2 МБ ровно → 200; 2 МБ + 1 байт → 413 (считаем реальные байты, Content-Length не доверяем)', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const MB2 = 2 * 1024 * 1024;
    expect((await upload(s, 7, png(MB2))).status).toBe(200);
    const big = await upload(s, 7, png(MB2 + 1));
    expect(big.status).toBe(413);
    expect((await big.json()).error).toBe('Файл больше 2 МБ');
    const lie = await s.raw('POST', '/author/images?type=cover', 7, {
      body: png(MB2 + 1) as BodyInit, headers: { 'content-type': 'image/png', 'content-length': '10' },
    });
    expect(lie.status).toBe(413);
  });

  test('image/gif и отсутствие типа → 415; неверный type → 400; пустое тело → 400', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const gif = await upload(s, 7, png(10), 'image/gif');
    expect(gif.status).toBe(415);
    expect((await gif.json()).error).toBe('Допустимы JPEG, PNG или WebP');
    expect((await s.raw('POST', '/author/images?type=cover', 7, { body: png(10) as BodyInit })).status).toBe(415);
    expect((await upload(s, 7, png(10), 'image/png', 'type=avatar')).status).toBe(400);
    expect((await upload(s, 7, png(10), 'image/png', '')).status).toBe(400);
    expect((await upload(s, 7, png(0))).status).toBe(400);
  });

  test('отдача: content-type по расширению пути, nosniff', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const { url } = await (await upload(s, 7, png(5), 'image/webp')).json();
    const get = await s.handle(new Request('http://x' + url));
    expect(get.headers.get('content-type')).toBe('image/webp');
    expect(get.headers.get('x-content-type-options')).toBe('nosniff');
  });

  test('GET /api/img: неверный путь и отсутствующий файл → 404', async () => {
    const s = setup();
    const u = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    for (const p of ['/api/img/7/x.png', `/api/img/7/${u}.gif`, `/api/img/abc/${u}.png`, `/api/img/7/${u}.png`, `/api/img/7/${u}.png/x`, '/api/img/']) {
      expect([p, (await s.handle(new Request('http://x' + p))).status]).toEqual([p, 404]);
    }
  });

  test('загруженная картинка принимается как coverUrl', async () => {
    const s = setup();
    await s.makeAuthor(7);
    const { url } = await (await upload(s, 7, png(10))).json();
    expect((await s.call('POST', '/author/products', 7, { ...valid, coverUrl: url })).status).toBe(200);
  });
});

describe('GET /api/author/stats', () => {
  test('считает события за период только по своим товарам, нули включены', async () => {
    const { call, makeAuthor, repo } = setup();
    await makeAuthor(7);
    repo.seed({ products: [
      prod({ id: id(1), authorId: 7, kind: 'external' }),
      prod({ id: id(2), authorId: 7, kind: 'external', status: 'draft' }),
      prod({ id: id(3), authorId: 8, kind: 'external' }),
    ] });
    const ev = (p: string, t: 'view' | 'buy_click' | 'share' | 'favorite', ago: number) => repo.addEvent(p, 100, t, NOW - ago);
    await ev(id(1), 'view', 1 * DAY);
    await ev(id(1), 'view', 2 * DAY);
    await ev(id(1), 'view', 10 * DAY); // только в 30
    await ev(id(1), 'view', 31 * DAY); // ни там ни там
    await ev(id(1), 'buy_click', 3 * DAY);
    await ev(id(1), 'favorite', 7 * DAY); // ровно на границе → считается
    await ev(id(1), 'share', 20 * DAY);
    await ev(id(3), 'view', 1 * DAY); // чужой
    const sorted = (a: { productId: string }[]) => [...a].sort((x, y) => x.productId.localeCompare(y.productId));
    const d7 = await (await call('GET', '/author/stats?days=7', 7)).json();
    expect(sorted(d7)).toEqual([
      { productId: id(1), views: 2, buyClicks: 1, favorites: 1, shares: 0 },
      { productId: id(2), views: 0, buyClicks: 0, favorites: 0, shares: 0 },
    ]);
    const d30 = await (await call('GET', '/author/stats?days=30', 7)).json();
    expect(sorted(d30)[0]).toEqual({ productId: id(1), views: 3, buyClicks: 1, favorites: 1, shares: 1 });
  });

  test('days вне 7|30 → 400', async () => {
    const { call, makeAuthor } = setup();
    await makeAuthor(7);
    for (const q of ['', '?days=14', '?days=abc', '?days=7.5']) expect((await call('GET', '/author/stats' + q, 7)).status).toBe(400);
  });
});

import { author, DAY, id, NOW, prod, setup } from './engagement-setup';

async function seeded() {
  const s = setup();
  await s.repo.upsertAuthor(author(11, NOW + DAY));
  await s.repo.upsertAuthor(author(12, NOW - DAY, NOW - 1));
  s.repo.seed({
    products: [
      prod({ id: id(1), title: 'Первый' }),
      prod({ id: id(2), title: 'Второй' }),
      prod({ id: id(3), authorId: 12, kind: 'external', title: 'Истёкший автор' }),
      prod({ id: id(4), title: 'Черновик', status: 'draft' }),
    ],
  });
  return s;
}

test('PUT идемпотентен: 204, одно избранное, одно событие favorite', async () => {
  const { call, repo } = await seeded();
  expect((await call('PUT', `/favorites/${id(1)}`)).status).toBe(204);
  expect((await call('PUT', `/favorites/${id(1)}`)).status).toBe(204);
  expect(await repo.favoritersOf(id(1))).toEqual([1]);
  expect(repo.events().filter((e) => e.type === 'favorite')).toHaveLength(1);
});

test('GET: только видимые, новые добавления сверху', async () => {
  const { call, repo } = await seeded();
  repo.seed({ favorites: [{ userId: 1, productId: id(3) }, { userId: 1, productId: id(4) }] });
  await call('PUT', `/favorites/${id(1)}`);
  await call('PUT', `/favorites/${id(2)}`);
  const res = await call('GET', '/favorites');
  expect(res.status).toBe(200);
  const cards = (await res.json()) as { id: string; title: string }[];
  expect(cards.map((c) => c.id)).toEqual([id(2), id(1)]);
  expect(cards[0]).not.toHaveProperty('fileIds');
  // чужое избранное не видно
  expect(await (await call('GET', '/favorites', 2)).json()).toEqual([]);
});

test('DELETE снимает избранное, повторный DELETE тоже 204; избранное скрытого товара снимается', async () => {
  const { call, repo } = await seeded();
  repo.seed({ favorites: [{ userId: 1, productId: id(3) }] });
  await call('PUT', `/favorites/${id(1)}`);
  expect((await call('DELETE', `/favorites/${id(1)}`)).status).toBe(204);
  expect((await call('DELETE', `/favorites/${id(1)}`)).status).toBe(204);
  expect((await call('DELETE', `/favorites/${id(3)}`)).status).toBe(204);
  expect(await repo.favoritersOf(id(1))).toEqual([]);
  expect(await repo.favoritersOf(id(3))).toEqual([]);
});

test('PUT/DELETE: не-uuid и несуществующий товар → 404; PUT невидимого → 404', async () => {
  const { call, repo } = await seeded();
  for (const m of ['PUT', 'DELETE']) {
    expect((await call(m, '/favorites/nope')).status).toBe(404);
    const r = await call(m, `/favorites/${id(99)}`);
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'Товар не найден' });
  }
  expect((await call('PUT', `/favorites/${id(3)}`)).status).toBe(404);
  expect((await call('PUT', `/favorites/${id(4)}`)).status).toBe(404);
  expect(await repo.favoritersOf(id(3))).toEqual([]);
});

test('POST /events: buy_click и share → 204; view → 400; невидимый/несуществующий → 404', async () => {
  const { call, repo } = await seeded();
  expect((await call('POST', '/events', 1, { productId: id(1), type: 'buy_click' })).status).toBe(204);
  expect((await call('POST', '/events', 1, { productId: id(1), type: 'share' })).status).toBe(204);
  expect(repo.events().map((e) => e.type)).toEqual(['buy_click', 'share']);
  expect((await call('POST', '/events', 1, { productId: id(1), type: 'view' })).status).toBe(400);
  expect((await call('POST', '/events', 1, { productId: id(1), type: 'favorite' })).status).toBe(400);
  expect((await call('POST', '/events', 1, { productId: 'nope', type: 'share' })).status).toBe(400);
  expect((await call('POST', '/events', 1, { productId: id(99), type: 'share' })).status).toBe(404);
  expect((await call('POST', '/events', 1, { productId: id(3), type: 'share' })).status).toBe(404);
  expect(repo.events()).toHaveLength(2);
});

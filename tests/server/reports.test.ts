import { author, DAY, id, NOW, prod, setup } from './engagement-setup';

async function seeded(admins: number[]) {
  const s = setup(admins);
  await s.repo.upsertAuthor(author(12, NOW - DAY, NOW - 1));
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Шаблон' }), prod({ id: id(3), authorId: 12, kind: 'external', title: 'Скрытый' })],
  });
  return s;
}

test('жалоба → 201, запись open и сообщение каждому админу', async () => {
  const { call, repo, bot } = await seeded([100, 200]);
  const res = await call('POST', '/reports', 5, { productId: id(1), reason: '  Мошенничество  ' });
  expect(res.status).toBe(201);
  const reports = await repo.listReports('open');
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ productId: id(1), userId: 5, reason: 'Мошенничество', status: 'open' });
  expect(bot.calls).toEqual([
    { kind: 'message', chatId: 100, text: 'Жалоба на «Шаблон»: Мошенничество', button: undefined },
    { kind: 'message', chatId: 200, text: 'Жалоба на «Шаблон»: Мошенничество', button: undefined },
  ]);
});

test('несуществующий товар → 404, не-uuid → 400, короткая/длинная причина → 400', async () => {
  const { call, repo, bot } = await seeded([100]);
  expect((await call('POST', '/reports', 5, { productId: id(99), reason: 'плохо' })).status).toBe(404);
  expect((await call('POST', '/reports', 5, { productId: 'nope', reason: 'плохо' })).status).toBe(400);
  expect((await call('POST', '/reports', 5, { productId: id(1), reason: ' ab ' })).status).toBe(400);
  expect((await call('POST', '/reports', 5, { productId: id(1), reason: 'x'.repeat(501) })).status).toBe(400);
  expect((await call('POST', '/reports', 5, { productId: id(1) })).status).toBe(400);
  expect((await call('POST', '/reports', 5, { productId: id(1), reason: 'x'.repeat(500) })).status).toBe(201);
  expect(await repo.listReports('open')).toHaveLength(1);
  expect(bot.calls).toHaveLength(1);
});

test('жалоба на невидимый, но существующий товар принимается', async () => {
  const { call, repo } = await seeded([]);
  expect((await call('POST', '/reports', 5, { productId: id(3), reason: 'уже скрыт' })).status).toBe(201);
  expect(await repo.listReports('open')).toHaveLength(1);
});

test('blocked или ошибка одного админа не ломают запрос и не пропускают остальных', async () => {
  const { call, bot } = await seeded([100, 200, 300]);
  const orig = bot.sendMessage.bind(bot);
  bot.sendMessage = async (chatId, text, button) => {
    if (chatId === 100) return 'blocked';
    if (chatId === 200) throw new Error('boom');
    return orig(chatId, text, button);
  };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const res = await call('POST', '/reports', 5, { productId: id(1), reason: 'причина' });
  expect(res.status).toBe(201);
  expect(bot.calls.map((c) => (c.kind === 'message' ? c.chatId : 0))).toEqual([300]);
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

test('setReportStatus меняет статус', async () => {
  const { call, repo } = await seeded([]);
  await call('POST', '/reports', 5, { productId: id(1), reason: 'причина' });
  const [r] = await repo.listReports('open');
  await repo.setReportStatus(r.id, 'rejected');
  expect(await repo.listReports('open')).toEqual([]);
  expect(await repo.listReports('rejected')).toHaveLength(1);
});

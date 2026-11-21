import { runCron } from '../../server/cron';
import { formatDateMsk } from '../../server/dates';
import type { Button } from '../../server/bot';
import type { Repo } from '../../server/repo';
import { author, DAY, id, NOW, prod } from './engagement-setup';
import { APP, marketSetup } from './market-setup';
import { FakeBot } from '../helpers';

/** Бот, у которого заданные получатели «заблокировали» бота. */
class SelectiveBot extends FakeBot {
  blocked = new Set<number>();
  async sendMessage(chatId: number, text: string, button?: Button) {
    await super.sendMessage(chatId, text, button);
    return this.blocked.has(chatId) ? ('blocked' as const) : ('ok' as const);
  }
}

let clock = NOW;
const setup = (cronSecret?: string) => marketSetup({ now: () => clock, bot: new SelectiveBot(), cronSecret });
const sentTo = (bot: FakeBot) => bot.calls.flatMap((c) => (c.kind === 'message' ? [c.chatId] : []));
const texts = (bot: FakeBot) => bot.calls.flatMap((c) => (c.kind === 'message' ? [c.text] : []));

beforeEach(() => {
  clock = NOW;
});

test('напоминание: один раз при двух запусках, снова после продления в следующем периоде', async () => {
  const s = setup();
  const until = NOW + 2 * DAY;
  await s.repo.upsertAuthor(author(7, null, until));
  expect(await runCron(s.deps)).toEqual({ reminded: 1, expired: 0, discounts: 0, broadcast: 0 });
  expect(s.bot.calls).toEqual([
    {
      kind: 'message', chatId: 7, text: `Подписка заканчивается ${formatDateMsk(until)}. Продлите в кабинете автора`,
      button: { text: 'Открыть кабинет', url: APP },
    },
  ]);
  expect((await s.repo.getAuthor(7))!.remindedFor).toBe(until);
  expect(await runCron(s.deps)).toEqual({ reminded: 0, expired: 0, discounts: 0, broadcast: 0 });
  expect(s.bot.calls).toHaveLength(1);

  const next = (await s.repo.extendAuthorPaid(7, 30, NOW))!; // продлили: activeUntil изменился
  expect(next).toBe(until + 30 * DAY);
  expect(await runCron(s.deps)).toMatchObject({ reminded: 0 }); // до конца ещё 32 дня
  clock = next - 2 * DAY;
  expect(await runCron(s.deps)).toMatchObject({ reminded: 1 });
  expect(s.bot.calls).toHaveLength(2);
  expect((await s.repo.getAuthor(7))!.remindedFor).toBe(next);
  expect(await runCron(s.deps)).toMatchObject({ reminded: 0 });
});

test('напоминание: только окно (now, now+3д]; без срока, далёкий срок и истёкший — нет', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(1, null, NOW + 3 * DAY)); // граница включена
  await s.repo.upsertAuthor(author(2, null, NOW + 3 * DAY + 1));
  await s.repo.upsertAuthor(author(3, null, null));
  await s.repo.upsertAuthor(author(4, NOW, null)); // activeUntil = now — уже истёк
  await s.repo.upsertAuthor(author(5, NOW + DAY, NOW + 10 * DAY)); // activeUntil = max = далеко
  await runCron(s.deps);
  expect(sentTo(s.bot).filter((c) => c !== 4)).toEqual([1]);
});

test('истечение: одно сообщение при повторных запусках, отметка = activeUntil', async () => {
  const s = setup();
  const until = NOW - 3600;
  await s.repo.upsertAuthor(author(7, until, null));
  expect(await runCron(s.deps)).toEqual({ reminded: 0, expired: 1, discounts: 0, broadcast: 0 });
  expect(s.bot.calls).toEqual([
    {
      kind: 'message', chatId: 7,
      text: 'Подписка закончилась: товары скрыты из каталога, но не удалены. Продлите — и они вернутся',
      button: { text: 'Открыть кабинет', url: APP },
    },
  ]);
  expect((await s.repo.getAuthor(7))!.expiredNotifiedFor).toBe(until);
  await runCron(s.deps);
  await runCron(s.deps);
  expect(s.bot.calls).toHaveLength(1);
});

test('скидка: каждому добавившему ровно один раз, даже на двух запусках; курсор и сброс', async () => {
  const s = setup();
  const users = Array.from({ length: 30 }, (_, i) => 100 + i);
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Бюджет', price: 200, oldPrice: 300, discountPending: true })],
    favorites: users.map((userId) => ({ userId, productId: id(1) })),
  });
  expect(await runCron(s.deps)).toMatchObject({ discounts: 25 });
  expect(await s.repo.getProduct(id(1))).toMatchObject({ discountPending: true, discountCursor: 124 });
  expect(await runCron(s.deps)).toMatchObject({ discounts: 5 });
  expect(await s.repo.getProduct(id(1))).toMatchObject({ discountPending: false, discountCursor: 0 });
  expect(await runCron(s.deps)).toMatchObject({ discounts: 0 });
  expect(sentTo(s.bot).sort((a, b) => a - b)).toEqual(users);
  expect(texts(s.bot)[0]).toBe('Скидка на «Бюджет» из вашего избранного: 200 ₽ вместо 300 ₽');
});

test('скидка: невидимый товар не рассылается; botBlocked пропускаются; «blocked» помечает пользователя', async () => {
  const s = setup();
  const bot = s.bot as SelectiveBot;
  await s.repo.upsertAuthor(author(7, NOW - DAY, NOW - 10)); // срок вышел
  for (const u of [1, 2, 3]) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  await s.repo.setBotBlocked(1, true);
  bot.blocked.add(2);
  s.repo.seed({
    products: [
      prod({ id: id(1), title: 'Скрытый', authorId: 7, kind: 'external', price: 100, oldPrice: 150 }),
      prod({ id: id(2), title: 'Виден', price: 100, oldPrice: 150 }),
    ],
    favorites: [1, 2, 3].flatMap((userId) => [{ userId, productId: id(1) }, { userId, productId: id(2) }]),
  });
  await runCron(s.deps);
  const discount = bot.calls.flatMap((c) => (c.kind === 'message' && c.text.startsWith('Скидка') ? [c] : []));
  expect(discount.map((c) => c.chatId).sort()).toEqual([2, 3]); // 1 пропущен, товар 1 невидим
  expect(discount.every((c) => c.text.includes('«Виден»'))).toBe(true);
  expect((await s.repo.getUser(2))!.botBlocked).toBe(true);
  expect((await s.repo.getProduct(id(1)))!.discountPending).toBe(true); // ждёт возвращения автора
  expect((await s.repo.getProduct(id(2)))!.discountPending).toBe(false);
});

test('рассылка 60 получателям — три запуска (25 + 25 + 10), каждому по разу, затем done', async () => {
  const s = setup();
  for (let u = 1; u <= 60; u++) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  const b = { id: id(50), text: 'Новости', segment: 'all' as const, cursor: 0, status: 'running' as const };
  s.repo.seed({ broadcasts: [b] });
  expect(await runCron(s.deps)).toMatchObject({ broadcast: 25 });
  expect((await s.repo.runningBroadcasts(5))[0].cursor).toBe(25);
  expect(await runCron(s.deps)).toMatchObject({ broadcast: 25 });
  expect(await s.repo.runningBroadcasts(5)).toHaveLength(1);
  expect(await runCron(s.deps)).toMatchObject({ broadcast: 10 });
  expect(await s.repo.runningBroadcasts(5)).toHaveLength(0);
  expect(await runCron(s.deps)).toMatchObject({ broadcast: 0 });
  expect(sentTo(s.bot).sort((a, c) => a - c)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
  expect(texts(s.bot).every((t) => t === 'Новости')).toBe(true);
});

test('рассылка: заблокировавший бота помечается и больше не получает; botBlocked пропускается', async () => {
  const s = setup();
  const bot = s.bot as SelectiveBot;
  for (let u = 1; u <= 5; u++) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  await s.repo.setBotBlocked(5, true);
  bot.blocked.add(3);
  s.repo.seed({ broadcasts: [{ id: id(50), text: 'Первая', segment: 'all', cursor: 0, status: 'running' }] });
  expect(await runCron(s.deps)).toMatchObject({ broadcast: 3 }); // 1, 2 ок; 3 blocked не считается доставленным; 4 ок
  expect(sentTo(bot)).toEqual([1, 2, 3, 4]);
  expect((await s.repo.getUser(3))!.botBlocked).toBe(true);
  expect(await s.repo.runningBroadcasts(5)).toHaveLength(0);

  bot.calls.length = 0;
  s.repo.seed({ broadcasts: [{ id: id(51), text: 'Вторая', segment: 'all', cursor: 0, status: 'running' }] });
  await runCron(s.deps);
  expect(sentTo(bot)).toEqual([1, 2, 4]);
});

test('рассылка по сегменту authors', async () => {
  const s = setup();
  for (let u = 1; u <= 4; u++) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  await s.repo.upsertAuthor(author(2, NOW + 20 * DAY));
  s.repo.seed({ broadcasts: [{ id: id(50), text: 'Авторам', segment: 'authors', cursor: 0, status: 'running' }] });
  await runCron(s.deps);
  expect(sentTo(s.bot)).toEqual([2]);
});

test('за запуск не больше 25 сообщений суммарно; порядок: напоминания → истечения → скидки → рассылки', async () => {
  const s = setup();
  for (let n = 0; n < 10; n++) await s.repo.upsertAuthor(author(200 + n, null, NOW + DAY)); // напоминания
  for (let n = 0; n < 10; n++) await s.repo.upsertAuthor(author(300 + n, NOW - DAY, null)); // истечения
  for (let u = 1; u <= 30; u++) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Т', price: 1, oldPrice: 2 })],
    favorites: Array.from({ length: 10 }, (_, i) => ({ userId: 400 + i, productId: id(1) })),
    broadcasts: [{ id: id(50), text: 'Р', segment: 'all', cursor: 0, status: 'running' }],
  });
  const r1 = await runCron(s.deps);
  expect(r1).toEqual({ reminded: 10, expired: 10, discounts: 5, broadcast: 0 });
  expect(s.bot.calls).toHaveLength(25);
  const r2 = await runCron(s.deps);
  expect(r2).toEqual({ reminded: 0, expired: 0, discounts: 5, broadcast: 20 });
  expect(s.bot.calls).toHaveLength(50);
});

test('ошибка отправки не падает: напоминание не помечается и повторится', async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(7, null, NOW + DAY));
  const orig = s.bot.sendMessage.bind(s.bot);
  let fail = true;
  s.bot.sendMessage = async (...a) => {
    if (fail) throw new Error('Telegram 500');
    return orig(...a);
  };
  expect(await runCron(s.deps)).toMatchObject({ reminded: 0 });
  expect((await s.repo.getAuthor(7))!.remindedFor).toBeNull();
  fail = false;
  expect(await runCron(s.deps)).toMatchObject({ reminded: 1 });
});

/** Считает вызовы методов репозитория (каждый — один подзапрос) и бота. */
function counted(s: ReturnType<typeof setup>) {
  const count = { repo: 0, bot: 0 };
  const repo = new Proxy(s.repo, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        count.repo++;
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  }) as unknown as Repo;
  const botSend = s.bot.sendMessage.bind(s.bot);
  const bot = { sendFiles: s.bot.sendFiles.bind(s.bot), sendMessage: (...a: Parameters<FakeBot['sendMessage']>) => (count.bot++, botSend(...a)) };
  return { deps: { ...s.deps, repo, bot }, count };
}

test('бюджет подзапросов: ≤ 50 всего на запуске с полными 25 сообщениями по всем категориям', async () => {
  const s = setup();
  for (let n = 0; n < 5; n++) await s.repo.upsertAuthor(author(200 + n, null, NOW + DAY));
  for (let n = 0; n < 5; n++) await s.repo.upsertAuthor(author(300 + n, NOW - DAY, null));
  for (let u = 1; u <= 30; u++) await s.repo.ensureUser({ id: u, name: 'u', username: null, source: null });
  (s.bot as SelectiveBot).blocked.add(1);
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Т', price: 1, oldPrice: 2 }), prod({ id: id(2), title: 'Т2', price: 1, oldPrice: 2, createdAt: NOW - 500 })],
    favorites: [...[500, 501, 502].map((userId) => ({ userId, productId: id(1) })), ...[600, 601].map((userId) => ({ userId, productId: id(2) }))],
    broadcasts: [
      { id: id(50), text: 'Р', segment: 'all', cursor: 0, status: 'running' },
      { id: id(51), text: 'Р2', segment: 'all', cursor: 0, status: 'running' },
    ],
  });
  const { deps, count } = counted(s);
  const r = await runCron(deps);
  expect(r.reminded + r.expired + r.discounts + r.broadcast).toBeGreaterThanOrEqual(24); // один blocked не считается
  expect(count.bot).toBe(25);
  expect(count.repo + count.bot).toBeLessThanOrEqual(50);
});

test('бюджет подзапросов: 100 авторов к напоминанию — 25 отправок, отметки одним пакетом', async () => {
  const s = setup();
  for (let n = 0; n < 100; n++) await s.repo.upsertAuthor(author(1000 + n, null, NOW + DAY));
  const { deps, count } = counted(s);
  expect(await runCron(deps)).toMatchObject({ reminded: 25 });
  expect(count.bot).toBe(25);
  expect(count.repo + count.bot).toBeLessThanOrEqual(50);
  expect(count.repo).toBeLessThanOrEqual(10);
});

test('пустой запуск — несколько запросов, без сообщений', async () => {
  const s = setup();
  const { deps, count } = counted(s);
  expect(await runCron(deps)).toEqual({ reminded: 0, expired: 0, discounts: 0, broadcast: 0 });
  expect(count.bot).toBe(0);
  expect(count.repo).toBeLessThanOrEqual(6); // аренда + 4 чтения + снятие
});

test('аренда: параллельный запуск ничего не шлёт и возвращает нули; занятая аренда держит до TTL', async () => {
  const s = setup();
  for (let n = 0; n < 3; n++) await s.repo.upsertAuthor(author(10 + n, null, NOW + DAY));
  const [a, b] = await Promise.all([runCron(s.deps), runCron(s.deps)]);
  expect([a.reminded, b.reminded].sort()).toEqual([0, 3]);
  expect(s.bot.calls).toHaveLength(3);

  expect(await s.repo.tryCronLock(clock, 300)).not.toBeNull(); // «чужой» запуск держит аренду
  await s.repo.upsertAuthor(author(50, null, NOW + DAY));
  expect(await runCron(s.deps)).toEqual({ reminded: 0, expired: 0, discounts: 0, broadcast: 0 });
  expect(s.bot.calls).toHaveLength(3);
  clock = NOW + 301; // аренда истекла сама
  expect(await runCron(s.deps)).toMatchObject({ reminded: 1 });
});

test('аренда: просроченный запуск A не снимает аренду, взятую B', async () => {
  const s = setup();
  const a = (await s.repo.tryCronLock(NOW, 300))!;
  expect(await s.repo.tryCronLock(NOW + 100, 300)).toBeNull(); // A ещё держит
  const b = (await s.repo.tryCronLock(NOW + 301, 300))!; // TTL A прошёл, взял B
  expect(b).not.toBe(a);
  await s.repo.releaseCronLock(a); // поздний release A
  expect(await s.repo.tryCronLock(NOW + 302, 300)).toBeNull(); // аренда B жива
  await s.repo.releaseCronLock(b);
  expect(await s.repo.tryCronLock(NOW + 302, 300)).not.toBeNull();
});

test('гонка скидки: автор снизил цену ещё раз посреди запуска — флаг не теряется, новая скидка уходит заново', async () => {
  const s = setup();
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Т', price: 200, oldPrice: 300 })],
    favorites: [1, 2, 3].map((userId) => ({ userId, productId: id(1) })),
  });
  const orig = s.bot.sendMessage.bind(s.bot);
  let lowered = false;
  s.bot.sendMessage = async (...a) => {
    if (!lowered) {
      lowered = true;
      await s.repo.adminUpdateProduct(id(1), { price: 150, discountPending: true, discountCursor: 0 });
    }
    return orig(...a);
  };
  expect(await runCron(s.deps)).toMatchObject({ discounts: 3 });
  expect(await s.repo.getProduct(id(1))).toMatchObject({ price: 150, discountPending: true, discountCursor: 0 }); // запись пропущена

  expect(await runCron(s.deps)).toMatchObject({ discounts: 3 });
  expect(texts(s.bot).filter((t) => t.includes('150 ₽'))).toHaveLength(3);
  expect(await s.repo.getProduct(id(1))).toMatchObject({ discountPending: false, discountCursor: 0 });
});

describe('POST /api/cron', () => {
  const post = (s: ReturnType<typeof setup>, headers: Record<string, string> = {}, method = 'POST') =>
    s.handle(new Request('http://x/api/cron', { method, headers }));

  test('верный секрет → 200 и результат', async () => {
    const s = setup('topsecret');
    await s.repo.upsertAuthor(author(7, null, NOW + DAY));
    const r = await post(s, { 'x-cron-secret': 'topsecret' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ reminded: 1, expired: 0, discounts: 0, broadcast: 0 });
  });

  test('неверный или отсутствующий секрет → 401, ничего не отправляется', async () => {
    const s = setup('topsecret');
    await s.repo.upsertAuthor(author(7, null, NOW + DAY));
    expect((await post(s, { 'x-cron-secret': 'wrong' })).status).toBe(401);
    expect((await post(s, { 'x-cron-secret': 'topsecre' })).status).toBe(401);
    expect((await post(s)).status).toBe(401);
    expect(s.bot.calls).toHaveLength(0);
  });

  test('секрет не задан или пуст → всегда 401 (даже с пустым заголовком)', async () => {
    for (const secret of [undefined, '']) {
      const s = setup(secret);
      expect((await post(s, { 'x-cron-secret': '' })).status).toBe(401);
      expect((await post(s, { 'x-cron-secret': 'undefined' })).status).toBe(401);
      expect((await post(s)).status).toBe(401);
    }
  });

  test('не POST → 405', async () => {
    const s = setup('topsecret');
    expect((await post(s, { 'x-cron-secret': 'topsecret' }, 'GET')).status).toBe(405);
  });
});

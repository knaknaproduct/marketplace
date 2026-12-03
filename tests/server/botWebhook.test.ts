import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import type { Deps } from '../../server/deps';
import type { Payment } from '../../shared/types';
import { FakeBot, FakeMailer } from '../helpers';
import { id, NOW, prod } from './engagement-setup';

const SECRET = 'whsec';

function setup(secret = SECRET) {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const deps: Deps = {
    repo, bot, botToken: 't', now: () => NOW, adminIds: [99],
    prodamus: { shopUrl: '', secret: '' }, appLink: 'https://t.me/b/a', botWebhookSecret: secret, siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  };
  const handle = makeHandler(deps);
  const send = (update: unknown, headerSecret: string | null = SECRET) =>
    handle(new Request('http://x/api/bot/webhook', {
      method: 'POST',
      headers: headerSecret === null ? {} : { 'x-telegram-bot-api-secret-token': headerSecret },
      body: JSON.stringify(update),
    }));
  return { repo, bot, send };
}

const msg = (from: number, extra: Record<string, unknown>) => ({
  update_id: 1, message: { message_id: 1, chat: { id: from }, from: { id: from, first_name: 'Ann', username: 'ann' }, ...extra },
});

const paid = (over: Partial<Payment>): Payment => ({
  id: id(100), userId: 5, kind: 'purchase', refId: id(1), amount: 500, status: 'paid', prodamusId: 'p', paidAt: NOW - 50, deliveredAt: null, ...over,
});

test('неверный/отсутствующий секрет → 401, пустой секрет в deps → всегда 401', async () => {
  const s = setup();
  expect((await s.send(msg(5, { text: '/start' }), 'bad')).status).toBe(401);
  expect((await s.send(msg(5, { text: '/start' }), null)).status).toBe(401);
  const e = setup('');
  expect((await e.send(msg(5, { text: '/start' }), '')).status).toBe(401);
  expect(s.bot.calls).toEqual([]);
});

test('/start: пользователь, приветствие с кнопкой, botBlocked снят', async () => {
  const s = setup();
  await s.repo.ensureUser({ id: 5, name: 'Ann', username: null, source: null });
  await s.repo.setBotBlocked(5, true);
  expect((await s.send(msg(5, { text: '/start' }))).status).toBe(200);
  expect(s.bot.calls).toEqual([
    { kind: 'message', chatId: 5, text: 'Добро пожаловать в каталог мини-продуктов!', button: { text: 'Открыть каталог', url: 'https://t.me/b/a' } },
  ]);
  expect((await s.repo.getUser(5))!.botBlocked).toBe(false);
});

test('/start r_code → source пользователя и startapp в кнопке; невалидный payload — без startapp', async () => {
  const s = setup();
  await s.send(msg(5, { text: '/start r_insta' }));
  expect((await s.repo.getUser(5))!.source).toBe('insta');
  expect((s.bot.calls[0] as any).button.url).toBe('https://t.me/b/a?startapp=r_insta');
  await s.send(msg(6, { text: '/start bad payload!' }));
  expect((s.bot.calls[1] as any).button.url).toBe('https://t.me/b/a');
});

test('/start досылает невыданные покупки; выданные не трогает', async () => {
  const s = setup();
  s.repo.seed({
    products: [prod({ id: id(1), title: 'А', fileIds: ['a1'] }), prod({ id: id(2), title: 'Б', fileIds: ['b1'] })],
    payments: [paid({}), paid({ id: id(101), refId: id(2), deliveredAt: NOW - 10, prodamusId: 'q' })],
  });
  await s.send(msg(5, { text: '/start' }));
  const files = s.bot.calls.filter((c) => c.kind === 'files');
  expect(files).toEqual([{ kind: 'files', chatId: 5, fileIds: ['a1'], caption: 'Спасибо за покупку «А»! Ваши файлы:' }]);
  expect((await s.repo.getPayment(id(100)))!.deliveredAt).toBe(NOW);
});

test('блок при досылке → deliveredAt остаётся null', async () => {
  const s = setup();
  s.repo.seed({ products: [prod({ id: id(1) })], payments: [paid({})] });
  s.bot.result = 'blocked';
  await s.send(msg(5, { text: '/start' }));
  expect((await s.repo.getPayment(id(100)))!.deliveredAt).toBeNull();
});

test('документ от админа → file_id; от не-админа → тишина', async () => {
  const s = setup();
  expect((await s.send(msg(99, { document: { file_id: 'FILE1', file_name: 'x.pdf' } }))).status).toBe(200);
  expect(s.bot.calls).toEqual([{ kind: 'message', chatId: 99, text: 'file_id: FILE1', button: undefined }]);
  s.bot.calls.length = 0;
  expect((await s.send(msg(5, { document: { file_id: 'FILE2' } }))).status).toBe(200);
  expect(s.bot.calls).toEqual([]);
});

test('прочие апдейты и сообщения игнорируются; сбой обработчика → всё равно 200', async () => {
  const s = setup();
  expect((await s.send({ update_id: 2, callback_query: {} })).status).toBe(200);
  expect((await s.send(msg(5, { text: 'привет' }))).status).toBe(200);
  expect(s.bot.calls).toEqual([]);
  s.bot.sendMessage = async () => { throw new Error('boom'); };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await s.send(msg(5, { text: '/start' }))).status).toBe(200);
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});

const adminTexts = (s: ReturnType<typeof setup>) =>
  s.bot.calls.filter((c) => c.kind === 'message' && c.chatId === 99).map((c) => (c as any).text as string);

test('/start: товар без файлов → алерт админу; сбой sendFiles не мешает остальным покупкам', async () => {
  const s = setup();
  s.repo.seed({
    products: [prod({ id: id(1), title: 'Пусто', fileIds: [] }), prod({ id: id(2), title: 'Б', fileIds: ['b1'] })],
    payments: [paid({}), paid({ id: id(101), refId: id(2), paidAt: NOW - 10, prodamusId: 'q' })],
  });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await s.send(msg(5, { text: '/start' }));
  err.mockRestore();
  expect(adminTexts(s)).toEqual([`Оплачен товар без файлов: «Пусто», платёж ${id(100)}`]);
  expect(s.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(1);
});

test('/start: сбой приветствия не отменяет досылку; blocked прерывает цикл; не больше 5 (бюджет подзапросов)', async () => {
  const s = setup();
  const payments = Array.from({ length: 12 }, (_, i) => paid({ id: id(200 + i), prodamusId: 'p' + i, paidAt: NOW - 100 + i }));
  s.repo.seed({ products: [prod({ id: id(1) })], payments });
  const orig = s.bot.sendMessage.bind(s.bot);
  s.bot.sendMessage = async () => { throw new Error('boom'); };
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await s.send(msg(5, { text: '/start' }))).status).toBe(200);
  expect(s.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(5);
  err.mockRestore();
  s.bot.calls.length = 0;
  s.bot.sendMessage = orig;
  s.bot.result = 'blocked';
  await s.send(msg(5, { text: '/start' }));
  expect(s.bot.calls.filter((c) => c.kind === 'files')).toHaveLength(1);
});

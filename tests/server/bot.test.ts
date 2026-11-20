import { telegramBot } from '../../server/bot';

type Req = { url: string; body: any };
let reqs: Req[];
let responder: (r: Req) => { status: number; body?: unknown };

beforeEach(() => {
  reqs = [];
  responder = () => ({ status: 200, body: { ok: true } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const r = { url, body: JSON.parse(String(init.body)) };
    reqs.push(r);
    const o = responder(r);
    return new Response(JSON.stringify(o.body ?? {}), { status: o.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

test('sendMessage с кнопкой web_app', async () => {
  const bot = telegramBot('T');
  expect(await bot.sendMessage(1, 'hi', { text: 'Открыть', url: 'https://t.me/b/a' })).toBe('ok');
  expect(reqs[0].url).toBe('https://api.telegram.org/botT/sendMessage');
  expect(reqs[0].body.reply_markup.inline_keyboard[0][0]).toEqual({ text: 'Открыть', web_app: { url: 'https://t.me/b/a' } });
});

test('403 и 400 chat not found → blocked; прочее → исключение', async () => {
  const bot = telegramBot('T');
  responder = () => ({ status: 403, body: { description: 'Forbidden: bot was blocked' } });
  expect(await bot.sendMessage(1, 'x')).toBe('blocked');
  responder = () => ({ status: 400, body: { description: 'Bad Request: chat not found' } });
  expect(await bot.sendMessage(1, 'x')).toBe('blocked');
  responder = () => ({ status: 500, body: { description: 'oops' } });
  await expect(bot.sendMessage(1, 'x')).rejects.toThrow('Telegram 500');
});

test('sendFiles: пусто → ok без запросов', async () => {
  expect(await telegramBot('T').sendFiles(1, [], 'c')).toBe('ok');
  expect(reqs).toHaveLength(0);
});

test('sendFiles: один файл → sendDocument', async () => {
  expect(await telegramBot('T').sendFiles(1, ['f1'], 'cap')).toBe('ok');
  expect(reqs[0].url).toContain('/sendDocument');
  expect(reqs[0].body).toMatchObject({ chat_id: 1, document: 'f1', caption: 'cap' });
});

test('sendFiles: несколько → sendMediaGroup, подпись на первом', async () => {
  expect(await telegramBot('T').sendFiles(1, ['a', 'b'], 'cap')).toBe('ok');
  expect(reqs[0].url).toContain('/sendMediaGroup');
  expect(reqs[0].body.media).toEqual([
    { type: 'document', media: 'a', caption: 'cap' },
    { type: 'document', media: 'b' },
  ]);
});

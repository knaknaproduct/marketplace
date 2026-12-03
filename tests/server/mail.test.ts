import { httpMailer, logMailer, noMailer } from '../../server/mailer';
import { purchaseLetter, restoreLetter } from '../../server/letters';
import { botStartUrl, claimCode, emailHash } from '../../server/links';
import type { Payment } from '../../shared/types';
import { id, prod } from './engagement-setup';
import { ADMIN, APP, marketSetup, postPaid } from './market-setup';

const PROD = id(1);
const PAY = id(100);
const TITLE = 'Бюджет за 1 вечер';

const payment = (over: Partial<Payment> = {}): Payment => ({
  id: PAY, userId: null, kind: 'purchase', refId: PROD, amount: 500, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null, ...over,
});

function env(opts: { payments?: Payment[]; products?: boolean; linkSecret?: string } = {}) {
  const s = marketSetup();
  if (opts.linkSecret !== undefined) s.deps.linkSecret = opts.linkSecret;
  s.repo.seed({ products: opts.products === false ? [] : [prod({ id: PROD, title: TITLE })], payments: opts.payments ?? [payment()] });
  const pay = (payId: string, over: Record<string, string> = {}) => postPaid(s.handle, payId, over);
  const adminTexts = () => s.bot.calls.flatMap((c) => (c.kind === 'message' && c.chatId === ADMIN ? [c.text] : []));
  return { ...s, pay, adminTexts };
}

const logged = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]));

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('письмо после оплаты', () => {
  test('после оплаты уходит письмо со ссылкой привязки', async () => {
    const { pay, mailer, deps } = env();
    await pay(PAY, { customer_email: 'anna@mail.ru' });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: 'anna@mail.ru', subject: `Ваша покупка: ${TITLE}` });
    expect(mailer.sent[0].text).toContain(botStartUrl(deps.appLink, await claimCode(deps.linkSecret, PAY)));
  });

  test('повтор уведомления второго письма не шлёт', async () => {
    const { pay, mailer } = env();
    await pay(PAY, { customer_email: 'anna@mail.ru', order_id: '77' });
    await pay(PAY, { customer_email: 'anna@mail.ru', order_id: '77' });
    expect(mailer.sent).toHaveLength(1);
  });

  test('почты в уведомлении нет: оплата применена, письма и алерта нет', async () => {
    const { pay, mailer, repo, adminTexts } = env();
    await pay(PAY, { customer_email: '' });
    expect((await repo.getPayment(PAY))?.status).toBe('paid');
    expect([mailer.sent, adminTexts()]).toEqual([[], []]);
  });

  test('письмо не ушло: оплата не откатывается, админу сообщение без почты, в лог один раз', async () => {
    const { pay, mailer, repo, adminTexts } = env();
    mailer.fail = true;
    expect((await pay(PAY, { customer_email: 'anna@mail.ru' })).status).toBe(200);
    expect((await repo.getPayment(PAY))?.status).toBe('paid');
    expect(adminTexts()).toHaveLength(1);
    expect(adminTexts()[0]).toContain(PAY);
    expect(adminTexts()[0]).not.toContain('anna@');
    expect(logged().filter((t) => t === adminTexts()[0])).toHaveLength(1);
  });

  test('сумма не совпала: не применено, админ узнаёт', async () => {
    const { pay, repo, adminTexts, mailer } = env();
    await pay(PAY, { sum: '1.00', customer_email: 'anna@mail.ru' });
    expect((await repo.getPayment(PAY))?.status).toBe('pending');
    expect(adminTexts()[0]).toContain('sum mismatch');
    expect(adminTexts()[0]).toContain('a***@mail.ru');
    expect(adminTexts()[0]).not.toContain('anna@');
    expect(adminTexts()).toHaveLength(1);
    expect(logged().filter((t) => t === adminTexts()[0])).toHaveLength(1); // alertAdmins логирует сам: второй строки нет
    expect(mailer.sent).toEqual([]);
  });

  test('остальные потери денег тоже доходят до админа', async () => {
    const { pay, adminTexts } = env();
    await pay('22222222-2222-4222-8222-222222222222');
    await pay(PAY, { demo_mode: '1' });
    await pay(PAY, { order_id: '' });
    expect(adminTexts().map((t) => /unknown order_num|demo_mode|no order_id/.exec(t)?.[0])).toEqual(['unknown order_num', 'demo_mode', 'no order_id']);
  });

  test('двойная оплата: админу сообщение, второго письма нет', async () => {
    const { pay, mailer, adminTexts } = env();
    await pay(PAY, { customer_email: 'anna@mail.ru', order_id: '1' });
    await pay(PAY, { customer_email: 'anna@mail.ru', order_id: '2' });
    expect(adminTexts().filter((t) => t.includes('DOUBLE PAYMENT'))).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });

  test('платёж уже с пользователем: письмо тоже уходит', async () => {
    const { pay, mailer } = env({ payments: [payment({ userId: 7 })] });
    await pay(PAY, { customer_email: 'anna@mail.ru' });
    expect(mailer.sent).toHaveLength(1);
  });

  test('не покупка (подписка): письма нет', async () => {
    const { pay, mailer } = env({ payments: [payment({ kind: 'subscription', refId: '7', userId: 7 })] });
    await pay(PAY, { customer_email: 'anna@mail.ru' });
    expect(mailer.sent).toEqual([]);
  });

  test.each(['anna', 'anna@', '@mail.ru', 'a@@mail.ru', 'an na@mail.ru', 'anna@mail.ru\nBcc: x@y.z', 'a@b@c'])('адрес %j не похож на почту: ни письма, ни алерта, оплата применена', async (email) => {
    const { pay, mailer, repo, adminTexts } = env();
    await pay(PAY, { customer_email: email });
    expect((await repo.getPayment(PAY))?.status).toBe('paid');
    expect([mailer.sent, adminTexts()]).toEqual([[], []]);
    expect(await repo.paymentsByEmail(await emailHash('ls', email))).toEqual([]);
  });

  test('адрес с пробелами по краям и в верхнем регистре: письмо на обрезанный адрес, отпечаток без регистра', async () => {
    const { pay, mailer, repo } = env();
    await pay(PAY, { customer_email: '  Anna@Mail.ru ' });
    expect(mailer.sent[0].to).toBe('Anna@Mail.ru');
    expect((await repo.paymentsByEmail(await emailHash('ls', 'anna@mail.ru'))).map((p) => p.id)).toEqual([PAY]);
  });

  test('отпечаток почты сохраняется при оплате', async () => {
    const { pay, repo } = env();
    await pay(PAY, { customer_email: 'anna@mail.ru' });
    expect((await repo.paymentsByEmail(await emailHash('ls', 'anna@mail.ru'))).map((p) => p.id)).toEqual([PAY]);
  });

  test('пустой секрет ссылок: оплата применена, письма и ошибки нет', async () => {
    const { pay, mailer, repo, adminTexts } = env({ linkSecret: '' });
    expect((await pay(PAY, { customer_email: 'anna@mail.ru' })).status).toBe(200);
    expect((await repo.getPayment(PAY))?.status).toBe('paid');
    expect([mailer.sent, adminTexts()]).toEqual([[], []]);
  });

  test('товар удалён: в письме «Мини-продукт»', async () => {
    const { pay, mailer } = env({ products: false });
    await pay(PAY, { customer_email: 'anna@mail.ru' });
    expect(mailer.sent[0].subject).toBe('Ваша покупка: Мини-продукт');
  });
});

describe('письма', () => {
  const deps = { appLink: APP, linkSecret: 'ls' } as Parameters<typeof purchaseLetter>[0];

  test('покупка: тема и текст', async () => {
    const link = botStartUrl(APP, await claimCode('ls', PAY));
    expect(await purchaseLetter(deps, payment(), TITLE)).toEqual({
      subject: `Ваша покупка: ${TITLE}`,
      text: `Спасибо за покупку «${TITLE}»!\n\nЧтобы получить файлы, откройте ссылку в Telegram:\n${link}\n\nСсылка работает только для одного аккаунта Telegram: первого, кто её откроет. Не пересылайте письмо.`,
    });
  });

  test('в теме нет переводов строк, даже если они есть в названии', async () => {
    const { subject } = await purchaseLetter(deps, payment(), 'Бюджет\r\nBcc: x@y.z\nещё');
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe('Ваша покупка: Бюджет Bcc: x@y.z ещё');
  });

  test('восстановление: тема, по ссылке на каждую покупку', async () => {
    const other = payment({ id: id(101) });
    const l1 = botStartUrl(APP, await claimCode('ls', PAY));
    const l2 = botStartUrl(APP, await claimCode('ls', other.id));
    expect(await restoreLetter(deps, [{ payment: payment(), title: 'А' }, { payment: other, title: 'Б\nВ' }])).toEqual({
      subject: 'Ваши покупки',
      text: `Вы запросили доступ к покупкам.\n\nА\n${l1}\n\nБ\nВ\n${l2}\n\nЕсли вы не запрашивали письмо, просто не отвечайте на него.`,
    });
  });

  test('пустой секрет — исключение', async () => {
    await expect(purchaseLetter({ ...deps, linkSecret: '' }, payment(), TITLE)).rejects.toThrow();
  });
});

describe('httpMailer', () => {
  const KEY = 'secret-api-key-123';
  const cfg = { apiKey: KEY, from: 'shop@polka.ru', fromName: 'Полка' };
  let fetchMock: ReturnType<typeof vi.fn>;
  const reply = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
  const fail = async (m = httpMailer(cfg)) => m.send('anna@mail.ru', 'Тема', 'Текст').then(() => null, (e: Error) => e.message);

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  test('точный запрос', async () => {
    reply(200, { status: 'success', job_id: 'j', emails: ['anna@mail.ru'] });
    await httpMailer(cfg).send('anna@mail.ru', 'Тема', 'Текст\nещё');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'X-API-KEY': KEY });
    expect(JSON.parse(init.body as string)).toEqual({
      message: {
        recipients: [{ email: 'anna@mail.ru' }], subject: 'Тема', from_email: 'shop@polka.ru', from_name: 'Полка',
        body: { plaintext: 'Текст\nещё' }, track_links: 0, track_read: 0,
      },
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test('успех: адрес в failed_emails другого человека не мешает', async () => {
    reply(200, { status: 'success', emails: ['anna@mail.ru'], failed_emails: { 'x@y.z': 'invalid' } });
    await expect(httpMailer(cfg).send('anna@mail.ru', 'Т', 'Т')).resolves.toBeUndefined();
  });

  test('не 200: ошибка с кодом HTTP и кодом провайдера, без адреса и ключа', async () => {
    reply(400, { status: 'error', code: 204, message: `bad key ${KEY} for anna@mail.ru` });
    const m = await fail();
    expect(m).toContain('400');
    expect(m).toContain('204');
    expect(m).not.toContain('anna@');
    expect(m).not.toContain(KEY);
  });

  test('не 200 и тело не JSON: ошибка с кодом HTTP', async () => {
    reply(502, `<html>anna@mail.ru ${KEY}</html>`);
    const m = await fail();
    expect(m).toContain('502');
    expect(m).not.toContain('anna@');
    expect(m).not.toContain(KEY);
  });

  test('200, но статус не success', async () => {
    reply(200, { status: 'error', message: 'anna@mail.ru' });
    const m = await fail();
    expect(m).toContain('error');
    expect(m).not.toContain('anna@');
  });

  test('200 без тела-JSON', async () => {
    reply(200, 'ok');
    expect(await fail()).toContain('200');
  });

  test('адрес получателя в failed_emails (в любом регистре)', async () => {
    reply(200, { status: 'success', emails: [], failed_emails: { 'Anna@Mail.ru': 'invalid' } });
    const m = await fail();
    expect(m).toContain('invalid');
    expect(m).not.toContain('nna@');
  });

  test('сеть упала или таймаут: ошибка без адреса и ключа', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error(`fail anna@mail.ru ${KEY}`), { name: 'TimeoutError' }));
    const m = await fail();
    expect(m).toContain('TimeoutError');
    expect(m).not.toContain('anna@');
    expect(m).not.toContain(KEY);
  });
});

describe('logMailer и noMailer', () => {
  test('noMailer всегда бросает', async () => {
    await expect(noMailer().send('a@b.c', 'Т', 'Т')).rejects.toThrow('Почта не настроена');
  });

  test('logMailer пишет тему и текст без адреса', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await logMailer().send('anna@mail.ru', 'Тема', 'Текст со ссылкой');
    const out = log.mock.calls.flat().join('\n');
    expect(out).toContain('Тема');
    expect(out).toContain('Текст со ссылкой');
    expect(out).not.toContain('anna@');
  });
});

// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Payment } from '../../shared/types';
import { botStartUrl, claimCode, emailHash, ipHash, parseClaim, userTag } from '../../server/links';
import { makeSiteHandler } from '../../server/site/handler';
import { author, id, NOW, prod } from './engagement-setup';
import { marketSetup, postPaid } from './market-setup';

const SITE = 'https://polka.test';
const APP = 'https://t.me/b/a';
const PRODUCT = id(1);
const SHOP = 'https://shop.payform.ru/';

beforeEach(() => {
  vi.restoreAllMocks();
});

/** Сайт и API на одной базе; время можно двигать (s.t). */
async function shop(opts: { salesOpen?: boolean } = {}) {
  const clock = { t: NOW };
  const m = marketSetup({ siteUrl: SITE, now: () => clock.t, salesOpen: opts.salesOpen });
  const handle = makeSiteHandler(m.deps);
  await m.repo.createProduct(prod({ id: PRODUCT, title: 'Шаблон', price: 490 }));
  await m.repo.ensureUser({ id: 7, name: 'Аня', username: null, source: null });
  const send = (path: string, o: { body?: string; headers?: Record<string, string>; method?: string } = {}) =>
    handle(new Request('http://other.host' + path, {
      method: o.method ?? 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...o.headers },
      body: o.body,
    }));
  const checkout = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    send('/checkout', { body: new URLSearchParams(fields).toString(), headers });
  const restore = (email: string, headers: Record<string, string> = {}) =>
    send('/restore', { body: new URLSearchParams({ email }).toString(), headers });
  const get = (path: string) => handle(new Request('http://other.host' + path));
  const payments = () => (m.repo as unknown as { payments: Payment[] }).payments;
  const files = () => m.bot.calls.filter((c) => c.kind === 'files');
  /** Платёж из ссылки Prodamus в заголовке Location. */
  const paymentOf = async (res: Response) => (await m.repo.getPayment(new URL(res.headers.get('location')!).searchParams.get('order_id')!))!;
  return { ...m, api: m.handle, clock, handle, send, checkout, restore, get, payments, files, paymentOf };
}

/** Видимый текст страницы. */
const plain = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

// ---------- /checkout ----------

test('/checkout без метки: 303 на Prodamus, платёж pending без пользователя, urlSuccess с верным кодом', async () => {
  const s = await shop();
  const r = await s.checkout({ product: PRODUCT });
  expect(r.status).toBe(303);
  expect(r.headers.get('cache-control')).toBe('no-store');
  const loc = r.headers.get('location')!;
  expect(loc.startsWith(SHOP + '?')).toBe(true);
  const pay = await s.paymentOf(r);
  expect(pay).toMatchObject({ userId: null, kind: 'purchase', refId: PRODUCT, amount: 490, status: 'pending' });
  const q = new URL(loc).searchParams;
  const success = new URL(q.get('urlSuccess')!);
  expect(success.origin + success.pathname).toBe(SITE + '/paid');
  expect(await parseClaim('ls', success.searchParams.get('c')!)).toBe(pay.id);
  expect(q.get('urlReturn')).toBe(`${SITE}/p/${PRODUCT}`);
  expect(s.payments()).toHaveLength(1);
});

test('покупка с меткой: платёж с пользователем, после оплаты файлы приходят без /start', async () => {
  const s = await shop();
  const pay = await s.paymentOf(await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, NOW) }));
  expect(pay.userId).toBe(7);
  expect((await postPaid(s.api, pay.id, { sum: '490.00' })).status).toBe(200);
  expect(s.files().map((f) => (f as { chatId: number }).chatId)).toEqual([7]);
});

test('просроченная метка: 303, платёж без пользователя', async () => {
  const s = await shop();
  const tag = await userTag('ls', 7, NOW - 7200);
  const r = await s.checkout({ product: PRODUCT, u: tag });
  expect(r.status).toBe(303);
  expect((await s.paymentOf(r)).userId).toBeNull();
});

test('метка неизвестного пользователя: платёж без пользователя (внешний ключ не нарушается)', async () => {
  const s = await shop();
  const r = await s.checkout({ product: PRODUCT, u: await userTag('ls', 8, NOW) });
  expect(r.status).toBe(303);
  expect((await s.paymentOf(r)).userId).toBeNull();
});

test('метка пользователя, который уже купил: 200 «Уже куплено» с кнопкой бота, нового платежа нет', async () => {
  const s = await shop();
  const pay = await s.paymentOf(await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, NOW) }));
  await postPaid(s.api, pay.id, { sum: '490.00' });
  const r = await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, NOW) });
  expect(r.status).toBe(200);
  expect(r.headers.get('location')).toBeNull();
  const h = await r.text();
  expect(plain(h)).toContain('Уже куплено');
  expect(h).toContain(`href="${botStartUrl(APP, await claimCode('ls', pay.id))}"`);
  expect(h).toContain('rel="noopener"');
  expect(s.payments()).toHaveLength(1);
});

test('повторное нажатие с меткой берёт свежий pending, без метки каждый раз новый платёж', async () => {
  const s = await shop();
  const u = await userTag('ls', 7, NOW);
  const a = await s.paymentOf(await s.checkout({ product: PRODUCT, u }));
  s.clock.t += 600;
  const b = await s.paymentOf(await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, s.clock.t) }));
  expect(b.id).toBe(a.id);
  expect(s.payments()).toHaveLength(1);
  const x = await s.paymentOf(await s.checkout({ product: PRODUCT }));
  const y = await s.paymentOf(await s.checkout({ product: PRODUCT }));
  expect(x.id).not.toBe(y.id);
  expect(s.payments()).toHaveLength(3);
});

test('pending старше часа или с другой ценой не используется', async () => {
  const s = await shop();
  const a = await s.paymentOf(await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, NOW) }));
  s.clock.t += 3601;
  const b = await s.paymentOf(await s.checkout({ product: PRODUCT, u: await userTag('ls', 7, s.clock.t) }));
  expect(b.id).not.toBe(a.id);
});

test('цену сменили с 490 на 790 после открытия страницы: платёж на 790', async () => {
  const s = await shop();
  const row = (await s.repo.getProduct(PRODUCT))!;
  vi.spyOn(s.repo, 'getProduct').mockResolvedValue({ ...row, price: 790 });
  const pay = await s.paymentOf(await s.checkout({ product: PRODUCT }));
  expect(pay.amount).toBe(790);
  expect(new URL((await s.checkout({ product: PRODUCT })).headers.get('location')!).searchParams.get('products[0][price]')).toBe('790');
});

test('pending с прежней ценой после смены цены не используется', async () => {
  const s = await shop();
  const u = await userTag('ls', 7, NOW);
  const a = await s.paymentOf(await s.checkout({ product: PRODUCT, u }));
  const row = (await s.repo.getProduct(PRODUCT))!;
  vi.spyOn(s.repo, 'getProduct').mockResolvedValue({ ...row, price: 790 });
  const b = await s.paymentOf(await s.checkout({ product: PRODUCT, u }));
  expect(b.id).not.toBe(a.id);
  expect(b.amount).toBe(790);
});

test('товар скрыли после открытия страницы: 404, платежа нет', async () => {
  const s = await shop();
  const row = (await s.repo.getProduct(PRODUCT))!;
  vi.spyOn(s.repo, 'getProduct').mockResolvedValue({ ...row, status: 'draft' });
  expect((await s.checkout({ product: PRODUCT })).status).toBe(404);
  expect(s.payments()).toHaveLength(0);
});

test.each([
  ['не uuid', 'abc'],
  ['нет такого товара', id(404)],
  ['пусто', ''],
])('/checkout: %s → 404, платежа нет', async (_n, product) => {
  const s = await shop();
  expect((await s.checkout({ product })).status).toBe(404);
  expect(s.payments()).toHaveLength(0);
});

test('товар автора: 404, платежа нет', async () => {
  const s = await shop();
  await s.repo.upsertAuthor(author(6, NOW + 9999));
  await s.repo.createProduct(prod({ id: id(2), authorId: 6, kind: 'external', buyUrl: 'https://example.com/pay', price: 300 }));
  expect((await s.checkout({ product: id(2) })).status).toBe(404);
  expect(s.payments()).toHaveLength(0);
});

test('свой товар без цены или без файлов: 404, платежа нет', async () => {
  const s = await shop();
  await s.repo.createProduct(prod({ id: id(3), price: 0 }));
  await s.repo.createProduct(prod({ id: id(4), fileIds: [] }));
  expect((await s.checkout({ product: id(3) })).status).toBe(404);
  expect((await s.checkout({ product: id(4) })).status).toBe(404);
  expect(s.payments()).toHaveLength(0);
});

test('salesOpen: false → 403 «Продажи откроются скоро», платежа нет', async () => {
  const s = await shop({ salesOpen: false });
  const r = await s.checkout({ product: PRODUCT });
  expect(r.status).toBe(403);
  expect(plain(await r.text())).toContain('Продажи откроются скоро');
  expect(s.payments()).toHaveLength(0);
});

test.each(['https://evil.test', 'null', 'http://polka.test', 'https://polka.test:8443'])('Origin %s → 403, платежа нет', async (origin) => {
  const s = await shop();
  expect((await s.checkout({ product: PRODUCT }, { origin })).status).toBe(403);
  expect(s.payments()).toHaveLength(0);
});

test('Origin совпадает с адресом сайта или не пришёл: пропускаем', async () => {
  const s = await shop();
  expect((await s.checkout({ product: PRODUCT }, { origin: SITE })).status).toBe(303);
  expect((await s.checkout({ product: PRODUCT })).status).toBe(303);
});

test('Origin проверяется раньше остального: закрытые продажи и чужой Origin → 403 без чтения тела', async () => {
  const s = await shop({ salesOpen: false });
  const r = await s.checkout({ product: PRODUCT }, { origin: 'https://evil.test' });
  expect(r.status).toBe(403);
  expect(plain(await r.text())).not.toContain('Продажи откроются скоро');
});

test('21-я попытка за час с одного адреса → 429, платежа нет; другой адрес не задет; через час снова можно', async () => {
  const s = await shop();
  const ip = { 'cf-connecting-ip': '203.0.113.5' };
  for (let i = 0; i < 20; i++) expect((await s.checkout({ product: PRODUCT }, ip)).status).toBe(303);
  const r = await s.checkout({ product: PRODUCT }, ip);
  expect(r.status).toBe(429);
  expect(plain(await r.text())).toContain('Слишком много попыток. Попробуйте через час.');
  expect(s.payments()).toHaveLength(20);
  expect((await s.checkout({ product: PRODUCT }, { 'cf-connecting-ip': '203.0.113.6' })).status).toBe(303);
  s.clock.t += 3600;
  expect((await s.checkout({ product: PRODUCT }, ip)).status).toBe(303);
});

test('лимит считает попытки по отпечатку адреса; без cf-connecting-ip ключ «unknown»', async () => {
  const s = await shop();
  const spy = vi.spyOn(s.repo, 'hitRate');
  await s.checkout({ product: PRODUCT }, { 'cf-connecting-ip': '203.0.113.5' });
  await s.checkout({ product: PRODUCT });
  expect(spy).toHaveBeenNthCalledWith(1, `checkout-ip:${await ipHash('ls', '203.0.113.5')}`, 3600, 20, NOW);
  expect(spy).toHaveBeenNthCalledWith(2, `checkout-ip:${await ipHash('ls', 'unknown')}`, 3600, 20, NOW);
});

test('запрещённые запросы не тратят лимит: 404 и закрытые продажи', async () => {
  const s = await shop();
  const spy = vi.spyOn(s.repo, 'hitRate');
  await s.checkout({ product: id(404) });
  expect(spy).not.toHaveBeenCalled();
});

test('тело не form-urlencoded → 400; тело больше 4 КБ → 400; платежа нет', async () => {
  const s = await shop();
  const json = await s.send('/checkout', { body: JSON.stringify({ product: PRODUCT }), headers: { 'content-type': 'application/json' } });
  expect(json.status).toBe(400);
  const big = await s.send('/checkout', { body: 'product=' + PRODUCT + '&x=' + 'a'.repeat(5000) });
  expect(big.status).toBe(400);
  expect(s.payments()).toHaveLength(0);
});

test('большое тело без content-length (поток) тоже режется', async () => {
  const s = await shop();
  const chunk = new TextEncoder().encode('a'.repeat(1024));
  let n = 0;
  const body = new ReadableStream({
    pull(c) {
      if (n++ < 8) c.enqueue(chunk);
      else c.close();
    },
  });
  const req = new Request('http://other.host/checkout', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, duplex: 'half',
  } as RequestInit);
  expect((await s.handle(req)).status).toBe(400);
});

test('POST на другие адреса и GET /checkout: как раньше (405 и 404)', async () => {
  const s = await shop();
  expect((await s.send('/')).status).toBe(405);
  expect((await s.send('/paid')).status).toBe(405);
  expect((await s.send('/checkout', { method: 'PUT', body: '' })).status).toBe(405);
  expect((await s.get('/checkout')).status).toBe(404);
  expect((await s.send('/nope')).status).toBe(405);
});

test('ответы на POST закрыты от кеша', async () => {
  const s = await shop();
  for (const r of [await s.checkout({ product: id(404) }), await s.restore('a@b.ru')]) {
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
  }
});

// ---------- /paid ----------

async function pending(s: Awaited<ReturnType<typeof shop>>, u?: string) {
  const pay = await s.paymentOf(await s.checkout(u ? { product: PRODUCT, u } : { product: PRODUCT }));
  return { pay, code: await claimCode('ls', pay.id) };
}

const STALE_TEXT = 'Оплата пока не подтвердилась. Если деньги списались, напишите продавцу: мы проверим и пришлём файлы.';

test('/paid: платёж pending дольше 30 минут — без обновления, текст про проверку и ссылка на /terms; ровно 30 минут ещё ждём', async () => {
  const s = await shop();
  const { code } = await pending(s);
  s.clock.t = NOW + 30 * 60; // граница: ещё ждём
  const edge = await (await s.get(`/paid?c=${code}`)).text();
  expect(plain(edge)).toContain('Ждём подтверждения');
  expect(edge).toContain('<meta http-equiv="refresh" content="5">');
  expect(plain(edge)).not.toContain(STALE_TEXT);
  s.clock.t = NOW + 30 * 60 + 1;
  const late = await (await s.get(`/paid?c=${code}`)).text();
  expect(plain(late)).toContain(STALE_TEXT);
  expect(late).not.toContain('http-equiv="refresh"');
  expect(late).toContain('href="/terms"');
  expect(plain(late)).not.toContain('меньше минуты');
});

test('/paid до оплаты: «Ждём подтверждения», кнопка бота, refresh 5; после оплаты «Оплата прошла» без refresh', async () => {
  const s = await shop();
  const { pay, code } = await pending(s);
  const before = await s.get(`/paid?c=${code}`);
  expect(before.status).toBe(200);
  expect(before.headers.get('cache-control')).toBe('no-store');
  const h1 = await before.text();
  expect(plain(h1)).toContain('Ждём подтверждения');
  expect(h1).toContain('<meta http-equiv="refresh" content="5">');
  expect(h1).toContain(`href="${botStartUrl(APP, code)}" rel="noopener"`);
  expect(plain(h1)).toContain('Открыть в Telegram');
  await postPaid(s.api, pay.id, { sum: '490.00' });
  const h2 = await (await s.get(`/paid?c=${code}`)).text();
  expect(plain(h2)).toContain('Оплата прошла');
  expect(h2).not.toContain('http-equiv="refresh"');
  expect(h2).toContain(`href="${botStartUrl(APP, code)}"`);
});

test('/paid: платёж уже с пользователем — «Файлы придут в чат с ботом»; без пользователя этой фразы нет', async () => {
  const s = await shop();
  const a = await pending(s, await userTag('ls', 7, NOW));
  const b = await pending(s);
  expect(plain(await (await s.get(`/paid?c=${a.code}`)).text())).toContain('Файлы придут в чат с ботом');
  expect(plain(await (await s.get(`/paid?c=${b.code}`)).text())).not.toContain('Файлы придут в чат с ботом');
});

test('/paid: цен на странице нет, название товара есть', async () => {
  const s = await shop();
  const { pay, code } = await pending(s);
  await postPaid(s.api, pay.id, { sum: '490.00' });
  const t = plain(await (await s.get(`/paid?c=${code}`)).text());
  expect(t).not.toMatch(/490|₽/);
  expect(t).toContain('Шаблон');
});

test('/paid с поддельным, чужим и пустым кодом, а также для подписки → 404', async () => {
  const s = await shop();
  const { code } = await pending(s);
  const fake = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
  for (const c of [fake, 'c_x', '', await claimCode('ls', id(77))]) {
    const r = await s.get('/paid?c=' + encodeURIComponent(c));
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe('no-store');
  }
  expect((await s.get('/paid')).status).toBe(404);
  const sub: Payment = { id: id(80), userId: 7, kind: 'subscription', refId: '7', amount: 100, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null };
  await s.repo.createPayment(sub);
  expect((await s.get('/paid?c=' + (await claimCode('ls', sub.id)))).status).toBe(404);
});

test('/paid: товар удалён — страница работает без названия', async () => {
  const s = await shop();
  const { code } = await pending(s);
  vi.spyOn(s.repo, 'getProduct').mockResolvedValue(null);
  const r = await s.get(`/paid?c=${code}`);
  expect(r.status).toBe(200);
});

// ---------- /restore ----------

test('GET /restore: форма с полем почты, без JavaScript', async () => {
  const s = await shop();
  const r = await s.get('/restore');
  expect(r.status).toBe(200);
  const h = await r.text();
  expect(h).toContain('<form method="post" action="/restore">');
  expect(h).toMatch(/<input[^>]*type="email"[^>]*name="email"/);
  expect(h).not.toContain('<script');
  expect(gzipSync(h).length).toBeLessThanOrEqual(14 * 1024);
});

async function buyerWithMail(s: Awaited<ReturnType<typeof shop>>, email: string) {
  const pay = await s.paymentOf(await s.checkout({ product: PRODUCT }));
  await postPaid(s.api, pay.id, { sum: '490.00', customer_email: email });
  s.mailer.sent.length = 0; // письмо об оплате не нужно
  return pay;
}

test('/restore одинаков для известной и неизвестной почты; письмо уходит только известной', async () => {
  const s = await shop();
  const pay = await buyerWithMail(s, 'anna@mail.ru');
  const known = await s.restore('anna@mail.ru');
  const unknown = await s.restore('nobody@mail.ru');
  expect(known.status).toBe(200);
  expect(await known.text()).toBe(await unknown.text());
  expect(s.mailer.sent.map((m) => m.to)).toEqual(['anna@mail.ru']);
  expect(s.mailer.sent[0].text).toContain(botStartUrl(APP, await claimCode('ls', pay.id)));
  expect(s.mailer.sent[0].text).toContain('Шаблон');
});

test('/restore: текст ответа и отсутствие адреса в странице', async () => {
  const s = await shop();
  const h = await (await s.restore('anna@mail.ru')).text();
  expect(plain(h)).toContain('Если такая покупка есть, письмо придёт в течение нескольких минут');
  expect(h).not.toContain('anna');
});

test('/restore второй раз на ту же почту через 5 минут: ответ прежний, второго письма нет; через 10 — снова', async () => {
  const s = await shop();
  await buyerWithMail(s, 'anna@mail.ru');
  const a = await (await s.restore('anna@mail.ru')).text();
  s.clock.t += 300;
  expect(await (await s.restore('Anna@Mail.ru ')).text()).toBe(a);
  expect(s.mailer.sent).toHaveLength(1);
  s.clock.t += 300;
  await s.restore('anna@mail.ru');
  expect(s.mailer.sent).toHaveLength(2);
});

test('/restore: 11-я попытка за час с одного адреса — тот же ответ, письма нет, слот почты не тратится', async () => {
  const s = await shop();
  await buyerWithMail(s, 'anna@mail.ru');
  const ip = { 'cf-connecting-ip': '203.0.113.5' };
  let first = '';
  for (let i = 0; i < 10; i++) {
    const t = await (await s.restore(`x${i}@mail.ru`, ip)).text();
    first ||= t;
    expect(t).toBe(first);
  }
  const blocked = await s.restore('anna@mail.ru', ip);
  expect(blocked.status).toBe(200);
  expect(await blocked.text()).toBe(first);
  expect(s.mailer.sent).toHaveLength(0);
  // слот почты anna цел: с другого адреса письмо уйдёт
  await s.restore('anna@mail.ru', { 'cf-connecting-ip': '203.0.113.9' });
  expect(s.mailer.sent.map((m) => m.to)).toEqual(['anna@mail.ru']);
});

test('/restore: ключи лимитов и порядок (адрес раньше почты)', async () => {
  const s = await shop();
  const spy = vi.spyOn(s.repo, 'hitRate');
  await s.restore('Anna@mail.ru', { 'cf-connecting-ip': '203.0.113.5' });
  expect(spy.mock.calls).toEqual([
    [`restore-ip:${await ipHash('ls', '203.0.113.5')}`, 3600, 10, NOW],
    [`restore-mail:${await emailHash('ls', 'anna@mail.ru')}`, 600, 1, NOW],
  ]);
});

test.each(['', 'nobody', 'a@', '@b.ru', 'a b@c.ru', 'a@b@c.ru', 'a@b .ru'])('/restore: «%s» → форма с «Проверьте адрес почты», 400, лимиты не тронуты', async (email) => {
  const s = await shop();
  const spy = vi.spyOn(s.repo, 'hitRate');
  const r = await s.restore(email);
  expect(r.status).toBe(400);
  const h = await r.text();
  expect(plain(h)).toContain('Проверьте адрес почты');
  expect(h).toContain('<form method="post" action="/restore">');
  expect(spy).not.toHaveBeenCalled();
  expect(s.mailer.sent).toHaveLength(0);
});

test('/restore: при ошибке введённый адрес возвращается в поле, разметка экранируется', async () => {
  const s = await shop();
  const h = await (await s.restore('a"><b b@')).text();
  expect(h).toContain('value="a&quot;&gt;&lt;b b@"');
  expect(h).not.toContain('<b b@');
});

test('/restore: сбой почты — алерт админам без адреса, ответ тот же', async () => {
  const s = await shop();
  await buyerWithMail(s, 'anna@mail.ru');
  const ok = await (await s.restore('nobody@mail.ru')).text();
  s.mailer.fail = true;
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await s.restore('anna@mail.ru');
  expect(r.status).toBe(200);
  expect(await r.text()).toBe(ok);
  const alerts = s.bot.calls.filter((c) => c.kind === 'message');
  expect(alerts).toHaveLength(1);
  expect(JSON.stringify(alerts) + JSON.stringify(log.mock.calls)).not.toContain('anna');
});

test('/restore: в письмо идут только оплаченные покупки; удалённый товар — «Мини-продукт»', async () => {
  const s = await shop();
  const paid = await buyerWithMail(s, 'anna@mail.ru');
  const unpaid = await s.paymentOf(await s.checkout({ product: PRODUCT }));
  expect(unpaid.status).toBe('pending');
  const real = s.repo.getProduct.bind(s.repo);
  vi.spyOn(s.repo, 'getProduct').mockImplementation(async (pid) => (pid === PRODUCT ? null : real(pid)));
  await s.restore('anna@mail.ru');
  const text = s.mailer.sent[0].text;
  expect(text).toContain('Мини-продукт');
  expect(text).toContain(await claimCode('ls', paid.id));
  expect(text).not.toContain(await claimCode('ls', unpaid.id));
});

test('/restore: чужой Origin → 403, письма нет; почту и адрес в БД не пишем в открытом виде', async () => {
  const s = await shop();
  await buyerWithMail(s, 'anna@mail.ru');
  expect((await s.restore('anna@mail.ru', { origin: 'https://evil.test' })).status).toBe(403);
  expect(s.mailer.sent).toHaveLength(0);
  await s.restore('anna@mail.ru', { 'cf-connecting-ip': '203.0.113.5' });
  const dump = JSON.stringify(Object.fromEntries(Object.entries(s.repo).map(([k, v]) => [k, v instanceof Map ? [...v] : v])));
  expect(dump).not.toContain('anna@mail.ru');
  expect(dump).not.toContain('203.0.113.5');
});

test('страницы покупки и восстановления: без скриптов, не тяжелее 14 КБ, со ссылкой на главную', async () => {
  const s = await shop();
  const { code } = await pending(s);
  for (const path of ['/restore', `/paid?c=${code}`]) {
    const h = await (await s.get(path)).text();
    expect(h).not.toContain('<script');
    expect(h).toContain('href="/"');
    expect(gzipSync(h).length).toBeLessThanOrEqual(14 * 1024);
  }
});

// ---------- разбор замечаний ----------

test('referrer-policy сайта — same-origin: иначе браузер шлёт Origin: null и форма получает 403; на POST-ответах тоже', async () => {
  const s = await shop();
  expect((await s.get('/restore')).headers.get('referrer-policy')).toBe('same-origin');
  expect((await s.checkout({ product: id(404) })).headers.get('referrer-policy')).toBe('same-origin');
  expect((await s.checkout({ product: PRODUCT }, { origin: 'null' })).status).toBe(403);
});

test.each([
  ['subscription', '7'],
  ['promotion', id(90)],
  ['service', id(91)],
] as const)('ссылка оплаты для %s не получает urlSuccess и urlReturn даже с siteUrl', async (kind, refId) => {
  const s = await shop();
  const { createPayment } = await import('../../server/routes/billing');
  const { url } = await createPayment(s.deps, 7, kind, refId, 100, 'Т', '/p/x');
  const q = new URL(url).searchParams;
  expect(q.has('urlSuccess') || q.has('urlReturn')).toBe(false);
  const buy = await createPayment(s.deps, 7, 'purchase', PRODUCT, 100, 'Т', '/p/x');
  expect(new URL(buy.url).searchParams.get('urlReturn')).toBe(`${SITE}/p/x`);
});

test('/restore с waitUntil: ответ готов до работы по адресу; письмо уходит позже; сбой почты — алерт', async () => {
  const s = await shop();
  await buyerWithMail(s, 'anna@mail.ru');
  const later: Promise<unknown>[] = [];
  const send = (email: string) =>
    s.handle(new Request('http://other.host/restore', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email }).toString(),
    }), (p) => later.push(p));
  const lookup = vi.spyOn(s.repo, 'paymentsByEmail');
  const r = await send('anna@mail.ru');
  expect(r.status).toBe(200);
  expect(s.mailer.sent).toHaveLength(0);
  expect(later).toHaveLength(1);
  await Promise.all(later);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(s.mailer.sent.map((m) => m.to)).toEqual(['anna@mail.ru']);

  s.clock.t += 600;
  s.mailer.fail = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  later.length = 0;
  expect((await send('anna@mail.ru')).status).toBe(200);
  expect(s.bot.calls.filter((c) => c.kind === 'message')).toHaveLength(0);
  await Promise.all(later);
  expect(s.bot.calls.filter((c) => c.kind === 'message')).toHaveLength(1);
});

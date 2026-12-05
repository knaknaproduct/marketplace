import fixture from '../fixtures/prodamus-webhook.json';
import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { applyPaid, handlers } from '../../server/payments';
import { createPayment } from '../../server/routes/billing';
import { signProdamus } from '../../server/prodamus';
import type { Deps } from '../../server/deps';
import type { Payment } from '../../shared/types';
import { FakeBot, FakeMailer } from '../helpers';

const SECRET = fixture.secret;
const NOW = 1_700_000_000;
const PAY_ID = '3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f';

const pending = (over: Partial<Payment> = {}): Payment => ({
  id: PAY_ID, userId: 7, kind: 'purchase', refId: 'p1', amount: 1000, status: 'pending',
  prodamusId: null, paidAt: null, deliveredAt: null, ...over,
});

function setup(payments: Payment[] = [pending()]) {
  const repo = new MemoryRepo();
  repo.seed({ payments });
  const deps: Deps = {
    repo, bot: new FakeBot(), botToken: 't', now: () => NOW, adminIds: [],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: SECRET },
    appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  };
  return { repo, deps, handle: makeHandler(deps) };
}

/** Вложенный объект → плоская form-urlencoded строка с products[0][name] (как шлёт Prodamus). */
function flatten(v: unknown, prefix = '', out: [string, string][] = []): [string, string][] {
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}[${k}]` : k, out);
  } else out.push([prefix, String(v)]);
  return out;
}

async function hook(
  handle: (r: Request) => Promise<Response>,
  over: Record<string, unknown> = {},
  opts: { secret?: string; sign?: string | null } = {},
) {
  const fields = { ...fixture.data, order_num: PAY_ID, order_id: '555', sum: '1000.00', ...over };
  const sign = opts.sign === undefined ? await signProdamus(fields, opts.secret ?? SECRET) : opts.sign;
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (sign !== null) headers.Sign = sign;
  return handle(
    new Request('http://x/api/pay/webhook', {
      method: 'POST',
      headers,
      body: new URLSearchParams(flatten(fields)).toString(),
    }),
  );
}

let calls: Payment[];
const orig = { ...handlers };
beforeEach(() => {
  calls = [];
  handlers.purchase = async (_d, p) => void calls.push(p);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  Object.assign(handlers, orig);
  vi.restoreAllMocks();
});

test('два одинаковых вебхука: applied, затем duplicate; обработчик вида — ровно один раз', async () => {
  const { repo, deps, handle } = setup();
  expect(await hook(handle).then((r) => r.status)).toBe(200);
  expect(await hook(handle).then(async (r) => [r.status, await r.text()])).toEqual([200, 'success']);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ id: PAY_ID, status: 'paid', prodamusId: '555', paidAt: NOW });
  expect(await repo.getPayment(PAY_ID)).toMatchObject({ status: 'paid', prodamusId: '555', paidAt: NOW });
  // напрямую: второй вызов — duplicate
  expect(await applyPaid(deps, PAY_ID, '555', NOW)).toBe('duplicate');
  expect(calls).toHaveLength(1);
});

test('applyPaid: applied → duplicate → unknown, обработчик нужного вида', async () => {
  const { deps } = setup([pending(), pending({ id: '11111111-1111-4111-8111-111111111111', kind: 'service' })]);
  expect(await applyPaid(deps, PAY_ID, '1', NOW)).toBe('applied');
  expect(await applyPaid(deps, PAY_ID, '1', NOW)).toBe('duplicate');
  expect(await applyPaid(deps, '22222222-2222-4222-8222-222222222222', '2', NOW)).toBe('unknown');
  expect(await applyPaid(deps, 'not-a-uuid', '2', NOW)).toBe('unknown');
  expect(calls).toHaveLength(1);
});

test('параллельные вебхуки: обработчик вызван один раз', async () => {
  const { handle } = setup();
  const rs = await Promise.all([hook(handle), hook(handle), hook(handle)]);
  expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
  expect(calls).toHaveLength(1);
});

test('неверная подпись → 400, платёж pending; нет заголовка Sign → 400; подпись чужим секретом → 400', async () => {
  const { repo, handle } = setup();
  expect((await hook(handle, {}, { sign: 'ab'.repeat(32) })).status).toBe(400);
  expect((await hook(handle, {}, { sign: null })).status).toBe(400);
  expect((await hook(handle, {}, { secret: 'other' })).status).toBe(400);
  expect((await hook(handle, { sum: '1.00' }, { sign: await signProdamus({ ...fixture.data, order_num: PAY_ID, order_id: '555', sum: '1000.00' }, SECRET) })).status).toBe(400);
  expect((await repo.getPayment(PAY_ID))?.status).toBe('pending');
  expect(calls).toHaveLength(0);
});

test('пустой секрет в конфиге: любой вебхук отклоняется', async () => {
  const { repo, deps } = setup();
  deps.prodamus.secret = '';
  const handle = makeHandler(deps);
  expect((await hook(handle)).status).toBe(400);
  expect((await repo.getPayment(PAY_ID))?.status).toBe('pending');
});

test('неизвестный order_num → 200, ничего не меняется, console.error', async () => {
  const { repo, handle } = setup();
  const r = await hook(handle, { order_num: '22222222-2222-4222-8222-222222222222' });
  expect(r.status).toBe(200);
  expect(console.error).toHaveBeenCalled();
  expect((await repo.getPayment(PAY_ID))?.status).toBe('pending');
  expect(calls).toHaveLength(0);
  // не-uuid (как "test" в примере из доков) не роняет базу
  expect((await hook(handle, { order_num: 'test' })).status).toBe(200);
});

test("payment_status='order_canceled' → 200, без изменений", async () => {
  const { repo, handle } = setup();
  expect((await hook(handle, { payment_status: 'order_canceled' })).status).toBe(200);
  expect(await repo.getPayment(PAY_ID)).toMatchObject({ status: 'pending', prodamusId: null });
  expect(calls).toHaveLength(0);
});

test('сумма вебхука не совпала с платежом → 200, не применяем, pending, console.error', async () => {
  const { repo, handle } = setup();
  for (const sum of ['1.00', '999.99', '1000.01', 'abc', '']) {
    expect((await hook(handle, { sum })).status).toBe(200);
  }
  expect((await hook(handle, { currency: 'usd' })).status).toBe(200);
  expect(console.error).toHaveBeenCalled();
  expect((await repo.getPayment(PAY_ID))?.status).toBe('pending');
  expect(calls).toHaveLength(0);
  // верная сумма в разных записях принимается
  expect((await hook(handle, { sum: '1000', currency: 'rub' })).status).toBe(200);
  expect(calls).toHaveLength(1);
});

test('обработчик упал после markPaid → всё равно 200, платёж записан как paid', async () => {
  const { repo, handle } = setup();
  handlers.purchase = async () => {
    throw new Error('boom');
  };
  const r = await hook(handle);
  expect(r.status).toBe(200);
  expect(await r.text()).toBe('success');
  expect((await repo.getPayment(PAY_ID))?.status).toBe('paid');
  expect(console.error).toHaveBeenCalled();
});

test('все четыре вида имеют обработчик; service без заказа бросает (promotion/purchase/subscription/service проверяются своими тестами)', async () => {
  expect(Object.keys(orig).sort()).toEqual(['promotion', 'purchase', 'service', 'subscription']);
  await expect(orig.service(setup().deps, { ...pending({ kind: 'service' }), userId: 7 })).rejects.toThrow('заказа');
});

test('webhook: GET → 405, пустое тело → 400', async () => {
  const { handle } = setup();
  expect((await handle(new Request('http://x/api/pay/webhook'))).status).toBe(405);
  expect((await handle(new Request('http://x/api/pay/webhook', { method: 'POST', headers: { Sign: 'ab' } }))).status).toBe(400);
});

test('createPayment: pending с uuid, ссылка с order_id=id и ценой', async () => {
  const { repo, deps } = setup([]);
  const { payment, url } = await createPayment(deps, 7, 'purchase', 'p1', 490, 'Шаблон');
  expect(payment).toMatchObject({ userId: 7, kind: 'purchase', refId: 'p1', amount: 490, status: 'pending', prodamusId: null });
  expect(payment.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(await repo.getPayment(payment.id)).toEqual(payment);
  const q = new URL(url).searchParams;
  expect(q.get('order_id')).toBe(payment.id);
  expect(q.get('products[0][price]')).toBe('490');
  expect(q.get('products[0][name]')).toBe('Шаблон');
  expect(q.has('urlSuccess') || q.has('urlReturn')).toBe(false); // без siteUrl адресов возврата нет
});

const logged = () => (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0])).join('\n');

test('повторная оплата того же заказа (другой order_id Prodamus): 200, но в логе оба id, сумма, платёж', async () => {
  const { repo, handle } = setup();
  await hook(handle, { order_id: '555' });
  expect(console.error).not.toHaveBeenCalled();
  expect((await hook(handle, { order_id: '777' })).status).toBe(200);
  const log = logged();
  expect(log).toContain('DOUBLE PAYMENT');
  expect(log).toContain(PAY_ID);
  expect(log).toContain('recorded_prodamus_id=555');
  expect(log).toContain('order_id=777');
  expect(log).toContain('sum=1000.00');
  expect(log).toContain('e***@domain.com'); // почта замаскирована
  expect(log).not.toContain('email@domain.com');
  expect(log).not.toContain('+79999999999');
  expect(calls).toHaveLength(1);
  expect((await repo.getPayment(PAY_ID))?.prodamusId).toBe('555');
  // тот же order_id (ретрай Prodamus) — не двойная оплата, без лога
  vi.mocked(console.error).mockClear();
  await hook(handle, { order_id: '555' });
  expect(console.error).not.toHaveBeenCalled();
});

test('demo_mode: не применяем (200, лог), pending; с allowDemo — применяем', async () => {
  const { repo, handle } = setup();
  expect((await hook(handle, { demo_mode: '1' })).status).toBe(200);
  expect(logged()).toContain('demo_mode');
  expect(await repo.getPayment(PAY_ID)).toMatchObject({ status: 'pending' });
  expect(calls).toHaveLength(0);
  expect((await hook(handle, { demo_mode: '0' })).status).toBe(200);
  expect(calls).toHaveLength(1);

  const t = setup();
  t.deps.prodamus.allowDemo = true;
  expect((await hook(makeHandler(t.deps), { demo_mode: '1' })).status).toBe(200);
  expect((await t.repo.getPayment(PAY_ID))?.status).toBe('paid');
});

test('нарушение unique(prodamus_id) другим платежом → 200 и лог, не 500', async () => {
  const other = '11111111-1111-4111-8111-111111111111';
  const { repo, handle } = setup([pending(), pending({ id: other })]);
  await hook(handle, { order_num: other, order_id: '555' });
  const r = await hook(handle, { order_id: '555' });
  expect(r.status).toBe(200);
  expect(logged()).toContain('already used');
  expect((await repo.getPayment(PAY_ID))?.status).toBe('pending');
});

test('несовпадение суммы логирует контекст для разбора', async () => {
  const { handle } = setup();
  await hook(handle, { sum: '900.00' });
  expect(logged()).toMatch(/sum mismatch.*order_id=555.*sum=900\.00/s);
});

test('createPayment: не целая / неположительная сумма → ошибка, платёж не создан', async () => {
  const { deps } = setup([]);
  for (const a of [0, -5, 1.5, NaN]) await expect(createPayment(deps, 7, 'purchase', 'p1', a, 't')).rejects.toThrow();
});

test('оплата без пользователя (сайт): учитывается, обработчик не зовётся, повтор — duplicate', async () => {
  const { deps, repo } = setup([pending({ userId: null })]);
  expect(await applyPaid(deps, PAY_ID, 'pd-site', NOW)).toBe('applied');
  expect(calls).toHaveLength(0);
  expect((await repo.getPayment(PAY_ID))?.status).toBe('paid');
  expect(await applyPaid(deps, PAY_ID, 'pd-site', NOW)).toBe('duplicate');
  expect(calls).toHaveLength(0);
});

import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { applyPaid } from '../../server/payments';
import { freeFrom } from '../../server/promotions';
import type { Deps } from '../../server/deps';
import type { Promotion } from '../../shared/types';
import { FakeBot, FakeMailer, signInitData } from '../helpers';
import { author, DAY, id, NOW, prod, TOKEN } from './engagement-setup';

const U = 7;
const ADMIN = 99;
const SEC = id(900);
const SEC2 = id(901);
const MY = id(1);

function setup() {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const state = { now: NOW };
  const deps: Deps = {
    repo, bot, botToken: TOKEN, now: () => state.now, adminIds: [ADMIN],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: 'k' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  };
  const handle = makeHandler(deps);
  const call = async (method: string, path: string, userId = U, body?: unknown) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  repo.seed({
    sections: [{ id: SEC, title: 'С1', emoji: '📚', sort: 1 }, { id: SEC2, title: 'С2', emoji: '📚', sort: 2 }],
    products: [
      prod({ id: MY, authorId: U, kind: 'external', sectionId: SEC, title: 'Мой товар' }),
      prod({ id: id(2), authorId: 8, kind: 'external', sectionId: SEC, title: 'Чужой' }),
      prod({ id: id(3), authorId: U, kind: 'external', sectionId: SEC, status: 'draft', title: 'Черновик' }),
    ],
  });
  const promo = (n: number, productId: string, type: Promotion['type'], startsAt: number | null, endsAt: number | null): Promotion => ({
    id: id(100 + n), productId, type, startsAt, endsAt, paymentId: null,
  });
  /** Топы других товаров раздела SEC с заданными концами. */
  const fill = (ends: number[], type: Promotion['type'] = 'top', starts: number = NOW - DAY) => {
    const products = ends.map((_, i) => prod({ id: id(200 + i), authorId: 8, kind: 'external', sectionId: SEC }));
    repo.seed({
      products,
      promotions: ends.map((e, i) => promo(i, id(200 + i), type, starts, e)),
    });
  };
  const buy = async (type: string, productId = MY) => {
    const r = await call('POST', '/author/promotions', U, { productId, type });
    if (r.status !== 200) return { status: r.status as number };
    const { url } = (await r.json()) as { url: string };
    return { status: 200, orderId: new URL(url).searchParams.get('order_id')! };
  };
  const pay = async (orderId: string) => applyPaid(deps, orderId, 'pr-' + orderId, state.now);
  return { repo, bot, deps, call, state, fill, promo, buy, pay };
}

const ready = async () => {
  const s = setup();
  await s.repo.upsertAuthor(author(U, null, NOW + 30 * DAY));
  await s.repo.upsertAuthor(author(8, null, NOW + 30 * DAY));
  return s;
};

describe('freeFrom', () => {
  test('3 активных топа в разделе → минимальный endsAt', async () => {
    const s = await ready();
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY, NOW + 3 * DAY]);
    expect(await freeFrom(s.deps, 'top', SEC, 7, NOW)).toBe(NOW + 2 * DAY);
  });

  test('менее slots занято → now', async () => {
    const s = await ready();
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY]);
    expect(await freeFrom(s.deps, 'top', SEC, 7, NOW)).toBe(NOW);
  });

  test('топ другого раздела не считается', async () => {
    const s = await ready();
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY, NOW + 3 * DAY]);
    expect(await freeFrom(s.deps, 'top', SEC2, 7, NOW)).toBe(NOW);
  });

  test('баннеры считаются по всему маркетплейсу', async () => {
    const s = await ready();
    s.fill([NOW + 4 * DAY, NOW + 2 * DAY, NOW + 6 * DAY], 'banner');
    expect(await freeFrom(s.deps, 'banner', null, 7, NOW)).toBe(NOW + 2 * DAY);
  });

  test('mailing и slots=null → now', async () => {
    const s = await ready();
    expect(await freeFrom(s.deps, 'mailing', null, 0, NOW)).toBe(NOW);
    s.repo.setTariff({ code: 'top', title: 'Топ', price: 700, days: 7, slots: null });
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY, NOW + 3 * DAY]);
    expect(await freeFrom(s.deps, 'top', SEC, 7, NOW)).toBe(NOW);
  });

  test('запланированный в будущем промо считается в окне', async () => {
    const s = await ready();
    // Активный до now+5д и два будущих (с now+3д): в now+3д одновременно 3 → окно с now занято.
    s.fill([NOW + DAY, NOW + 5 * DAY]);
    s.repo.seed({
      products: [prod({ id: id(300), authorId: 8, kind: 'external', sectionId: SEC }), prod({ id: id(301), authorId: 8, kind: 'external', sectionId: SEC })],
      promotions: [s.promo(50, id(300), 'top', NOW + 3 * DAY, NOW + 10 * DAY), s.promo(51, id(301), 'top', NOW + 3 * DAY, NOW + 12 * DAY)],
    });
    // t=now и t=now+1д: в now+3д занято 3 (активный + 2 будущих); t=now+5д: остаются 2 < 3.
    expect(await freeFrom(s.deps, 'top', SEC, 7, NOW)).toBe(NOW + 5 * DAY);
  });
});

describe('POST /author/promotions', () => {
  test('чужой товар → 400', async () => {
    const s = await ready();
    expect((await s.buy('top', id(2))).status).toBe(400);
  });

  test('невидимый (черновик) товар → 400', async () => {
    const s = await ready();
    expect((await s.buy('top', id(3))).status).toBe(400);
  });

  test('несуществующий товар и неверный тип → 400', async () => {
    const s = await ready();
    expect((await s.buy('top', id(999))).status).toBe(400);
    expect((await s.buy('vip')).status).toBe(400);
  });

  test('не автор → 403', async () => {
    const s = setup();
    expect((await s.buy('top')).status).toBe(403);
  });

  test('создаёт промо без окна и платёж по цене тарифа', async () => {
    const s = await ready();
    const r = await s.buy('top');
    expect(r.status).toBe(200);
    const p = (await s.repo.getPayment(r.orderId!))!;
    expect(p).toMatchObject({ kind: 'promotion', amount: 700, userId: U, status: 'pending' });
    const promo = (await s.repo.getPromotion(p.refId))!;
    expect(promo).toMatchObject({ productId: MY, type: 'top', startsAt: null, endsAt: null, paymentId: p.id });
  });

  test('тариф с ценой 0 → ошибка, промо не создаётся', async () => {
    const s = await ready();
    s.repo.setTariff({ code: 'top', title: 'Топ', price: 0, days: 7, slots: 3 });
    expect((await s.buy('top')).status).toBeGreaterThanOrEqual(400);
    expect(await s.repo.hasPromotions(MY)).toBe(false);
  });
});

describe('оплата', () => {
  test('свободный слот: окно now..now+7д, автору уходят даты', async () => {
    const s = await ready();
    const { orderId } = await s.buy('top');
    expect(await s.pay(orderId!)).toBe('applied');
    const [promo] = await s.repo.listAuthorPromotions(U);
    expect(promo).toMatchObject({ startsAt: NOW, endsAt: NOW + 7 * DAY });
    expect(s.bot.calls.some((m) => m.kind === 'message' && m.chatId === U && /\d{2}\.\d{2}\.\d{4}/.test(m.text))).toBe(true);
  });

  test('слот заняли между созданием и оплатой → startsAt сдвинут', async () => {
    const s = await ready();
    const { orderId } = await s.buy('top');
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY, NOW + 3 * DAY]);
    await s.pay(orderId!);
    const [promo] = await s.repo.listAuthorPromotions(U);
    expect(promo).toMatchObject({ startsAt: NOW + 2 * DAY, endsAt: NOW + 9 * DAY });
  });

  test('повторный вызов обработчика идемпотентен', async () => {
    const s = await ready();
    const { orderId } = await s.buy('top');
    await s.pay(orderId!);
    const payment = (await s.repo.getPayment(orderId!))!;
    s.state.now = NOW + DAY;
    const { handlers } = await import('../../server/payments');
    await handlers.promotion(s.deps, { ...payment, userId: U });
    const [promo] = await s.repo.listAuthorPromotions(U);
    expect(promo).toMatchObject({ startsAt: NOW, endsAt: NOW + 7 * DAY });
  });

  test('mailing: окно now..now, админам «Оплачен пост в рассылке»', async () => {
    const s = await ready();
    const { orderId } = await s.buy('mailing');
    await s.pay(orderId!);
    const [promo] = await s.repo.listAuthorPromotions(U);
    expect(promo).toMatchObject({ type: 'mailing', startsAt: NOW, endsAt: NOW });
    expect(s.bot.calls).toContainEqual(expect.objectContaining({ kind: 'message', chatId: ADMIN, text: 'Оплачен пост в рассылке: «Мой товар»' }));
  });

  test('нет промо по refId → applyPaid шлёт алерт админам', async () => {
    const s = await ready();
    await s.repo.createPayment({
      id: id(555), userId: U, kind: 'promotion', refId: id(777), amount: 700, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null,
    });
    expect(await s.pay(id(555))).toBe('applied');
    expect(s.bot.calls).toContainEqual(
      expect.objectContaining({ kind: 'message', chatId: ADMIN, text: expect.stringContaining('Оплачено, обработка не удалась: promotion') }),
    );
  });

  test('два assignPromotionWindow при slots-1 занятых → разные окна', async () => {
    const s = await ready();
    s.fill([NOW + 4 * DAY, NOW + 4 * DAY]); // slots=3, занято 2
    const mk = async (n: number) => {
      const pid = id(400 + n);
      s.repo.seed({ promotions: [{ id: pid, productId: MY, type: 'top', startsAt: null, endsAt: null, paymentId: null }] });
      return s.repo.assignPromotionWindow(pid, 'top', SEC, 7, 3, NOW);
    };
    const [a, b] = await Promise.all([mk(1), mk(2)]);
    expect(a).toEqual({ startsAt: NOW, endsAt: NOW + 7 * DAY });
    expect(b).toEqual({ startsAt: NOW + 4 * DAY, endsAt: NOW + 11 * DAY });
    expect(await s.repo.assignPromotionWindow(id(401), 'top', SEC, 7, 3, NOW)).toBeNull();
  });

  test('slots<1: offer не предлагает вид, POST → 400', async () => {
    const s = await ready();
    s.repo.setTariff({ code: 'top', title: 'Топ раздела', price: 700, days: 7, slots: 0 });
    const r = await s.call('GET', `/author/promotions/offer?productId=${MY}`);
    expect(((await r.json()) as { type: string }[]).map((o) => o.type)).toEqual(['banner', 'mailing']);
    expect((await s.buy('top')).status).toBe(400);
    expect(await s.repo.hasPromotions(MY)).toBe(false);
  });
});

describe('влияние на каталог', () => {
  const ids = async (s: Awaited<ReturnType<typeof ready>>) => {
    const r = await s.call('GET', '/products');
    const b = (await r.json()) as { items: { id: string; badge: string | null }[] };
    return b.items;
  };

  test('активный топ поднимает товар и даёт бейдж; после endsAt бейдж пропадает', async () => {
    const s = await ready();
    s.repo.seed({ products: [prod({ id: id(5), authorId: null, sectionId: SEC, createdAt: NOW - 1 })] });
    const { orderId } = await s.buy('top');
    await s.pay(orderId!);
    const items = await ids(s);
    expect(items[0]).toMatchObject({ id: MY, badge: 'top' });

    s.state.now = NOW + 8 * DAY;
    const after = await (async () => {
      const handle = makeHandler(s.deps);
      const r = await handle(new Request('http://x/api/products', {
        headers: { 'x-init-data': await signInitData(TOKEN, { id: U, first_name: 'U' }, NOW + 8 * DAY) },
      }));
      return ((await r.json()) as { items: { id: string; badge: string | null }[] }).items;
    })();
    expect(after.find((i) => i.id === MY)!.badge).not.toBe('top');
  });
});

describe('GET offer и список', () => {
  test('offer по top/banner/mailing с freeFrom', async () => {
    const s = await ready();
    s.fill([NOW + 5 * DAY, NOW + 2 * DAY, NOW + 3 * DAY]);
    const r = await s.call('GET', `/author/promotions/offer?productId=${MY}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([
      { type: 'top', title: 'Топ раздела', price: 700, days: 7, freeFrom: NOW + 2 * DAY },
      { type: 'banner', title: 'Баннер', price: 1500, days: 7, freeFrom: NOW },
      { type: 'mailing', title: 'Рассылка', price: 1000, days: 0, freeFrom: NOW },
    ]);
  });

  test('offer чужого товара → 400', async () => {
    const s = await ready();
    expect((await s.call('GET', `/author/promotions/offer?productId=${id(2)}`)).status).toBe(400);
  });

  test('GET /author/promotions — только свои', async () => {
    const s = await ready();
    s.fill([NOW + 5 * DAY]);
    const { orderId } = await s.buy('top');
    await s.pay(orderId!);
    const r = await s.call('GET', '/author/promotions');
    const list = (await r.json()) as Promotion[];
    expect(list).toHaveLength(1);
    expect(list[0].productId).toBe(MY);
  });
});

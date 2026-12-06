// Админ-API: /api/admin/*. Доступ только админам (проверка в adminRoute до любой работы).
import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, body, HttpError, json, str, UUID } from '../http';
import { BROADCAST_SEGMENTS, type ProductRow } from '../repo';
import type { Broadcast, Collection, Order, Payment, Promotion, Report, Section, Service, Tariff } from '../../shared/types';
import { deliverAndAlert } from '../delivery';
import { DAY } from '../slots';
import { toPublicProduct } from './catalog';
import { int, parseProductInput, PRODUCT_INPUT_KEYS, type ProductInput } from './author.validate';

const notFound = () => new HttpError(404, 'Не найдено');
const uuid = (v: string) => {
  if (!UUID.test(v)) throw notFound();
  return v;
};
const isDup = (e: unknown) => (e as { code?: string }).code === '23505';
const isInUse = (e: unknown) => (e as { code?: string }).code === '23503';

const PROMO_TYPES: Promotion['type'][] = ['top', 'banner', 'mailing'];
const KINDS: Payment['kind'][] = ['purchase', 'subscription', 'promotion', 'service'];
const ORDER_STATUSES: Order['status'][] = ['in_work', 'done', 'paid'];
const REPORT_STATUSES: Report['status'][] = ['open', 'hidden', 'rejected'];
const PROMO_CODE = /^[a-z0-9_]{2,32}$/;
const MAX_FILE_IDS = 30;

const given = (b: Record<string, unknown>, k: string) => b[k] !== undefined;
function nonEmpty<T extends object>(patch: T): T {
  if (Object.keys(patch).length === 0) throw bad('Нечего менять');
  return patch;
}

// --- Разделы, коллекции, услуги ---

function parseSection(b: Record<string, unknown>, create: boolean): Partial<Omit<Section, 'id'>> {
  const out: Partial<Omit<Section, 'id'>> = {};
  if (create || given(b, 'title')) out.title = str(b.title, 'title', 1, 60);
  if (given(b, 'emoji')) out.emoji = str(b.emoji, 'emoji', 0, 8);
  else if (create) out.emoji = '';
  if (given(b, 'sort')) out.sort = int(b.sort, 'sort', 0, 100_000);
  else if (create) out.sort = 0;
  return out;
}

function parseCollection(b: Record<string, unknown>, create: boolean): Partial<Omit<Collection, 'id'>> {
  const out: Partial<Omit<Collection, 'id'>> = {};
  if (create || given(b, 'title')) out.title = str(b.title, 'title', 1, 80);
  if (given(b, 'description')) out.description = str(b.description, 'description', 0, 500);
  else if (create) out.description = '';
  if (given(b, 'sort')) out.sort = int(b.sort, 'sort', 0, 100_000);
  else if (create) out.sort = 0;
  if (given(b, 'productIds') || create) {
    const ids = b.productIds ?? [];
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every((x) => typeof x === 'string' && UUID.test(x))) throw bad('productIds: до 100 id товаров');
    out.productIds = [...new Set(ids as string[])];
  }
  return out;
}

function parseService(b: Record<string, unknown>, create: boolean): Partial<Omit<Service, 'id'>> {
  const out: Partial<Omit<Service, 'id'>> = {};
  if (create || given(b, 'title')) out.title = str(b.title, 'title', 1, 100);
  if (given(b, 'description')) out.description = str(b.description, 'description', 0, 1000);
  else if (create) out.description = '';
  if (create || given(b, 'price')) out.price = int(b.price, 'price', 1, 1_000_000);
  if (given(b, 'active')) {
    if (typeof b.active !== 'boolean') throw bad('active: ожидается true/false');
    out.active = b.active;
  } else if (create) out.active = true;
  return out;
}

/** Общий CRUD для sections/collections/services: list/create/patch/delete. */
async function crud<T extends { id: string }>(
  req: Request, id: string | undefined, ops: {
    list: () => Promise<T[]>;
    create: (b: Record<string, unknown>) => Promise<T>;
    patch: (id: string, b: Record<string, unknown>) => Promise<T | null>;
    remove: (id: string) => Promise<boolean>;
  },
): Promise<Response> {
  const m = req.method;
  if (id === undefined) {
    if (m === 'GET') return json(200, await ops.list());
    if (m === 'POST') return json(200, await ops.create(await body(req)));
    throw notFound();
  }
  uuid(id);
  if (m === 'PATCH') {
    const r = await ops.patch(id, await body(req));
    if (!r) throw notFound();
    return json(200, r);
  }
  if (m === 'DELETE') {
    let ok: boolean;
    try {
      ok = await ops.remove(id);
    } catch (e) {
      if (isInUse(e)) throw new HttpError(409, 'Есть связанные записи — удалить нельзя');
      throw e;
    }
    if (!ok) throw notFound();
    return json(204);
  }
  throw notFound();
}

// --- Тарифы ---

async function patchTariff(deps: Deps, req: Request, code: string): Promise<Response> {
  const codes: Tariff['code'][] = ['sub', 'top', 'banner', 'mailing'];
  const c = codes.find((x) => x === code);
  if (!c || req.method !== 'PATCH') throw notFound();
  const b = await body(req);
  const patch: Partial<Pick<Tariff, 'price' | 'days' | 'slots'>> = {};
  if (given(b, 'price')) patch.price = int(b.price, 'price', 0, 1_000_000);
  if (given(b, 'days')) patch.days = int(b.days, 'days', 0, 3650);
  if (given(b, 'slots')) patch.slots = b.slots === null ? null : int(b.slots, 'slots', 0, 1000);
  const t = await deps.repo.updateTariff(c, nonEmpty(patch));
  if (!t) throw notFound();
  return json(200, t);
}

// --- Промо-ссылки ---

async function promoLinks(deps: Deps, req: Request): Promise<Response> {
  if (req.method === 'POST') {
    const b = await body(req);
    if (typeof b.code !== 'string' || !PROMO_CODE.test(b.code)) throw bad('code: a-z, 0-9, _ , 2–32 символа');
    const link = {
      code: b.code, label: b.label === undefined ? '' : str(b.label, 'label', 0, 100),
      trialDays: int(b.trialDays, 'trialDays', 0, 365), createdAt: deps.now(),
    };
    try {
      await deps.repo.createPromoLink(link);
    } catch (e) {
      if (isDup(e)) throw new HttpError(409, 'Такой код уже есть');
      throw e;
    }
    return json(200, { ...link, link: `${deps.appLink}?startapp=r_${link.code}`, users: 0, authors: 0, purchases: 0, revenuePurchases: 0, revenueAuthors: 0 });
  }
  if (req.method !== 'GET') throw notFound();
  const [links, stats] = await Promise.all([deps.repo.listPromoLinks(), deps.repo.promoLinkStats()]);
  return json(200, links.map((l) => ({
    ...l, link: `${deps.appLink}?startapp=r_${l.code}`,
    ...(stats[l.code] ?? { users: 0, authors: 0, purchases: 0, revenuePurchases: 0, revenueAuthors: 0 }),
  })));
}

// --- Свои товары ---

const sectionIds = async (deps: Deps) => new Set((await deps.repo.listSections()).map((s) => s.id));

function parseFileIds(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_FILE_IDS || !v.every((x) => typeof x === 'string' && x.length >= 1 && x.length <= 300)) {
    throw bad(`fileIds: массив до ${MAX_FILE_IDS} строк`);
  }
  return v as string[];
}

async function createOwnProduct(ctx: Ctx, deps: Deps, req: Request): Promise<Response> {
  const raw = await body(req);
  const input = parseProductInput(raw, null, await sectionIds(deps), 'admin', { requireBuyUrl: false });
  const fileIds = raw.fileIds === undefined ? [] : parseFileIds(raw.fileIds);
  if (input.status === 'published' && fileIds.length === 0) throw bad('Для публикации своего товара нужны файлы');
  const row = await deps.repo.createProduct({
    ...input, id: crypto.randomUUID(), authorId: null, kind: 'own', createdAt: ctx.now, fileIds, discountPending: false, discountCursor: 0,
  });
  return json(200, toPublicProduct(row));
}

async function patchOwnProduct(deps: Deps, req: Request, id: string): Promise<Response> {
  const cur = await deps.repo.getProduct(uuid(id));
  if (!cur) throw notFound();
  if (cur.authorId !== null) throw bad('Править можно только свои товары; товар автора — блокировка/разблокировка');
  const raw = await body(req);
  if (cur.status === 'blocked' && raw.status !== undefined) throw bad('Товар заблокирован — сначала разблокируйте');
  const base = Object.fromEntries(PRODUCT_INPUT_KEYS.map((k) => [k, cur[k]])) as ProductInput;
  const next = parseProductInput(raw, base, await sectionIds(deps), 'admin', { requireBuyUrl: false });
  const patch: Partial<ProductRow> = Object.fromEntries(PRODUCT_INPUT_KEYS.filter((k) => raw[k] !== undefined).map((k) => [k, next[k]]));
  if (raw.fileIds !== undefined) patch.fileIds = parseFileIds(raw.fileIds);
  if (next.status === 'published' && (patch.fileIds ?? cur.fileIds).length === 0) throw bad('Для публикации своего товара нужны файлы');
  const row = await deps.repo.adminUpdateProduct(id, nonEmpty(patch));
  if (!row) throw notFound();
  return json(200, toPublicProduct(row));
}

async function setBlocked(deps: Deps, id: string, block: boolean): Promise<Response> {
  const cur = await deps.repo.getProduct(uuid(id));
  if (!cur) throw notFound();
  if (!block && cur.status !== 'blocked') throw bad('Товар не заблокирован');
  if (block && cur.status === 'blocked') return json(200, toPublicProduct(cur));
  // Разблокировка возвращает в черновик: автор/админ публикует заново осознанно.
  const row = await deps.repo.adminUpdateProduct(id, { status: block ? 'blocked' : 'draft' });
  if (!row) throw notFound();
  return json(200, toPublicProduct(row));
}

// --- Жалобы ---

async function listReports(deps: Deps, sp: URLSearchParams): Promise<Response> {
  const status = REPORT_STATUSES.find((s) => s === (sp.get('status') ?? 'open'));
  if (!status) throw bad('status: open, hidden или rejected');
  const reports = await deps.repo.listReports(status);
  const products = await deps.repo.getProducts([...new Set(reports.map((r) => r.productId))]);
  const title = new Map(products.map((p) => [p.id, p.title]));
  return json(200, reports.map((r) => ({ ...r, productTitle: title.get(r.productId) ?? null })));
}

async function resolveReport(deps: Deps, id: string, b: Record<string, unknown>): Promise<Response> {
  if (b.action !== 'hide' && b.action !== 'reject') throw bad('action: hide или reject');
  const report = await deps.repo.getReport(uuid(id));
  if (!report) throw notFound();
  if (b.action === 'reject') {
    if (report.status !== 'open') throw new HttpError(409, 'Жалоба уже обработана');
    await deps.repo.setReportStatus(id, 'rejected');
  } else {
    await deps.repo.adminUpdateProduct(report.productId, { status: 'blocked' });
    await deps.repo.hideOpenReports(report.productId);
    await deps.repo.setReportStatus(id, 'hidden'); // и сама жалоба, если она уже не open
  }
  return json(200, await deps.repo.getReport(id));
}

// --- Продвижение без платежа ---

async function adminPromotion(ctx: Ctx, deps: Deps, b: Record<string, unknown>): Promise<Response> {
  const type = PROMO_TYPES.find((x) => x === b.type);
  if (!type) throw bad('type: top, banner или mailing');
  if (typeof b.productId !== 'string' || !UUID.test(b.productId)) throw bad('productId: нужен id товара');
  const days = type === 'mailing' ? 0 : int(b.days, 'days', 1, 365);
  const product = await deps.repo.getProduct(b.productId);
  if (!product) throw notFound();
  if (product.status !== 'published') throw bad('Продвигать можно только опубликованный товар');
  const tariff = await deps.repo.getTariff(type);
  if (!tariff) throw bad('Тариф не настроен');
  const slots = type === 'mailing' ? null : tariff.slots;
  if (slots !== null && slots < 1) throw bad('Для этого вида нет мест (slots=0)');
  const promo: Promotion = { id: crypto.randomUUID(), productId: product.id, type, startsAt: null, endsAt: null, paymentId: null };
  await deps.repo.createPromotion(promo);
  await deps.repo.assignPromotionWindow(promo.id, type, product.sectionId, days, slots, ctx.now);
  return json(200, await deps.repo.getPromotion(promo.id));
}

// --- Заказы услуг ---

async function listOrders(deps: Deps): Promise<Response> {
  const [orders, services] = await Promise.all([deps.repo.listOrders(), deps.repo.listServices(false)]);
  const title = new Map(services.map((s) => [s.id, s.title]));
  return json(200, orders.map((o) => ({ ...o, serviceTitle: title.get(o.serviceId) ?? null })));
}

async function patchOrder(deps: Deps, id: string, b: Record<string, unknown>): Promise<Response> {
  const status = ORDER_STATUSES.find((s) => s === b.status);
  if (!status) throw bad('status: paid, in_work или done');
  const result = b.result === undefined || b.result === null ? undefined : str(b.result, 'result', 0, 4000);
  const cur = await deps.repo.getOrder(uuid(id));
  if (!cur) throw notFound();
  if (cur.status === 'pending_payment') throw bad('Заказ ещё не оплачен');
  if (cur.status === 'done') throw bad('Заказ уже выполнен — менять нельзя');
  if (status === 'done' && !(result !== undefined ? result : cur.result)) throw bad('result: для статуса done нужен результат');
  const patch: Partial<Pick<Order, 'status' | 'result'>> = { status };
  if (result !== undefined) patch.result = result === '' ? null : result;
  const order = await deps.repo.updateOrder(id, patch);
  if (!order) throw notFound();
  if (status === 'done') {
    const service = await deps.repo.getService(order.serviceId);
    try {
      const r = await deps.bot.sendMessage(order.authorId, `Ваш заказ «${service?.title ?? order.serviceId}» готов: ${order.result}`);
      if (r === 'blocked') await deps.repo.setBotBlocked(order.authorId, true);
    } catch (e) {
      console.error(`admin: автор ${order.authorId} не уведомлён о заказе ${order.id}`, e);
    }
  }
  return json(200, order);
}

// --- Сводка ---

async function summary(ctx: Ctx, deps: Deps, sp: URLSearchParams): Promise<Response> {
  const raw = sp.get('days') ?? '30';
  if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > 365) throw bad('days: 1–365');
  const stats = await deps.repo.adminStats(ctx.now - Number(raw) * DAY);
  const revenue = Object.fromEntries(KINDS.map((k) => [k, stats.revenue[k] ?? 0])) as Record<Payment['kind'], number>;
  const products = await deps.repo.getProducts(stats.sales.map((x) => x.productId));
  const title = new Map(products.map((p) => [p.id, p.title]));
  const ownSales = stats.sales
    .filter((x) => title.has(x.productId))
    .map((x) => ({ productId: x.productId, title: title.get(x.productId)!, count: x.count, sum: x.sum }));
  return json(200, { revenue, ownSales, newUsers: stats.newUsers, newAuthors: stats.newAuthors });
}

// --- Ссылки на сайт ---

/** GET/PUT /api/admin/site-links: выключатель «Подробнее на сайте» для всех покупателей. */
async function siteLinks(deps: Deps, req: Request): Promise<Response> {
  if (req.method === 'PUT') {
    const b = await body(req);
    if (typeof b.on !== 'boolean' || Object.keys(b).length !== 1) throw bad('Ожидается { on: true/false }');
    await deps.repo.setSiteLinks(b.on);
  }
  return json(200, { on: await deps.repo.getSiteLinks(), siteUrl: deps.siteUrl });
}

// --- Непривязанные оплаты ---

/** GET /api/admin/unclaimed: оплаченные покупки на сайте, которые никто не привязал за сутки. Почта не отдаётся (её в базе нет). */
async function listUnclaimed(ctx: Ctx, deps: Deps): Promise<Response> {
  const rows = await deps.repo.unclaimedPayments(ctx.now - DAY);
  const products = await deps.repo.getProducts([...new Set(rows.map((p) => p.refId))]);
  const title = new Map(products.map((p) => [p.id, p.title]));
  return json(200, rows.map((p) => ({ id: p.id, title: title.get(p.refId) ?? 'Мини-продукт', amount: p.amount, paidAt: p.paidAt })));
}

/** POST /api/admin/payments/:id/assign: привязка (или перепривязка) оплаченной покупки к Telegram-аккаунту и выдача файлов ему. */
async function assignPayment(deps: Deps, id: string, b: Record<string, unknown>): Promise<Response> {
  const userId = b.userId;
  if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0) throw bad('Нужен Telegram id');
  const payment = await deps.repo.getPayment(uuid(id));
  if (!payment) throw notFound();
  if (payment.kind !== 'purchase' || payment.status !== 'paid') throw bad('Можно привязать только оплаченную покупку');
  if (!(await deps.repo.getUser(userId))) throw bad('Пользователь ещё не запускал бота');
  // Та же покупка у человека уже есть (другой оплатой): повторная выдача отправила бы файлы второй раз без предупреждения.
  const owned = (await deps.repo.listPurchases(userId)).some((x) => x.refId === payment.refId && x.id !== payment.id);
  if (owned) throw new HttpError(409, 'У этого человека уже есть эта покупка');
  const next = await deps.repo.reassignPayment(id, userId);
  if (!next) throw notFound();
  return json(200, { delivered: (await deliverAndAlert(deps, next)) === 'delivered' });
}

// --- Рассылки ---

const segmentOf = (v: unknown): Broadcast['segment'] => {
  const s = BROADCAST_SEGMENTS.find((x) => x === v);
  if (!s) throw bad(`segment: ${BROADCAST_SEGMENTS.join(', ')}`);
  return s;
};

async function createBroadcast(deps: Deps, b: Record<string, unknown>): Promise<Response> {
  const text = str(b.text, 'text', 1, 4000);
  const segment = segmentOf(b.segment);
  const row: Broadcast = { id: crypto.randomUUID(), text, segment, cursor: 0, status: 'running' };
  await deps.repo.createBroadcast(row);
  return json(200, row);
}

/** Маршруты /api/admin/*; route[0] === 'admin'. */
export async function adminRoute(ctx: Ctx, deps: Deps, req: Request, route: string[]): Promise<Response> {
  if (!ctx.isAdmin) throw new HttpError(403, 'Только для администратора');
  const [, a, id, act] = route;
  const m = req.method;
  const sp = new URL(req.url).searchParams;
  const len = route.length;

  switch (a) {
    case 'sections':
      if (len > 3) break;
      return crud(req, id, {
        list: () => deps.repo.listSections(),
        create: (b) => deps.repo.createSection({ id: crypto.randomUUID(), ...(parseSection(b, true) as Omit<Section, 'id'>) }),
        patch: (i, b) => deps.repo.updateSection(i, nonEmpty(parseSection(b, false))),
        remove: (i) => deps.repo.deleteSection(i),
      });
    case 'collections':
      if (len > 3) break;
      return crud(req, id, {
        list: () => deps.repo.listCollections(),
        create: (b) => deps.repo.createCollection({ id: crypto.randomUUID(), ...(parseCollection(b, true) as Omit<Collection, 'id'>) }),
        patch: (i, b) => deps.repo.updateCollection(i, nonEmpty(parseCollection(b, false))),
        remove: (i) => deps.repo.deleteCollection(i),
      });
    case 'services':
      if (len > 3) break;
      return crud(req, id, {
        list: () => deps.repo.listServices(false),
        create: (b) => deps.repo.createService({ id: crypto.randomUUID(), ...(parseService(b, true) as Omit<Service, 'id'>) }),
        patch: (i, b) => deps.repo.updateService(i, nonEmpty(parseService(b, false))),
        remove: (i) => deps.repo.deleteService(i),
      });
    case 'tariffs':
      if (len === 2 && m === 'GET') return json(200, await deps.repo.listTariffs());
      if (len === 3) return patchTariff(deps, req, id);
      break;
    case 'promo-links':
      if (len === 2) return promoLinks(deps, req);
      break;
    case 'products':
      if (len === 2 && m === 'GET') return json(200, (await deps.repo.listOwnProducts()).map((r) => ({ ...toPublicProduct(r), fileIds: r.fileIds })));
      if (len === 2 && m === 'POST') return createOwnProduct(ctx, deps, req);
      if (len === 3 && m === 'PATCH') return patchOwnProduct(deps, req, id);
      if (len === 4 && m === 'POST' && (act === 'block' || act === 'unblock')) return setBlocked(deps, id, act === 'block');
      break;
    case 'reports':
      if (len === 2 && m === 'GET') return listReports(deps, sp);
      if (len === 3 && m === 'POST') return resolveReport(deps, id, await body(req));
      break;
    case 'promotions':
      if (len === 2 && m === 'POST') return adminPromotion(ctx, deps, await body(req));
      break;
    case 'orders':
      if (len === 2 && m === 'GET') return listOrders(deps);
      if (len === 3 && m === 'PATCH') return patchOrder(deps, id, await body(req));
      break;
    case 'summary':
      if (len === 2 && m === 'GET') return summary(ctx, deps, sp);
      break;
    case 'site-links':
      if (len === 2 && (m === 'GET' || m === 'PUT')) return siteLinks(deps, req);
      break;
    case 'unclaimed':
      if (len === 2 && m === 'GET') return listUnclaimed(ctx, deps);
      break;
    case 'payments':
      if (len === 4 && act === 'assign' && m === 'POST') return assignPayment(deps, id, await body(req));
      break;
    case 'broadcasts':
      if (len === 3 && id === 'count' && m === 'GET') return json(200, { count: await deps.repo.broadcastCount(segmentOf(sp.get('segment'))) });
      if (len === 2 && m === 'POST') return createBroadcast(deps, await body(req));
      break;
  }
  throw notFound();
}

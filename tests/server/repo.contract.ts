// Контракт Repo: поведенческие проверки каждого метода server/repo.ts.
//
// Использование (одна и та же функция для MemoryRepo и SupabaseRepo):
//   vitest:  test('...', () => runRepoContract(async () => new MemoryRepo(), { prefix: 'a1b2c3d4' }), 60_000);
//   tsx:     await runRepoContract(async () => new SupabaseRepo(url, key), { prefix, log: console.log });
// Это обычная async-функция без привязки к vitest: проверки на node:assert, шаги идут последовательно,
// упавшие шаги собираются, в конце бросается одна ошибка со списком (все шаги выполняются даже после падения).
//
// prefix — ровно 8 hex-символов. Все строки, которые создаёт контракт, выводятся из него:
//   - uuid:        `${prefix}-0000-4000-8000-NNNNNNNNNNNN`   (ref_id платежей — те же uuid товаров)
//   - user id:     1_000_000_000_000 + parseInt(prefix,16)*1000 + n  (больше любого реального Telegram id)
//   - код промо:   `${prefix}-promo`;  путь картинки: `${prefix}/cover.png`
// Все временные метки — далёкое будущее (≥ FUT = 4_000_000_000), поэтому реальные данные живой базы
// (крон-аренда, окна продвижения, платежи) не пересекаются с проверками; общие таблицы (tariffs, cron_lock)
// возвращаются в исходное состояние. Время создания (users/authors/payments.created_at) ставит сам репозиторий
// по реальным часам — там, где контракт от него зависит, используется реальное «сейчас» и паузы ≥ 1.1 с
// (в SupabaseRepo created_at — целые секунды).
import assert from 'node:assert/strict';
import { DAY, earliestSlot } from '../../server/slots';
import type { AuthorRow, ProductRow, Repo } from '../../server/repo';
import type { Payment, Promotion } from '../../shared/types';

export type ContractOpts = { prefix: string; log?: (line: string) => void };

const FUT = 4_000_000_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const sorted = <T,>(a: T[]): T[] => [...a].sort();

export async function runRepoContract(makeRepo: () => Promise<Repo>, opts: ContractOpts): Promise<void> {
  const { prefix } = opts;
  if (!/^[0-9a-f]{8}$/.test(prefix)) throw new Error('prefix: ровно 8 hex-символов');
  const repo = await makeRepo();
  const failures: string[] = [];
  const log = opts.log ?? (() => {});
  const startedAt = Math.floor(Date.now() / 1000);

  let seq = 0;
  const uid = (): string => `${prefix}-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const userBase = 1_000_000_000_000 + parseInt(prefix, 16) * 1000;
  let userSeq = 0;
  const createdUsers = new Set<number>();
  const createdAuthors = new Set<number>();
  const mkUser = async (over: { source?: string | null; blocked?: boolean } = {}): Promise<number> => {
    const id = userBase + ++userSeq;
    await repo.ensureUser({ id, name: `u${id}`, username: null, source: over.source ?? null });
    createdUsers.add(id);
    if (over.blocked) await repo.setBotBlocked(id, true);
    return id;
  };
  const mkAuthor = async (trial: number | null, paid: number | null, over: { source?: string | null } = {}): Promise<number> => {
    const id = await mkUser(over);
    await repo.upsertAuthor({ userId: id, displayName: `A${id}`, avatarUrl: null, contactUrl: 'https://t.me/x', trialUntil: trial, paidUntil: paid, remindedFor: null, expiredNotifiedFor: null });
    createdAuthors.add(id);
    return id;
  };
  let prodSeq = 0;
  const mkProduct = async (over: Partial<ProductRow> = {}): Promise<ProductRow> => {
    prodSeq++;
    return repo.createProduct({
      id: uid(), authorId: null, sectionId: null, title: `T${prodSeq}`, summary: '', description: '', coverUrl: null, previewUrls: [],
      price: 100, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null, status: 'published', fileIds: [],
      discountPending: false, discountCursor: 0, createdAt: FUT + prodSeq, ...over,
    });
  };
  const mkSection = async (sort = 900_000): Promise<string> => (await repo.createSection({ id: uid(), title: `S${prefix}`, emoji: '', sort })).id;
  const mkPayment = async (over: Partial<Payment> & { userId: number | null }): Promise<Payment> => {
    const p: Payment = { id: uid(), kind: 'purchase', refId: uid(), amount: 100, status: 'pending', prodamusId: null, paidAt: null, deliveredAt: null, ...over };
    await repo.createPayment(p);
    return p;
  };
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const mine = <T extends { id: string }>(rows: T[], own: Set<string>): T[] => rows.filter((r) => own.has(r.id));

  async function step(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      log(`OK   ${name}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(`${name}: ${msg}`);
      log(`FAIL ${name}: ${msg}`);
    }
  }

  // ---------------------------------------------------------------- пользователи и авторы
  await step('users: ensureUser / getUser / setBotBlocked / setBotBlockedMany', async () => {
    const id = userBase + ++userSeq;
    createdUsers.add(id);
    const u1 = await repo.ensureUser({ id, name: 'A', username: null, source: `${prefix}-src` });
    assert.equal(u1.source, `${prefix}-src`);
    assert.equal(u1.botBlocked, false);
    assert.ok(u1.createdAt >= startedAt - 5);
    const u2 = await repo.ensureUser({ id, name: 'B', username: 'bb', source: 'other' });
    assert.deepEqual({ n: u2.name, un: u2.username, s: u2.source, c: u2.createdAt }, { n: 'B', un: 'bb', s: `${prefix}-src`, c: u1.createdAt });
    assert.equal(await repo.getUser(userBase + 999_999), null);
    await repo.setBotBlocked(id, true);
    assert.equal((await repo.getUser(id))?.botBlocked, true);
    await repo.setBotBlocked(id, false);
    assert.equal((await repo.getUser(id))?.botBlocked, false);
    const a = await mkUser();
    const b = await mkUser();
    await repo.setBotBlockedMany([a, b]);
    await repo.setBotBlockedMany([]);
    assert.deepEqual([(await repo.getUser(a))?.botBlocked, (await repo.getUser(b))?.botBlocked], [true, true]);
  });

  await step('authors: upsertAuthor / getAuthor', async () => {
    assert.equal(await repo.getAuthor(userBase + 999_998), null);
    const id = await mkUser();
    const row: AuthorRow = { userId: id, displayName: 'Имя', avatarUrl: 'https://x/a.png', contactUrl: 'https://t.me/u', trialUntil: FUT + 10, paidUntil: null, remindedFor: null, expiredNotifiedFor: null };
    await repo.upsertAuthor(row);
    createdAuthors.add(id);
    assert.deepEqual(await repo.getAuthor(id), row);
    const next = { ...row, displayName: 'Новое', paidUntil: FUT + 99, remindedFor: FUT + 5 };
    await repo.upsertAuthor(next);
    assert.deepEqual(await repo.getAuthor(id), next);
  });

  await step('authors: updateAuthorProfile не затирает paid_until / отметки (после extendAuthorPaid)', async () => {
    const id = await mkUser();
    const row: AuthorRow = { userId: id, displayName: 'Имя', avatarUrl: null, contactUrl: 'https://t.me/u', trialUntil: null, paidUntil: null, remindedFor: null, expiredNotifiedFor: null };
    await repo.upsertAuthor(row);
    createdAuthors.add(id);
    const paid = await repo.extendAuthorPaid(id, 30, FUT);
    assert.ok(paid !== null);
    const saved = await repo.updateAuthorProfile(id, { displayName: 'Профиль', contactUrl: 'https://t.me/new' }, 12345);
    assert.deepEqual(saved, { ...row, displayName: 'Профиль', contactUrl: 'https://t.me/new', paidUntil: paid });
    assert.deepEqual(await repo.getAuthor(id), saved);
    // новый автор: вставляется с trialUntil
    const fresh = await mkUser();
    createdAuthors.add(fresh);
    const made = await repo.updateAuthorProfile(fresh, { displayName: 'Новый', contactUrl: 'https://t.me/n' }, FUT + 7);
    assert.deepEqual(made, { userId: fresh, displayName: 'Новый', avatarUrl: null, contactUrl: 'https://t.me/n', trialUntil: FUT + 7, paidUntil: null, remindedFor: null, expiredNotifiedFor: null });
    // повтор не меняет триал
    assert.equal((await repo.updateAuthorProfile(fresh, { displayName: 'Новый2', contactUrl: 'https://t.me/n' }, FUT + 99)).trialUntil, FUT + 7);
  });

  await step('tariffs: listTariffs', async () => {
    const all = await repo.listTariffs();
    assert.ok(['sub', 'top', 'banner', 'mailing'].every((c) => all.some((t) => t.code === c)));
  });

  await step('tariffs: getTariff / updateTariff (с восстановлением)', async () => {
    for (const code of ['sub', 'top', 'banner', 'mailing'] as const) {
      const t = await repo.getTariff(code);
      assert.ok(t, code);
      assert.equal(t.code, code);
      assert.equal(typeof t.price, 'number');
      assert.equal(typeof t.days, 'number');
      assert.ok(t.slots === null || typeof t.slots === 'number');
    }
    assert.equal(await repo.getTariff('nope' as 'sub'), null);
    assert.equal(await repo.updateTariff('nope' as 'sub', { price: 1 }), null);
    const orig = (await repo.getTariff('mailing'))!;
    try {
      const upd = await repo.updateTariff('mailing', { price: 4321, days: 3, slots: 9 });
      assert.deepEqual({ p: upd?.price, d: upd?.days, s: upd?.slots }, { p: 4321, d: 3, s: 9 });
      assert.deepEqual((await repo.getTariff('mailing'))?.slots, 9);
      const only = await repo.updateTariff('mailing', { slots: null });
      assert.deepEqual({ p: only?.price, s: only?.slots }, { p: 4321, s: null });
    } finally {
      await repo.updateTariff('mailing', { price: orig.price, days: orig.days, slots: orig.slots });
    }
    assert.deepEqual(await repo.getTariff('mailing'), orig);
  });

  await step('extendAuthorPaid: max(now, paid, trial) + days', async () => {
    const N = FUT;
    assert.equal(await repo.extendAuthorPaid(userBase + 999_997, 30, N), null);
    const a = await mkAuthor(N + 100 * DAY, null); // триал дольше now → отсчёт от триала
    assert.equal(await repo.extendAuthorPaid(a, 10, N), N + 100 * DAY + 10 * DAY);
    assert.equal((await repo.getAuthor(a))?.paidUntil, N + 110 * DAY);
    assert.equal(await repo.extendAuthorPaid(a, 5, N), N + 115 * DAY); // от paid
    const b = await mkAuthor(N - 5 * DAY, null); // триал истёк → от now
    assert.equal(await repo.extendAuthorPaid(b, 30, N), N + 30 * DAY);
    const c = await mkAuthor(null, null);
    assert.equal(await repo.extendAuthorPaid(c, 1, N), N + DAY);
  });

  // ---------------------------------------------------------------- разделы и подборки
  await step('sections: create / list (по sort) / update / delete (set null у товаров)', async () => {
    const s2 = (await repo.createSection({ id: uid(), title: 'Б', emoji: '🅱', sort: 900_002 })).id;
    const s1 = (await repo.createSection({ id: uid(), title: 'А', emoji: '🅰', sort: 900_001 })).id;
    const own = new Set([s1, s2]);
    assert.deepEqual(ids(mine(await repo.listSections(), own)), [s1, s2]);
    assert.deepEqual(await repo.updateSection(s1, { title: 'А2', sort: 900_003 }), { id: s1, title: 'А2', emoji: '🅰', sort: 900_003 });
    assert.deepEqual(ids(mine(await repo.listSections(), own)), [s2, s1]);
    assert.equal(await repo.updateSection(uid(), { title: 'x' }), null);
    const p = await mkProduct({ sectionId: s1 });
    assert.equal(await repo.deleteSection(s1), true);
    assert.equal((await repo.getProduct(p.id))?.sectionId, null);
    assert.equal(await repo.deleteSection(s1), false);
    assert.equal(await repo.deleteSection(s2), true);
  });

  await step('collections: create / list / update / delete', async () => {
    const p1 = await mkProduct();
    const p2 = await mkProduct();
    const c = await repo.createCollection({ id: uid(), title: 'C', description: 'd', sort: 900_001, productIds: [p2.id, p1.id] });
    assert.deepEqual(c.productIds, [p2.id, p1.id]);
    const listed = (await repo.listCollections()).find((x) => x.id === c.id);
    assert.deepEqual(listed, c);
    const u = await repo.updateCollection(c.id, { title: 'C2', productIds: [p1.id] });
    assert.deepEqual({ t: u?.title, p: u?.productIds, d: u?.description }, { t: 'C2', p: [p1.id], d: 'd' });
    assert.equal(await repo.updateCollection(uid(), { title: 'x' }), null);
    assert.equal(await repo.deleteCollection(c.id), true);
    assert.equal(await repo.deleteCollection(c.id), false);
    assert.equal((await repo.listCollections()).some((x) => x.id === c.id), false);
  });

  // ---------------------------------------------------------------- видимость и каталог
  await step('visibility: опубликован + (владелец | срок автора > now), фильтры, getProducts', async () => {
    const NOW = FUT + 1_000_000;
    const S = await mkSection();
    const aTrial = await mkAuthor(NOW + 10, null);
    const aPaid = await mkAuthor(null, NOW + 10);
    const aMixed = await mkAuthor(NOW - 100, NOW + 100);
    const aExpired = await mkAuthor(NOW - 10, NOW - 5);
    const aEdge = await mkAuthor(NOW, null); // срок == now → уже не активен
    const aNone = await mkAuthor(null, null);
    const own = await mkProduct({ sectionId: S, price: 50, title: 'Owner', summary: 'Zebra' });
    const ownDraft = await mkProduct({ sectionId: S, status: 'draft' });
    const ownBlocked = await mkProduct({ sectionId: S, status: 'blocked' });
    const pTrial = await mkProduct({ sectionId: S, authorId: aTrial, price: 100, format: 'pdf', title: 'ALPHA' });
    const pPaid = await mkProduct({ sectionId: S, authorId: aPaid, price: 500, format: 'audio', title: 'beta' });
    const pMixed = await mkProduct({ sectionId: S, authorId: aMixed, price: 1000, format: 'course' });
    const pExpired = await mkProduct({ sectionId: S, authorId: aExpired });
    const pEdge = await mkProduct({ sectionId: S, authorId: aEdge });
    const pNone = await mkProduct({ sectionId: S, authorId: aNone });
    const pDraft = await mkProduct({ sectionId: S, authorId: aTrial, status: 'draft' });
    const pBlocked = await mkProduct({ sectionId: S, authorId: aPaid, status: 'blocked' });
    const all = [own, ownDraft, ownBlocked, pTrial, pPaid, pMixed, pExpired, pEdge, pNone, pDraft, pBlocked];
    const visible = [pMixed, pPaid, pTrial, own]; // createdAt по убыванию
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S }, NOW)), ids(visible));
    // тот же набор товаров с точки зрения «сейчас» чуть раньше: эджевый автор становится виден
    assert.ok(ids(await repo.listVisibleProducts({ sectionId: S }, NOW - 1)).includes(pEdge.id));
    assert.ok(!ids(await repo.listVisibleProducts({ sectionId: S }, NOW + 11)).includes(pTrial.id));
    // без sectionId: наши видимые на месте, невидимых нет
    const wide = new Set(ids(await repo.listVisibleProducts({}, NOW)));
    for (const p of visible) assert.ok(wide.has(p.id), `visible ${p.title}`);
    for (const p of [ownDraft, ownBlocked, pExpired, pEdge, pNone, pDraft, pBlocked]) assert.ok(!wide.has(p.id), `hidden ${p.id}`);
    // фильтры (в пределах раздела)
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S, q: 'zebra' }, NOW)), [own.id]);
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S, q: 'ALPHA'.toLowerCase() }, NOW)), [pTrial.id]);
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S, format: 'audio' }, NOW)), [pPaid.id]);
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S, minPrice: 100, maxPrice: 500 }, NOW)), [pPaid.id, pTrial.id]);
    assert.deepEqual(ids(await repo.listVisibleProducts({ sectionId: S, minPrice: 501 }, NOW)), [pMixed.id]);
    // getProduct/getProducts — независимо от видимости, пропуская отсутствующие
    assert.equal((await repo.getProduct(pBlocked.id))?.status, 'blocked');
    assert.equal(await repo.getProduct(uid()), null);
    assert.deepEqual(sorted(ids(await repo.getProducts([...all.map((p) => p.id), uid()]))), sorted(ids(all)));
    assert.deepEqual(await repo.getProducts([]), []);
    // getAuthors — пачкой, пропуская отсутствующих
    assert.deepEqual(sorted((await repo.getAuthors([aTrial, aPaid, 999_999_999])).map((a) => String(a.userId))), sorted([String(aTrial), String(aPaid)]));
    assert.deepEqual(await repo.getAuthors([]), []);
    // больше 100 id — SupabaseRepo режет запрос на порции, авторы из разных порций не теряются
    const absent = Array.from({ length: 150 }, (_, i) => 999_000_000 + i);
    assert.deepEqual(sorted((await repo.getAuthors([aTrial, ...absent, aPaid])).map((a) => String(a.userId))), sorted([String(aTrial), String(aPaid)]));
  });

  // ---------------------------------------------------------------- избранное
  await step('favorites: идемпотентность, порядок, видимость, favoritersOf/After', async () => {
    const NOW = FUT + 1_000_000;
    const u = await mkUser();
    const aOk = await mkAuthor(NOW + 100, null);
    const aOld = await mkAuthor(NOW - 100, null);
    const p1 = await mkProduct();
    const p2 = await mkProduct({ authorId: aOk });
    const pHidden = await mkProduct({ authorId: aOld });
    const pBlocked = await mkProduct({ status: 'blocked' });
    assert.equal(await repo.isFavorite(u, p1.id), false);
    await repo.setFavorite(u, p1.id, false); // выключение несуществующего — no-op
    await repo.setFavorite(u, pHidden.id, true);
    await repo.setFavorite(u, pBlocked.id, true);
    await repo.setFavorite(u, p1.id, true);
    await sleep(1100); // created_at избранного — целые секунды
    await repo.setFavorite(u, p2.id, true);
    await repo.setFavorite(u, p1.id, true); // повтор не двигает позицию
    assert.equal(await repo.isFavorite(u, p1.id), true);
    assert.deepEqual(ids(await repo.listFavorites(u, NOW)), [p2.id, p1.id]); // скрытые не показываются
    await repo.setFavorite(u, p2.id, false);
    assert.deepEqual(ids(await repo.listFavorites(u, NOW)), [p1.id]);
    assert.equal(await repo.isFavorite(u, p2.id), false);

    // favoritersOf / favoritersAfter
    const f = [await mkUser(), await mkUser(), await mkUser(), await mkUser(), await mkUser()];
    const p = await mkProduct();
    for (const x of f) await repo.setFavorite(x, p.id, true);
    await repo.setBotBlocked(f[1], true);
    assert.deepEqual(sorted(await repo.favoritersOf(p.id)), sorted(f));
    assert.deepEqual(await repo.favoritersAfter(p.id, f[0] - 1, 2), [f[0], f[2]]);
    assert.deepEqual(await repo.favoritersAfter(p.id, f[2], 10), [f[3], f[4]]);
    assert.deepEqual(await repo.favoritersAfter(p.id, f[4], 10), []);
    assert.deepEqual(await repo.favoritersOf(uid()), []);
  });

  // ---------------------------------------------------------------- события и статистика
  await step('events + stats: нули, since, типы', async () => {
    const a = await mkAuthor(null, null);
    const p1 = await mkProduct({ authorId: a });
    const p2 = await mkProduct({ authorId: a });
    const u = await mkUser();
    const T = FUT + 500;
    await repo.addEvent(p1.id, u, 'view', T - 1);
    await repo.addEvent(p1.id, u, 'view', T);
    await repo.addEvent(p1.id, u, 'view', T + 1);
    await repo.addEvent(p1.id, u, 'buy_click', T + 2);
    await repo.addEvent(p1.id, u, 'share', T + 3);
    await repo.addEvent(p1.id, u, 'favorite', T + 4);
    await repo.addEvent(p1.id, u, 'favorite', T + 5);
    const byId = (rows: { productId: string }[]) => Object.fromEntries(rows.map((r) => [r.productId, r]));
    const s = byId(await repo.stats(a, T));
    assert.deepEqual(s[p1.id], { productId: p1.id, views: 2, buyClicks: 1, favorites: 2, shares: 1 });
    assert.deepEqual(s[p2.id], { productId: p2.id, views: 0, buyClicks: 0, favorites: 0, shares: 0 });
    assert.equal((await repo.stats(a, T - 1)).find((r) => r.productId === p1.id)?.views, 3);
    assert.equal((await repo.stats(a, T + 100)).find((r) => r.productId === p1.id)?.views, 0);
    assert.equal((await repo.stats(a, 0)).length, 2);
    assert.deepEqual(await repo.stats(userBase + 999_996, 0), []);
  });

  // ---------------------------------------------------------------- жалобы
  await step('reports: add / list / get / setStatus / hideOpenReports', async () => {
    const p = await mkProduct();
    const other = await mkProduct();
    const u = await mkUser();
    const r1 = await repo.addReport({ productId: p.id, userId: u, reason: 'один', at: FUT + 1 });
    const r2 = await repo.addReport({ productId: p.id, userId: u, reason: 'два', at: FUT + 2 });
    const r3 = await repo.addReport({ productId: p.id, userId: u, reason: 'три', at: FUT + 3 });
    const r4 = await repo.addReport({ productId: other.id, userId: u, reason: 'чужой', at: FUT + 4 });
    assert.deepEqual({ s: r1.status, p: r1.productId, u: r1.userId, c: r1.createdAt, why: r1.reason }, { s: 'open', p: p.id, u, c: FUT + 1, why: 'один' });
    const own = new Set([r1.id, r2.id, r3.id, r4.id]);
    assert.deepEqual(ids(mine(await repo.listReports('open'), own)), [r4.id, r3.id, r2.id, r1.id]);
    assert.deepEqual(await repo.getReport(r2.id), r2);
    assert.equal(await repo.getReport(uid()), null);
    await repo.setReportStatus(r3.id, 'rejected');
    assert.equal((await repo.getReport(r3.id))?.status, 'rejected');
    await repo.hideOpenReports(p.id);
    assert.deepEqual([r1.id, r2.id, r3.id, r4.id].map(() => 0).length, 4);
    assert.deepEqual(
      await Promise.all([r1, r2, r3, r4].map(async (r) => (await repo.getReport(r.id))?.status)),
      ['hidden', 'hidden', 'rejected', 'open'],
    );
    assert.deepEqual(ids(mine(await repo.listReports('hidden'), own)), [r2.id, r1.id]);
    await repo.setReportStatus(uid(), 'hidden'); // no-op
  });

  // ---------------------------------------------------------------- платежи и покупки
  await step('payments: create / get / markPaid (идемпотентность, unique prodamus_id)', async () => {
    const u = await mkUser();
    const p = await mkPayment({ userId: u, amount: 250 });
    assert.deepEqual(await repo.getPayment(p.id), p);
    assert.equal(await repo.getPayment(uid()), null);
    const paid = await repo.markPaid(p.id, `${prefix}-pd-1`, FUT + 77);
    assert.deepEqual(paid, { ...p, status: 'paid', prodamusId: `${prefix}-pd-1`, paidAt: FUT + 77 });
    assert.equal(await repo.markPaid(p.id, `${prefix}-pd-2`, FUT + 99), null); // уже оплачен
    assert.deepEqual(await repo.getPayment(p.id), paid); // не перезаписан
    assert.equal(await repo.markPaid(uid(), `${prefix}-pd-3`, FUT), null);
    const p2 = await mkPayment({ userId: u });
    await assert.rejects(repo.markPaid(p2.id, `${prefix}-pd-1`, FUT), (e: { code?: string }) => e.code === '23505');
    assert.equal((await repo.getPayment(p2.id))?.status, 'pending');
    await repo.setDelivered(p.id, FUT + 5);
    assert.equal((await repo.getPayment(p.id))?.deliveredAt, FUT + 5);
  });

  await step('purchases: paidPurchase / pendingPurchase / undeliveredPurchases', async () => {
    const u = await mkUser();
    const pr = uid();
    const real = Math.floor(Date.now() / 1000);
    assert.equal(await repo.paidPurchase(u, pr), null);
    assert.equal(await repo.pendingPurchase(u, pr, 0), null);
    const a = await mkPayment({ userId: u, refId: pr });
    await sleep(1100); // created_at — целые секунды: «новейший» различим
    const b = await mkPayment({ userId: u, refId: pr });
    await mkPayment({ userId: u, refId: pr, kind: 'subscription' }); // другой kind не считается покупкой
    assert.equal((await repo.pendingPurchase(u, pr, real - 3600))?.id, b.id);
    assert.equal(await repo.pendingPurchase(u, pr, real + 3600), null); // слишком старый
    assert.equal(await repo.pendingPurchase(u + 1, pr, 0), null);
    assert.equal(await repo.paidPurchase(u, pr), null);
    await repo.markPaid(b.id, `${prefix}-pd-b`, FUT + 20);
    assert.equal((await repo.paidPurchase(u, pr))?.id, b.id);
    assert.equal((await repo.pendingPurchase(u, pr, real - 3600))?.id, a.id); // оплаченный выпал
    // время создания платежа: целые секунды, около «сейчас»; неизвестный платёж — null
    const made = await repo.getPaymentCreatedAt(a.id);
    assert.ok(made !== null && Math.abs(made - real) < 60);
    assert.equal(await repo.getPaymentCreatedAt(uid()), null);
    // undelivered: старые первыми; setDelivered убирает
    const c = await mkPayment({ userId: u, refId: uid() });
    await repo.markPaid(c.id, `${prefix}-pd-c`, FUT + 10);
    assert.deepEqual(ids(await repo.undeliveredPurchases(u)), [c.id, b.id]);
    await repo.setDelivered(c.id, FUT + 30);
    assert.deepEqual(ids(await repo.undeliveredPurchases(u)), [b.id]);
    assert.deepEqual(ids(await repo.listPurchases(u)), [b.id, c.id]); // новые первыми, доставленные остаются
  });

  await step('listPurchases: потолок 200, новые первыми, только paid purchase', async () => {
    const u = await mkUser();
    const made: Payment[] = [];
    for (let i = 0; i < 205; i++) made.push({ id: uid(), userId: u, kind: 'purchase', refId: uid(), amount: 10, status: 'paid', prodamusId: `${prefix}-lp-${i}`, paidAt: FUT + 1000 + i, deliveredAt: null });
    for (let i = 0; i < made.length; i += 25) await Promise.all(made.slice(i, i + 25).map((p) => repo.createPayment(p)));
    await mkPayment({ userId: u }); // pending не входит
    await mkPayment({ userId: u, kind: 'service', status: 'paid', prodamusId: `${prefix}-lp-svc`, paidAt: FUT + 5000 }); // другой kind
    const list = await repo.listPurchases(u);
    assert.equal(list.length, 200);
    assert.deepEqual(ids(list), ids(made.slice(5).reverse()));
    assert.equal((await repo.undeliveredPurchases(u)).length, 200);
  });

  // ---------------------------------------------------------------- продвижения
  const mkPromo = async (productId: string, type: Promotion['type'], over: Partial<Promotion> = {}): Promise<Promotion> => {
    const p: Promotion = { id: uid(), productId, type, startsAt: null, endsAt: null, paymentId: null, ...over };
    await repo.createPromotion(p);
    return p;
  };
  const MAXT = Number.MAX_SAFE_INTEGER;

  await step('promotions: createPromotion / getPromotion / hasPromotions / listAuthorPromotions / activePromotions', async () => {
    const a = await mkAuthor(null, null);
    const p = await mkProduct({ authorId: a });
    const free = await mkProduct({ authorId: a });
    assert.equal(await repo.hasPromotions(p.id), false);
    assert.equal(await repo.getPromotion(uid()), null);
    const pay = await mkPayment({ userId: a, kind: 'promotion', refId: p.id });
    const win = await mkPromo(p.id, 'banner', { startsAt: FUT + 100, endsAt: FUT + 200, paymentId: pay.id });
    const none = await mkPromo(p.id, 'top');
    const fromStart = await mkPromo(p.id, 'mailing', { startsAt: null, endsAt: FUT + 150 });
    assert.deepEqual(await repo.getPromotion(win.id), win);
    assert.deepEqual(await repo.getPromotion(none.id), none);
    assert.equal(await repo.hasPromotions(p.id), true);
    assert.equal(await repo.hasPromotions(free.id), false);
    assert.deepEqual(sorted(ids(await repo.listAuthorPromotions(a))), sorted([win.id, none.id, fromStart.id]));
    const own = new Set([win.id, none.id, fromStart.id]);
    const act = async (t: number) => sorted(ids(mine(await repo.activePromotions(t), own)));
    assert.deepEqual(await act(FUT + 99), sorted([fromStart.id])); // win ещё не началось; none без окна не активно
    assert.deepEqual(await act(FUT + 100), sorted([win.id, fromStart.id])); // старт включительно
    assert.deepEqual(await act(FUT + 150), sorted([win.id])); // конец исключительно
    assert.deepEqual(await act(FUT + 200), []);
    // удалить товар с промо нельзя (FK restrict) — и избранное/события при этом не теряются
    await assert.rejects(repo.deleteProduct(a, p.id), (e: { code?: string }) => e.code === '23503');
    assert.ok(await repo.getProduct(p.id));
  });

  await step('assignPromotionWindow: слоты, раздел, back-to-back, endsAt==now, будущие, повтор, ошибки', async () => {
    const N = FUT + 10_000_000;
    const D = 7;
    const span = D * DAY;
    const a = await mkAuthor(null, null);
    const inSection = async (s: string | null) => mkProduct({ authorId: a, sectionId: s });
    const expectWindow = async (type: Promotion['type'], section: string | null, days: number, slots: number | null, now: number, productSection: string | null) => {
      const prod = await inSection(productSection);
      const promo = await mkPromo(prod.id, type);
      const occ = (await repo.promotionsOverlapping(type, section, now, MAXT)) as { startsAt: number; endsAt: number }[];
      const exp = earliestSlot(occ.map((o) => ({ startsAt: o.startsAt, endsAt: o.endsAt })), slots, days, now);
      const w = await repo.assignPromotionWindow(promo.id, type, section, days, slots, now);
      assert.ok(w && exp !== null);
      assert.equal(w.startsAt, exp, 'совпадает с earliestSlot');
      assert.equal(w.endsAt, exp + days * DAY);
      assert.deepEqual(await repo.getPromotion(promo.id), { ...promo, startsAt: w.startsAt, endsAt: w.endsAt });
      return { promo, w };
    };

    // 1. top в разделе, slots=2: два сразу, третий после освобождения
    const S1 = await mkSection();
    const t1 = await expectWindow('top', S1, D, 2, N, S1);
    assert.equal(t1.w.startsAt, N);
    const t2 = await expectWindow('top', S1, D, 2, N, S1);
    assert.equal(t2.w.startsAt, N);
    const t3 = await expectWindow('top', S1, D, 2, N, S1);
    assert.equal(t3.w.startsAt, N + span);
    // повтор для уже имеющего окно → null, окно не меняется
    assert.equal(await repo.assignPromotionWindow(t1.promo.id, 'top', S1, D, 2, N + 999), null);
    assert.equal((await repo.getPromotion(t1.promo.id))?.startsAt, N);
    // другой раздел не занят
    const S2 = await mkSection();
    assert.equal((await expectWindow('top', S2, D, 2, N, S2)).w.startsAt, N);
    // раздел null (товары без раздела) — тоже изолирован; чужие разделы не мешают
    const nullTop = await expectWindow('top', null, D, 1, N, null);
    assert.equal(nullTop.w.startsAt, N);

    // 2. banner глобален: раздел товара не важен, всего slots=2
    const b1 = await expectWindow('banner', null, D, 2, N, S1);
    const b2 = await expectWindow('banner', null, D, 2, N, S2);
    const b3 = await expectWindow('banner', null, D, 2, N, S1);
    assert.deepEqual([b1.w.startsAt, b2.w.startsAt, b3.w.startsAt], [N, N, N + span]);

    // 3. back-to-back [N, N+7d) [N+7d, N+14d), slots=1 → следующее окно с N+14d
    const S3 = await mkSection();
    const first = await expectWindow('top', S3, D, 1, N, S3);
    const second = await expectWindow('top', S3, D, 1, N, S3);
    assert.deepEqual([first.w.startsAt, second.w.startsAt], [N, N + span]);
    const third = await expectWindow('top', S3, D, 1, N, S3);
    assert.equal(third.w.startsAt, N + 2 * span);
    // сдвиг now внутрь занятого: ближайшее — конец второго окна
    assert.equal((await expectWindow('top', S3, D, 1, N + 2 * DAY, S3)).w.startsAt, N + 3 * span);

    // 4. endsAt == now: окно закончилось ровно сейчас → место свободно с now
    const S4 = await mkSection();
    const old = await mkPromo((await inSection(S4)).id, 'top', { startsAt: N - span, endsAt: N });
    assert.ok(old);
    assert.equal((await expectWindow('top', S4, D, 1, N, S4)).w.startsAt, N);

    // 5. запланированное на будущее: короткое окно влезает до него, длинное — после
    const S5 = await mkSection();
    await mkPromo((await inSection(S5)).id, 'top', { startsAt: N + 3 * DAY, endsAt: N + 10 * DAY });
    assert.equal((await expectWindow('top', S5, 2, 1, N, S5)).w.startsAt, N);
    const S6 = await mkSection();
    await mkPromo((await inSection(S6)).id, 'top', { startsAt: N + 3 * DAY, endsAt: N + 10 * DAY });
    assert.equal((await expectWindow('top', S6, D, 1, N, S6)).w.startsAt, N + 10 * DAY);

    // 6. slots=null → сразу now, даже при занятости; days=0 (рассылка) → пустое окно
    const m = await expectWindow('mailing', null, 0, null, N, S1);
    assert.deepEqual([m.w.startsAt, m.w.endsAt], [N, N]);
    const m2 = await expectWindow('mailing', null, D, null, N, S1);
    assert.equal(m2.w.startsAt, N);

    // 7. ошибки: мест нет вовсе / промо не найдено; ничего не записано
    const S7 = await mkSection();
    const prodZ = await inSection(S7);
    const z = await mkPromo(prodZ.id, 'top');
    await assert.rejects(repo.assignPromotionWindow(z.id, 'top', S7, D, 0, N));
    assert.deepEqual(await repo.getPromotion(z.id), z);
    await assert.rejects(repo.assignPromotionWindow(uid(), 'top', S7, D, 2, N));
  });

  await step('promotionsOverlapping: полуинтервалы, без окна, раздел для top, другие типы', async () => {
    const N = FUT + 20_000_000;
    const a = await mkAuthor(null, null);
    const S = await mkSection();
    const Sx = await mkSection();
    const pS = await mkProduct({ authorId: a, sectionId: S });
    const pX = await mkProduct({ authorId: a, sectionId: Sx });
    const pN = await mkProduct({ authorId: a, sectionId: null });
    const top = await mkPromo(pS.id, 'top', { startsAt: N, endsAt: N + 100 });
    const topX = await mkPromo(pX.id, 'top', { startsAt: N, endsAt: N + 100 });
    const topN = await mkPromo(pN.id, 'top', { startsAt: N, endsAt: N + 100 });
    const noWin = await mkPromo(pS.id, 'top');
    const ban = await mkPromo(pX.id, 'banner', { startsAt: N, endsAt: N + 100 });
    const own = new Set([top.id, topX.id, topN.id, noWin.id, ban.id]);
    const q = async (t: Promotion['type'], s: string | null, from: number, to: number) => sorted(ids(mine(await repo.promotionsOverlapping(t, s, from, to), own)));
    assert.deepEqual(await q('top', S, N, N + 100), [top.id]);
    assert.deepEqual(await q('top', S, N + 99, N + 500), [top.id]);
    assert.deepEqual(await q('top', S, N + 100, N + 500), []); // from == endsAt → не пересекается
    assert.deepEqual(await q('top', S, N - 500, N), []); // to == startsAt → не пересекается
    assert.deepEqual(await q('top', S, N - 500, N + 1), [top.id]);
    assert.deepEqual(await q('top', Sx, N, N + 1), [topX.id]);
    assert.deepEqual(await q('top', null, N, N + 1), [topN.id]); // раздел null — товары без раздела
    assert.deepEqual(await q('banner', S, N, N + 1), [ban.id]); // banner глобален, раздел игнорируется
    assert.deepEqual(await q('banner', null, N, N + 1), [ban.id]);
    assert.deepEqual(await q('mailing', null, N, N + 1), []);
    const row = (await repo.promotionsOverlapping('banner', null, N, N + 1)).find((x) => x.id === ban.id);
    assert.deepEqual(row, ban);
  });

  // ---------------------------------------------------------------- кабинет автора: товары
  await step('products: listOwnProducts — свои любого статуса, без товаров авторов', async () => {
    const author = await mkAuthor(null, null);
    const draft = await mkProduct({ status: 'draft', fileIds: [] });
    const blocked = await mkProduct({ status: 'blocked', fileIds: ['f1'] });
    const ext = await mkProduct({ authorId: author, kind: 'external', buyUrl: 'https://x' });
    const got = await repo.listOwnProducts();
    assert.ok(ids(got).includes(draft.id) && ids(got).includes(blocked.id));
    assert.ok(!ids(got).includes(ext.id));
    assert.deepEqual(got.find((r) => r.id === blocked.id)?.fileIds, ['f1']);
  });

  await step('products: create / update (владелец, blocked) / adminUpdate / delete (каскады) / listAuthorProducts', async () => {
    const a = await mkAuthor(null, null);
    const b = await mkAuthor(null, null);
    const S = await mkSection();
    const row = await mkProduct({
      authorId: a, sectionId: S, title: 'Т', summary: 'С', description: 'Д', coverUrl: 'c.png', previewUrls: ['1.png', '2.png'], price: 300, oldPrice: 500,
      format: 'table', kind: 'external', buyUrl: 'https://x', status: 'draft', fileIds: ['f1', 'f2'], discountPending: true, discountCursor: 7,
    });
    assert.deepEqual(await repo.getProduct(row.id), row);
    const u = await repo.updateProduct(a, row.id, { price: 250, title: 'Т2', status: 'published', fileIds: ['f3'] });
    assert.deepEqual({ p: u?.price, t: u?.title, s: u?.status, f: u?.fileIds, sum: u?.summary }, { p: 250, t: 'Т2', s: 'published', f: ['f3'], sum: 'С' });
    assert.equal(await repo.updateProduct(b, row.id, { price: 1 }), null); // чужой автор
    assert.equal(await repo.updateProduct(null, row.id, { price: 1 }), null); // не владельцев
    assert.equal((await repo.getProduct(row.id))?.price, 250);
    assert.equal(await repo.updateProduct(a, uid(), { price: 1 }), null);
    // товар владельца правится только authorId null
    const own = await mkProduct({ authorId: null });
    assert.equal((await repo.updateProduct(null, own.id, { price: 7 }))?.price, 7);
    assert.equal(await repo.updateProduct(a, own.id, { price: 8 }), null);
    // blocked: автор править не может, админ — может
    const blocked = await mkProduct({ authorId: a, status: 'blocked' });
    assert.equal(await repo.updateProduct(a, blocked.id, { title: 'х' }), null);
    assert.equal((await repo.adminUpdateProduct(blocked.id, { status: 'published', title: 'ok' }))?.title, 'ok');
    assert.equal((await repo.getProduct(blocked.id))?.status, 'published');
    assert.equal(await repo.adminUpdateProduct(uid(), { title: 'x' }), null);
    // порядок: новые первыми, все статусы
    assert.deepEqual(ids(await repo.listAuthorProducts(a)), [blocked.id, row.id]);
    assert.deepEqual(await repo.listAuthorProducts(userBase + 999_995), []);
    // удаление: чужому нельзя; владельцу — да, каскадом избранное/события/жалобы
    const u1 = await mkUser();
    await repo.setFavorite(u1, row.id, true);
    await repo.addEvent(row.id, u1, 'view', FUT);
    const rep = await repo.addReport({ productId: row.id, userId: u1, reason: 'r', at: FUT });
    assert.equal(await repo.deleteProduct(b, row.id), false);
    assert.ok(await repo.getProduct(row.id));
    assert.equal(await repo.deleteProduct(a, row.id), true);
    assert.equal(await repo.getProduct(row.id), null);
    assert.equal(await repo.isFavorite(u1, row.id), false);
    assert.equal(await repo.getReport(rep.id), null);
    assert.equal(await repo.deleteProduct(a, row.id), false);
    assert.equal(await repo.deleteProduct(null, own.id), true);
  });

  // ---------------------------------------------------------------- крон
  await step('cron: authorsToRemind / authorsToExpire / markAuthorNotices', async () => {
    const N = FUT + 30_000_000;
    const r1 = await mkAuthor(N + 100, null); // напомнить
    const r2 = await mkAuthor(null, N + 500); // слишком далеко
    const r3 = await mkAuthor(N - 100, null); // истёк
    const r4 = await mkAuthor(N - 100, N - 50); // истёк (до N-50)
    const own = new Set([r1, r2, r3, r4]);
    const remind = async () => (await repo.authorsToRemind(N, N + 200, 1000)).filter((a) => own.has(a.userId)).map((a) => a.userId);
    const expire = async () => (await repo.authorsToExpire(N, 1000)).filter((a) => own.has(a.userId)).map((a) => a.userId);
    assert.deepEqual(await remind(), [r1]);
    assert.deepEqual(await expire(), [r3, r4]);
    assert.ok((await repo.authorsToRemind(N, N + 200, 1)).length <= 1);
    await repo.markAuthorNotices([]);
    await repo.markAuthorNotices([{ userId: r1, remindedFor: N + 1 }, { userId: r4, expiredNotifiedFor: N - 100 }]); // чужие значения — не равны сроку
    assert.deepEqual(await remind(), [r1]);
    assert.deepEqual(await expire(), [r3, r4]);
    await repo.markAuthorNotices([{ userId: r1, remindedFor: N + 100 }, { userId: r3, expiredNotifiedFor: N - 100 }, { userId: r4, expiredNotifiedFor: N - 50 }]);
    assert.deepEqual(await remind(), []);
    assert.deepEqual(await expire(), []);
    // метки пишутся только присланные поля
    const a1 = await repo.getAuthor(r1);
    assert.deepEqual([a1?.remindedFor, a1?.expiredNotifiedFor], [N + 100, null]);
    // срок сдвинулся → отметка снова не равна новому сроку
    await repo.extendAuthorPaid(r3, 30, N);
    assert.deepEqual(await expire(), []);
    assert.deepEqual(await remind(), []);
  });

  await step('cron: productsPendingDiscount + setDiscountProgress (CAS)', async () => {
    const NOW = FUT + 40_000_000;
    const a = await mkAuthor(NOW + 1000, null);
    const gone = await mkAuthor(NOW - 1000, null);
    const mk = (over: Partial<ProductRow>) => mkProduct({ authorId: a, discountPending: true, ...over });
    const p1 = await mk({ price: 100, createdAt: FUT + 40_000_001 });
    const p2 = await mk({ price: 200, discountCursor: 5, createdAt: FUT + 40_000_002 });
    const p3 = await mk({ price: 300, createdAt: FUT + 40_000_003 });
    const p4 = await mk({ price: 400, createdAt: FUT + 40_000_004 });
    const hiddenAuthor = await mkProduct({ authorId: gone, discountPending: true });
    const draft = await mk({ status: 'draft' });
    const noPending = await mkProduct({ authorId: a, discountPending: false });
    const own = new Set([p1.id, p2.id, p3.id, p4.id, hiddenAuthor.id, draft.id, noPending.id]);
    const pend = async () => mine(await repo.productsPendingDiscount(NOW, 1000), own);
    assert.deepEqual(ids(await pend()), [p1.id, p2.id, p3.id, p4.id]); // видимые, старые первыми
    assert.equal((await pend())[1].discountCursor, 5);
    assert.ok((await repo.productsPendingDiscount(NOW, 1)).length <= 1);
    await repo.setDiscountProgress([]);
    await repo.setDiscountProgress([
      { productId: p1.id, cursor: 50, done: false, expectedCursor: 0, expectedPrice: 100 }, // применится
      { productId: p2.id, cursor: 60, done: false, expectedCursor: 0, expectedPrice: 200 }, // курсор не тот → пропуск
      { productId: p3.id, cursor: 70, done: false, expectedCursor: 0, expectedPrice: 999 }, // цена не та → пропуск
      { productId: p4.id, cursor: 0, done: true, expectedCursor: 0, expectedPrice: 400 }, // done применится
    ]);
    const by = async (id: string) => (await repo.getProduct(id))!;
    assert.deepEqual([(await by(p1.id)).discountCursor, (await by(p1.id)).discountPending], [50, true]);
    assert.deepEqual([(await by(p2.id)).discountCursor, (await by(p2.id)).discountPending], [5, true]);
    assert.deepEqual([(await by(p3.id)).discountCursor, (await by(p3.id)).discountPending], [0, true]);
    assert.deepEqual([(await by(p4.id)).discountCursor, (await by(p4.id)).discountPending], [0, false]);
    // done с устаревшим курсором не сбрасывает флаг
    await repo.setDiscountProgress([{ productId: p1.id, cursor: 0, done: true, expectedCursor: 49, expectedPrice: 100 }]);
    assert.equal((await by(p1.id)).discountPending, true);
    await repo.setDiscountProgress([{ productId: p1.id, cursor: 0, done: true, expectedCursor: 50, expectedPrice: 100 }]);
    assert.deepEqual([(await by(p1.id)).discountCursor, (await by(p1.id)).discountPending], [0, false]);
    assert.deepEqual(ids(await pend()), [p2.id, p3.id]);
  });

  await step('cron: tryCronLock / releaseCronLock (токен)', async () => {
    const N0 = FUT + 50_000_000;
    const TTL = 600;
    const t1 = await repo.tryCronLock(N0, TTL);
    assert.equal(t1, N0 + TTL);
    try {
      assert.equal(await repo.tryCronLock(N0 + 1, TTL), null); // занято
      assert.equal(await repo.tryCronLock(N0 + TTL, TTL), null); // граница: locked_until == now ещё занято
      await repo.releaseCronLock(t1! + 1); // чужой токен — не трогает
      await repo.releaseCronLock(0);
      assert.equal(await repo.tryCronLock(N0 + 2, TTL), null);
      const t2 = await repo.tryCronLock(N0 + TTL + 1, TTL); // истекла → новая аренда
      assert.equal(t2, N0 + 2 * TTL + 1);
      await repo.releaseCronLock(t1!); // устаревший токен не снимает чужую (новую) аренду
      assert.equal(await repo.tryCronLock(N0 + TTL + 2, TTL), null);
      await repo.releaseCronLock(t2!); // свой токен снимает
      const t3 = await repo.tryCronLock(N0 + TTL + 3, TTL);
      assert.equal(t3, N0 + 2 * TTL + 3);
      await repo.releaseCronLock(t3!);
    } finally {
      // не оставляем аренду в общей строке живой базы
      for (const t of [t1!, N0 + 2 * TTL + 1, N0 + 2 * TTL + 3]) await repo.releaseCronLock(t);
    }
  });

  // ---------------------------------------------------------------- админка: услуги, заказы, ссылки, сводка
  await step('services + orders', async () => {
    const s1 = await repo.createService({ id: uid(), title: `${prefix} b`, description: 'd', price: 700, active: true });
    const s2 = await repo.createService({ id: uid(), title: `${prefix} a`, description: '', price: 100, active: false });
    const own = new Set([s1.id, s2.id]);
    assert.deepEqual(await repo.getService(s1.id), s1);
    assert.equal(await repo.getService(uid()), null);
    assert.deepEqual(sorted(ids(mine(await repo.listServices(false), own))), sorted([s1.id, s2.id]));
    assert.deepEqual(ids(mine(await repo.listServices(true), own)), [s1.id]);
    assert.deepEqual(await repo.updateService(s2.id, { active: true, price: 150 }), { ...s2, active: true, price: 150 });
    assert.equal(await repo.updateService(uid(), { price: 1 }), null);
    assert.equal(await repo.deleteService(uid()), false);

    const a = await mkAuthor(null, null);
    const b = await mkAuthor(null, null);
    const o1: import('../../shared/types').Order = { id: uid(), authorId: a, serviceId: s1.id, comment: 'c1', status: 'pending_payment', result: null, createdAt: FUT + 1 };
    const o2 = { ...o1, id: uid(), comment: 'c2', createdAt: FUT + 2 };
    const o3 = { ...o1, id: uid(), authorId: b, comment: 'c3', createdAt: FUT + 3 };
    for (const o of [o1, o2, o3]) await repo.createOrder(o);
    assert.deepEqual(await repo.getOrder(o1.id), o1);
    assert.equal(await repo.getOrder(uid()), null);
    assert.deepEqual(ids(await repo.listOrders(a)), [o2.id, o1.id]);
    assert.deepEqual(ids(await repo.listOrders(b)), [o3.id]);
    assert.deepEqual(ids(mine(await repo.listOrders(), new Set([o1.id, o2.id, o3.id]))), [o3.id, o2.id, o1.id]);
    assert.deepEqual(await repo.listOrders(userBase + 999_994), []);
    assert.deepEqual(await repo.updateOrder(o1.id, { status: 'done', result: 'готово' }), { ...o1, status: 'done', result: 'готово' });
    assert.deepEqual((await repo.updateOrder(o1.id, { status: 'in_work' }))?.result, 'готово'); // result не тронут
    assert.equal(await repo.updateOrder(uid(), { status: 'paid' }), null);
    // услуга с заказами не удаляется (FK) — ошибка 23503
    await assert.rejects(repo.deleteService(s1.id), (e: { code?: string }) => e.code === '23503');
    assert.ok(await repo.getService(s1.id));
    assert.equal(await repo.deleteService(s2.id), true);
    assert.equal(await repo.getService(s2.id), null);
  });

  await step('promo links + promoLinkStats + adminStats', async () => {
    const code = `${prefix}-promo`;
    const code2 = `${prefix}-promo2`;
    assert.equal(await repo.getPromoLink(code), null);
    await repo.createPromoLink({ code, label: 'L', trialDays: 14, createdAt: FUT + 1 });
    await repo.createPromoLink({ code: code2, label: 'L2', trialDays: 0, createdAt: FUT + 2 });
    await assert.rejects(repo.createPromoLink({ code, label: 'dup', trialDays: 1, createdAt: FUT + 3 }), (e: { code?: string }) => e.code === '23505');
    assert.deepEqual(await repo.getPromoLink(code), { code, label: 'L', trialDays: 14, createdAt: FUT + 1 });
    const own = new Set([code, code2]);
    assert.deepEqual((await repo.listPromoLinks()).filter((l) => own.has(l.code)).map((l) => l.code), [code2, code]);

    const SINCE = FUT + 90_000_000;
    const uA = await mkAuthor(null, null, { source: code }); // автор из ссылки
    const uB = await mkUser({ source: code }); // обычный
    const uC = await mkUser({ source: code }); // без покупок
    await mkUser({ source: code2 });
    const prodA = uid();
    const prodB = uid();
    const pay = async (userId: number, kind: Payment['kind'], refId: string, amount: number, status: Payment['status'], n: number) =>
      mkPayment({ userId, kind, refId, amount, status, prodamusId: status === 'paid' ? `${prefix}-st-${n}` : null, paidAt: status === 'paid' ? SINCE + n : null });
    await pay(uA, 'purchase', prodA, 300, 'paid', 1);
    await pay(uB, 'purchase', prodA, 300, 'paid', 2);
    await pay(uB, 'purchase', prodB, 1000, 'paid', 3);
    await pay(uB, 'purchase', prodB, 5000, 'pending', 4); // не считается
    await pay(uA, 'subscription', 'sub', 500, 'paid', 5);
    await pay(uC, 'promotion', prodA, 700, 'paid', 6);
    await pay(uC, 'service', 'svc', 200, 'paid', 7);
    await pay(uB, 'purchase', prodB, 9999, 'paid', -1_000_000); // старше SINCE
    await pay(uA, 'subscription', 'sub', 4000, 'pending', 8); // не считается
    await pay(uC, 'service', 'svc', 3000, 'pending', 9); // не считается
    await mkPayment({ userId: uB, kind: 'subscription', refId: 'sub', amount: 777, status: 'paid', prodamusId: `${prefix}-st-x`, paidAt: SINCE + 10 }); // пользователь из ссылки, не автор — тоже считается
    const st = await repo.promoLinkStats();
    assert.deepEqual(st[code], { users: 3, authors: 1, purchases: 4, revenuePurchases: 300 + 300 + 1000 + 9999, revenueAuthors: 500 + 700 + 200 + 777 });
    assert.deepEqual(st[code2], { users: 1, authors: 0, purchases: 0, revenuePurchases: 0, revenueAuthors: 0 });
    // сводка: SINCE далеко в будущем — попадают только наши платежи
    const s = await repo.adminStats(SINCE);
    assert.deepEqual(s.revenue, { purchase: 1600, subscription: 1277, promotion: 700, service: 200 });
    assert.deepEqual(s.sales, [{ productId: prodB, count: 1, sum: 1000 }, { productId: prodA, count: 2, sum: 600 }]);
    assert.equal(s.newUsers, 0);
    assert.equal(s.newAuthors, 0);
    const recent = await repo.adminStats(startedAt - 5);
    assert.ok(recent.newUsers >= createdUsers.size, `newUsers ${recent.newUsers} < ${createdUsers.size}`);
    assert.ok(recent.newAuthors >= createdAuthors.size, `newAuthors ${recent.newAuthors} < ${createdAuthors.size}`);
  });

  // ---------------------------------------------------------------- рассылки (последним: свои пользователи с наибольшими id)
  await step('broadcasts: CRUD, count/recipients по сегментам, пагинация, botBlocked', async () => {
    const before = {
      all: await repo.broadcastCount('all'),
      authors: await repo.broadcastCount('authors'),
      buyers: await repo.broadcastCount('buyers'),
    };
    const plain = await mkUser();
    const blocked = await mkUser({ blocked: true });
    const author = await mkAuthor(null, null);
    const buyer = await mkUser();
    const pending = await mkUser();
    const both = await mkAuthor(null, null);
    const blockedAuthor = await mkAuthor(null, null);
    await repo.setBotBlocked(blockedAuthor, true);
    const p = uid();
    await mkPayment({ userId: buyer, refId: p, status: 'paid', prodamusId: `${prefix}-bc-1`, paidAt: FUT });
    await mkPayment({ userId: both, refId: p, status: 'paid', prodamusId: `${prefix}-bc-2`, paidAt: FUT });
    await mkPayment({ userId: pending, refId: p }); // pending — не покупатель
    await mkPayment({ userId: plain, kind: 'subscription', status: 'paid', prodamusId: `${prefix}-bc-3`, paidAt: FUT }); // не purchase
    void blocked;
    assert.equal((await repo.broadcastCount('all')) - before.all, 5); // plain, author, buyer, pending, both
    assert.equal((await repo.broadcastCount('authors')) - before.authors, 2);
    assert.equal((await repo.broadcastCount('buyers')) - before.buyers, 2);
    const first = plain - 1; // все созданные позже контракта-шагом id больше, реальных id такого размера нет
    // рассылка «all» с самого начала нашего диапазона: только наши, по возрастанию, без blocked
    const allAfter = await repo.broadcastRecipients('all', first, 1000);
    const mineAll = allAfter.filter((id) => id > first);
    assert.deepEqual(mineAll, [plain, author, buyer, pending, both].filter((id) => id > first));
    assert.deepEqual(await repo.broadcastRecipients('authors', first, 1000), [author, both]);
    assert.deepEqual(await repo.broadcastRecipients('buyers', first, 1000), [buyer, both]);
    assert.deepEqual(await repo.broadcastRecipients('all', first, 2), [plain, author]);
    assert.deepEqual(await repo.broadcastRecipients('all', author, 2), [buyer, pending]);
    assert.deepEqual(await repo.broadcastRecipients('all', both, 10), []);

    const b = { id: uid(), text: 'привет', segment: 'authors' as const, cursor: 0, status: 'running' as const };
    await repo.createBroadcast(b);
    const running = async () => (await repo.runningBroadcasts(1000)).filter((x) => x.id === b.id);
    assert.deepEqual(await running(), [b]);
    assert.ok((await repo.runningBroadcasts(1)).length <= 1);
    await repo.updateBroadcast(b.id, { cursor: author });
    assert.deepEqual(await running(), [{ ...b, cursor: author }]);
    await repo.updateBroadcast(b.id, { status: 'done' });
    assert.deepEqual(await running(), []);
    await repo.updateBroadcast(uid(), { cursor: 1 }); // no-op
  });

  await step('claimPayment: первый забирает, свой повтор — own, чужой — taken', async () => {
    const a = await mkUser(); const b = await mkUser();
    const p = await mkPayment({ userId: null });
    assert.equal((await repo.claimPayment(p.id, a))?.result, 'claimed');
    assert.equal((await repo.claimPayment(p.id, a))?.result, 'own');
    const taken = await repo.claimPayment(p.id, b);
    assert.deepEqual([taken?.result, taken?.payment.userId], ['taken', a]);
    assert.equal(await repo.claimPayment(uid(), a), null);
  });
  await step('claimPayment: из двух одновременных привязок успешна одна', async () => {
    const a = await mkUser(); const b = await mkUser();
    const p = await mkPayment({ userId: null });
    const r = await Promise.all([repo.claimPayment(p.id, a), repo.claimPayment(p.id, b)]);
    assert.deepEqual(r.map((x) => x?.result).sort(), ['claimed', 'taken']);
  });
  await step('paymentsByEmail / unclaimedPayments / reassignPayment', async () => {
    const hash = `${prefix}-mail`; const u = await mkUser();
    const p = await mkPayment({ userId: null });
    await repo.markPaid(p.id, `${prefix}-mail-1`, FUT, hash);
    assert.deepEqual((await repo.paymentsByEmail(hash)).map((x) => x.id), [p.id]);
    const newer = await mkPayment({ userId: null });
    await repo.markPaid(newer.id, `${prefix}-mail-2`, FUT + 10, hash);
    const svc = await mkPayment({ userId: null, kind: 'service' });
    await repo.markPaid(svc.id, `${prefix}-mail-3`, FUT + 20, hash); // не покупка — не входит
    assert.deepEqual((await repo.paymentsByEmail(hash)).map((x) => x.id), [newer.id, p.id]);
    assert.ok((await repo.unclaimedPayments(FUT)).some((x) => x.id === p.id));
    assert.ok(!(await repo.unclaimedPayments(FUT - 1)).some((x) => x.id === p.id));
    await repo.setDelivered(p.id, FUT);
    const r = await repo.reassignPayment(p.id, u);
    assert.deepEqual([r?.userId, r?.deliveredAt], [u, null]);
    assert.ok(!(await repo.unclaimedPayments(FUT)).some((x) => x.id === p.id));
  });
  await step('hitRate: max попыток в окне, новое окно открывает снова', async () => {
    const k = `${prefix}-rate`;
    assert.deepEqual([await repo.hitRate(k, 60, 2, FUT), await repo.hitRate(k, 60, 2, FUT + 1), await repo.hitRate(k, 60, 2, FUT + 59)], [true, true, false]);
    assert.equal(await repo.hitRate(k, 60, 2, FUT + 60), true);
  });
  await step('siteLinks: переключается (с восстановлением)', async () => {
    const orig = await repo.getSiteLinks();
    try {
      await repo.setSiteLinks(false);
      assert.equal(await repo.getSiteLinks(), false);
    } finally {
      await repo.setSiteLinks(orig);
    }
  });

  await step('images: putImage / getImage', async () => {
    const path = `${prefix}/cover.png`;
    assert.equal(await repo.getImage(`${prefix}/missing.png`), null);
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255]);
    await repo.putImage(path, bytes, 'image/png');
    const got = await repo.getImage(path);
    assert.ok(got);
    assert.deepEqual([...got.bytes], [...bytes]);
    assert.equal(got.contentType, 'image/png');
  });

  if (failures.length > 0) throw new Error(`Контракт Repo: упало ${failures.length}\n- ${failures.join('\n- ')}`);
}

import { DAY, earliestSlot } from './slots';
import type { Broadcast, Collection, EventType, Order, Payment, PromoLink, Promotion, Report, Section, Service, Tariff, User } from '../shared/types';
import { matchesFilter } from './catalog-filter';
import { MAX_CATALOG_ROWS, type AdminStats, type AuthorNoticeMark, type AuthorRow, type ProductFilter, type ProductRow, type ProductStats, type PromoLinkStats, type Repo } from './repo';
import { isVisible } from './visibility';

/** Репозиторий в памяти для `npm run dev` и тестов. */
export class MemoryRepo implements Repo {
  private users = new Map<number, User>();
  private authors = new Map<number, AuthorRow>();
  private products = new Map<string, ProductRow>();
  private sections: Section[] = [];
  private collections: Collection[] = [];
  private promotions: Promotion[] = [];
  private favorites = new Set<string>(); // `${userId}:${productId}`, порядок вставки = порядок добавления
  private reports: Report[] = [];
  private payments: Payment[] = [];
  private paymentCreatedAt = new Map<string, number>();
  private emailHashes = new Map<string, string>();
  private siteLinks = true;
  private rates = new Map<string, { start: number; count: number }>();
  private promoLinks = new Map<string, PromoLink>();
  private services = new Map<string, Service>();
  private orders: Order[] = [];
  private broadcasts: Broadcast[] = [];
  private authorCreatedAt = new Map<number, number>();
  private images = new Map<string, { bytes: Uint8Array; contentType: string }>();
  private eventLog: { productId: string; userId: number; type: EventType; at: number }[] = [];

  constructor(
    private now: () => number = () => Math.floor(Date.now() / 1000),
    private maxCatalogRows: number = MAX_CATALOG_ROWS,
  ) {}

  async ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User> {
    const cur = this.users.get(u.id);
    const next: User = cur
      ? { ...cur, name: u.name, username: u.username }
      : { id: u.id, name: u.name, username: u.username, source: u.source, botBlocked: false, createdAt: this.now() };
    this.users.set(u.id, next);
    return { ...next };
  }

  async getUser(id: number): Promise<User | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async setBotBlocked(id: number, blocked: boolean): Promise<void> {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, botBlocked: blocked });
  }

  async getAuthor(userId: number): Promise<AuthorRow | null> {
    const a = this.authors.get(userId);
    return a ? { ...a } : null;
  }

  async getAuthors(userIds: number[]): Promise<AuthorRow[]> {
    return userIds.flatMap((id) => (this.authors.has(id) ? [{ ...this.authors.get(id)! }] : []));
  }

  async upsertAuthor(a: AuthorRow): Promise<void> {
    if (!this.authorCreatedAt.has(a.userId)) this.authorCreatedAt.set(a.userId, this.now());
    this.authors.set(a.userId, { ...a });
  }

  async updateAuthorProfile(userId: number, p: { displayName: string; contactUrl: string }, trialUntil: number | null): Promise<AuthorRow> {
    const cur = this.authors.get(userId);
    const row: AuthorRow = cur
      ? { ...cur, displayName: p.displayName, contactUrl: p.contactUrl }
      : { userId, displayName: p.displayName, avatarUrl: null, contactUrl: p.contactUrl, trialUntil, paidUntil: null, remindedFor: null, expiredNotifiedFor: null };
    await this.upsertAuthor(row);
    return { ...row };
  }

  /** Те же 4 тарифа, что засеяны в 0001_init.sql. */
  private tariffs: Tariff[] = [
    { code: 'sub', title: 'Подписка автора', price: 500, days: 30, slots: null },
    { code: 'top', title: 'Топ раздела', price: 700, days: 7, slots: 3 },
    { code: 'banner', title: 'Баннер', price: 1500, days: 7, slots: 3 },
    { code: 'mailing', title: 'Рассылка', price: 1000, days: 0, slots: null },
  ];

  async listTariffs(): Promise<Tariff[]> {
    return this.tariffs.map((t) => ({ ...t }));
  }

  async getTariff(code: Tariff['code']): Promise<Tariff | null> {
    const t = this.tariffs.find((x) => x.code === code);
    return t ? { ...t } : null;
  }

  async extendAuthorPaid(userId: number, days: number, now: number): Promise<number | null> {
    const a = this.authors.get(userId);
    if (!a) return null;
    a.paidUntil = Math.max(now, a.paidUntil ?? 0, a.trialUntil ?? 0) + days * 86_400;
    return a.paidUntil;
  }

  async listVisibleProducts(f: ProductFilter, now: number): Promise<ProductRow[]> {
    return [...this.products.values()]
      .filter((p) => isVisible(p, p.authorId === null ? null : (this.authors.get(p.authorId) ?? null), now))
      .filter((p) => matchesFilter(p, f))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      .slice(0, this.maxCatalogRows)
      .map((p) => ({ ...p }));
  }

  async getProduct(id: string): Promise<ProductRow | null> {
    const p = this.products.get(id);
    return p ? { ...p } : null;
  }

  async getProducts(ids: string[]): Promise<ProductRow[]> {
    return ids.flatMap((id) => (this.products.has(id) ? [{ ...this.products.get(id)! }] : []));
  }

  async listSections(): Promise<Section[]> {
    return this.sections.map((s) => ({ ...s })).sort((a, b) => a.sort - b.sort); // как order('sort') в SupabaseRepo
  }

  async listCollections(): Promise<Collection[]> {
    return this.collections.map((c) => ({ ...c, productIds: [...c.productIds] }));
  }

  async getPromotion(id: string): Promise<Promotion | null> {
    const p = this.promotions.find((x) => x.id === id);
    return p ? { ...p } : null;
  }

  async createPromotion(p: Promotion): Promise<void> {
    this.promotions.push({ ...p });
  }

  async assignPromotionWindow(
    promotionId: string, type: Promotion['type'], sectionId: string | null, days: number, slots: number | null, now: number,
  ): Promise<{ startsAt: number; endsAt: number } | null> {
    const promo = this.promotions.find((x) => x.id === promotionId);
    if (!promo) throw new Error(`assignPromotionWindow: промо ${promotionId} не найдено`);
    if (promo.startsAt !== null && promo.endsAt !== null) return null;
    const occ = this.overlapping(type, sectionId, now, Number.MAX_SAFE_INTEGER) as { startsAt: number; endsAt: number }[];
    const startsAt = earliestSlot(occ, slots, days, now);
    if (startsAt === null) throw new Error('assignPromotionWindow: нет свободных мест');
    const endsAt = startsAt + days * DAY;
    Object.assign(promo, { startsAt, endsAt });
    return { startsAt, endsAt };
  }

  async promotionsOverlapping(type: Promotion['type'], sectionId: string | null, from: number, to: number): Promise<Promotion[]> {
    return this.overlapping(type, sectionId, from, to);
  }

  /** Синхронно (без await): assignPromotionWindow читает и пишет за один синхронный проход — как транзакция. */
  private overlapping(type: Promotion['type'], sectionId: string | null, from: number, to: number): Promotion[] {
    return this.promotions
      .filter((x) => {
        if (x.type !== type || x.startsAt === null || x.endsAt === null || !(x.startsAt < to && x.endsAt > from)) return false;
        return type !== 'top' || (this.products.get(x.productId)?.sectionId ?? null) === sectionId;
      })
      .map((x) => ({ ...x }));
  }

  async listAuthorPromotions(authorId: number): Promise<Promotion[]> {
    return this.promotions.filter((x) => this.products.get(x.productId)?.authorId === authorId).map((x) => ({ ...x }));
  }

  async activePromotions(now: number): Promise<Promotion[]> {
    return this.promotions
      .filter((x) => x.endsAt !== null && x.endsAt > now && (x.startsAt === null || x.startsAt <= now))
      .map((x) => ({ ...x }));
  }

  async addEvent(productId: string, userId: number, type: EventType, at: number): Promise<void> {
    this.eventLog.push({ productId, userId, type, at });
  }

  async isFavorite(userId: number, productId: string): Promise<boolean> {
    return this.favorites.has(`${userId}:${productId}`);
  }

  async setFavorite(userId: number, productId: string, on: boolean): Promise<void> {
    const key = `${userId}:${productId}`;
    if (on) this.favorites.add(key);
    else this.favorites.delete(key);
  }

  async listFavorites(userId: number, now: number): Promise<ProductRow[]> {
    const prefix = `${userId}:`;
    const ids = [...this.favorites].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)).reverse();
    const out: ProductRow[] = [];
    for (const id of ids) {
      const p = this.products.get(id);
      if (p && isVisible(p, p.authorId === null ? null : (this.authors.get(p.authorId) ?? null), now)) out.push({ ...p });
    }
    return out;
  }

  async favoritersOf(productId: string): Promise<number[]> {
    const suffix = `:${productId}`;
    return [...this.favorites].filter((k) => k.endsWith(suffix)).map((k) => Number(k.slice(0, -suffix.length)));
  }

  async addReport(r: { productId: string; userId: number; reason: string; at: number }): Promise<Report> {
    const rep: Report = {
      id: crypto.randomUUID(), productId: r.productId, userId: r.userId, reason: r.reason, status: 'open', createdAt: r.at,
    };
    this.reports.push(rep);
    return { ...rep };
  }

  async listReports(status: Report['status']): Promise<Report[]> {
    return this.reports.filter((r) => r.status === status).map((r) => ({ ...r })).reverse();
  }

  async favoritersAfter(productId: string, afterUserId: number, limit: number): Promise<number[]> {
    return (await this.favoritersOf(productId))
      .filter((u) => u > afterUserId && !this.users.get(u)?.botBlocked)
      .sort((a, b) => a - b)
      .slice(0, limit);
  }

  async getReport(id: string): Promise<Report | null> {
    const r = this.reports.find((x) => x.id === id);
    return r ? { ...r } : null;
  }

  async hideOpenReports(productId: string): Promise<void> {
    for (const r of this.reports) if (r.productId === productId && r.status === 'open') r.status = 'hidden';
  }

  async setReportStatus(id: string, status: Report['status']): Promise<void> {
    const r = this.reports.find((x) => x.id === id);
    if (r) r.status = status;
  }

  async paidPurchase(userId: number, productId: string): Promise<Payment | null> {
    const p = this.payments.find(
      (x) => x.userId === userId && x.kind === 'purchase' && x.refId === productId && x.status === 'paid',
    );
    return p ? { ...p } : null;
  }

  async pendingPurchase(userId: number, productId: string, since: number): Promise<Payment | null> {
    const p = this.payments
      .filter(
        (x) => x.userId === userId && x.kind === 'purchase' && x.refId === productId && x.status === 'pending' &&
          (this.paymentCreatedAt.get(x.id) ?? 0) >= since,
      )
      .sort((a, b) => (this.paymentCreatedAt.get(b.id) ?? 0) - (this.paymentCreatedAt.get(a.id) ?? 0))[0];
    return p ? { ...p } : null;
  }

  async listPurchases(userId: number): Promise<Payment[]> {
    return this.payments
      .filter((x) => x.userId === userId && x.kind === 'purchase' && x.status === 'paid')
      .sort((a, b) => (b.paidAt ?? 0) - (a.paidAt ?? 0))
      .slice(0, 200)
      .map((x) => ({ ...x }));
  }

  async undeliveredPurchases(userId: number): Promise<Payment[]> {
    return (await this.listPurchases(userId)).filter((x) => x.deliveredAt === null).reverse();
  }

  async setDelivered(paymentId: string, at: number): Promise<void> {
    const p = this.payments.find((x) => x.id === paymentId);
    if (p) p.deliveredAt = at;
  }

  async createPayment(p: Payment): Promise<void> {
    if (this.payments.some((x) => x.id === p.id)) throw new Error('payments: duplicate id');
    this.payments.push({ ...p });
    this.paymentCreatedAt.set(p.id, this.now());
  }

  async getPayment(id: string): Promise<Payment | null> {
    const p = this.payments.find((x) => x.id === id);
    return p ? { ...p } : null;
  }

  async getPaymentCreatedAt(id: string): Promise<number | null> {
    return this.paymentCreatedAt.get(id) ?? null;
  }

  async markPaid(id: string, prodamusId: string, now: number, emailHash?: string | null): Promise<Payment | null> {
    const p = this.payments.find((x) => x.id === id);
    if (!p || p.status !== 'pending') return null;
    // как unique(prodamus_id) в базе
    if (this.payments.some((x) => x.prodamusId === prodamusId)) throw Object.assign(new Error('payments: duplicate prodamus_id'), { code: '23505' });
    p.status = 'paid';
    p.prodamusId = prodamusId;
    p.paidAt = now;
    if (emailHash) this.emailHashes.set(id, emailHash);
    return { ...p };
  }

  async claimPayment(id: string, userId: number): Promise<{ result: 'claimed' | 'own' | 'taken'; payment: Payment } | null> {
    const p = this.payments.find((x) => x.id === id);
    if (!p) return null;
    if (p.userId === null) {
      p.userId = userId;
      return { result: 'claimed', payment: { ...p } };
    }
    return { result: p.userId === userId ? 'own' : 'taken', payment: { ...p } };
  }

  async reassignPayment(id: string, userId: number): Promise<Payment | null> {
    const p = this.payments.find((x) => x.id === id);
    if (!p) return null;
    p.userId = userId;
    p.deliveredAt = null;
    return { ...p };
  }

  async paymentsByEmail(emailHash: string): Promise<Payment[]> {
    return this.payments
      .filter((x) => this.emailHashes.get(x.id) === emailHash && x.kind === 'purchase' && x.status === 'paid')
      .sort((a, b) => (b.paidAt ?? 0) - (a.paidAt ?? 0))
      .slice(0, 20)
      .map((x) => ({ ...x }));
  }

  async unclaimedPayments(paidBefore: number): Promise<Payment[]> {
    return this.payments
      .filter((x) => x.userId === null && x.status === 'paid' && (x.paidAt ?? 0) <= paidBefore)
      .sort((a, b) => (a.paidAt ?? 0) - (b.paidAt ?? 0))
      .slice(0, 100)
      .map((x) => ({ ...x }));
  }

  async getSiteLinks(): Promise<boolean> {
    return this.siteLinks;
  }

  async setSiteLinks(on: boolean): Promise<void> {
    this.siteLinks = on;
  }

  async hitRate(key: string, windowSec: number, max: number, now: number): Promise<boolean> {
    for (const [k, v] of this.rates) if (k !== key && v.start < now - 86400) this.rates.delete(k);
    const cur = this.rates.get(key);
    const next = !cur || cur.start + windowSec <= now ? { start: now, count: 1 } : { start: cur.start, count: cur.count + 1 };
    this.rates.set(key, next);
    return next.count <= max;
  }

  async getPromoLink(code: string): Promise<PromoLink | null> {
    const l = this.promoLinks.get(code);
    return l ? { ...l } : null;
  }

  async createProduct(row: ProductRow): Promise<ProductRow> {
    this.products.set(row.id, { ...row, previewUrls: [...row.previewUrls], fileIds: [...row.fileIds] });
    return { ...row };
  }

  async updateProduct(authorId: number | null, id: string, patch: Partial<ProductRow>): Promise<ProductRow | null> {
    const cur = this.products.get(id);
    if (!cur || cur.authorId !== authorId || cur.status === 'blocked') return null;
    const next = { ...cur, ...patch };
    this.products.set(id, next);
    return { ...next };
  }

  async deleteProduct(authorId: number | null, id: string): Promise<boolean> {
    const cur = this.products.get(id);
    if (!cur || cur.authorId !== authorId) return false;
    // как FK promotions.product_id on delete restrict
    if (this.promotions.some((x) => x.productId === id)) throw Object.assign(new Error('promotions: product in use'), { code: '23503' });
    this.products.delete(id);
    for (const k of [...this.favorites]) if (k.endsWith(`:${id}`)) this.favorites.delete(k);
    this.eventLog = this.eventLog.filter((e) => e.productId !== id);
    this.reports = this.reports.filter((r) => r.productId !== id);
    return true;
  }

  async listOwnProducts(): Promise<ProductRow[]> {
    return [...this.products.values()].filter((p) => p.authorId === null && p.kind === 'own').sort((a, b) => b.createdAt - a.createdAt).map((p) => ({ ...p }));
  }

  async listAuthorProducts(authorId: number): Promise<ProductRow[]> {
    return [...this.products.values()]
      .filter((p) => p.authorId === authorId)
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      .map((p) => ({ ...p }));
  }

  async hasPromotions(productId: string): Promise<boolean> {
    return this.promotions.some((x) => x.productId === productId);
  }

  async stats(authorId: number, since: number): Promise<ProductStats[]> {
    return (await this.listAuthorProducts(authorId)).map((p) => {
      const ev = this.eventLog.filter((e) => e.productId === p.id && e.at >= since);
      const n = (t: EventType) => ev.filter((e) => e.type === t).length;
      return { productId: p.id, views: n('view'), buyClicks: n('buy_click'), favorites: n('favorite'), shares: n('share') };
    });
  }

  async putImage(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.images.set(path, { bytes: new Uint8Array(bytes), contentType });
  }

  async getImage(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const i = this.images.get(path);
    return i ? { bytes: new Uint8Array(i.bytes), contentType: i.contentType } : null;
  }

  // --- Админка ---

  async adminUpdateProduct(id: string, patch: Partial<ProductRow>): Promise<ProductRow | null> {
    const cur = this.products.get(id);
    if (!cur) return null;
    const next = { ...cur, ...patch, id };
    this.products.set(id, next);
    return { ...next };
  }

  async createSection(s: Section): Promise<Section> {
    this.sections.push({ ...s });
    return { ...s };
  }

  async updateSection(id: string, patch: Partial<Omit<Section, 'id'>>): Promise<Section | null> {
    const i = this.sections.findIndex((x) => x.id === id);
    if (i < 0) return null;
    this.sections[i] = { ...this.sections[i], ...patch };
    return { ...this.sections[i] };
  }

  async deleteSection(id: string): Promise<boolean> {
    const i = this.sections.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.sections.splice(i, 1);
    for (const [k, p] of this.products) if (p.sectionId === id) this.products.set(k, { ...p, sectionId: null }); // on delete set null
    return true;
  }

  async createCollection(c: Collection): Promise<Collection> {
    this.collections.push({ ...c, productIds: [...c.productIds] });
    return { ...c, productIds: [...c.productIds] };
  }

  async updateCollection(id: string, patch: Partial<Omit<Collection, 'id'>>): Promise<Collection | null> {
    const i = this.collections.findIndex((x) => x.id === id);
    if (i < 0) return null;
    this.collections[i] = { ...this.collections[i], ...patch };
    return { ...this.collections[i], productIds: [...this.collections[i].productIds] };
  }

  async deleteCollection(id: string): Promise<boolean> {
    const i = this.collections.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.collections.splice(i, 1);
    return true;
  }

  async listServices(activeOnly: boolean): Promise<Service[]> {
    return [...this.services.values()].filter((s) => !activeOnly || s.active).map((s) => ({ ...s }));
  }

  async getService(id: string): Promise<Service | null> {
    const s = this.services.get(id);
    return s ? { ...s } : null;
  }

  async createService(s: Service): Promise<Service> {
    this.services.set(s.id, { ...s });
    return { ...s };
  }

  async updateService(id: string, patch: Partial<Omit<Service, 'id'>>): Promise<Service | null> {
    const cur = this.services.get(id);
    if (!cur) return null;
    const next = { ...cur, ...patch };
    this.services.set(id, next);
    return { ...next };
  }

  async deleteService(id: string): Promise<boolean> {
    if (!this.services.has(id)) return false;
    if (this.orders.some((o) => o.serviceId === id)) throw Object.assign(new Error('orders: service in use'), { code: '23503' });
    this.services.delete(id);
    return true;
  }

  async createOrder(o: Order): Promise<void> {
    this.orders.push({ ...o });
  }

  async getOrder(id: string): Promise<Order | null> {
    const o = this.orders.find((x) => x.id === id);
    return o ? { ...o } : null;
  }

  async listOrders(authorId?: number): Promise<Order[]> {
    return this.orders
      .filter((o) => authorId === undefined || o.authorId === authorId)
      .map((o) => ({ ...o }))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 200);
  }

  async updateOrder(id: string, patch: Partial<Pick<Order, 'status' | 'result'>>): Promise<Order | null> {
    const o = this.orders.find((x) => x.id === id);
    if (!o) return null;
    Object.assign(o, patch);
    return { ...o };
  }

  async updateTariff(code: Tariff['code'], patch: Partial<Pick<Tariff, 'price' | 'days' | 'slots'>>): Promise<Tariff | null> {
    const t = this.tariffs.find((x) => x.code === code);
    if (!t) return null;
    Object.assign(t, patch);
    return { ...t };
  }

  async createPromoLink(l: PromoLink): Promise<void> {
    if (this.promoLinks.has(l.code)) throw Object.assign(new Error('promo_links: duplicate code'), { code: '23505' });
    this.promoLinks.set(l.code, { ...l });
  }

  async listPromoLinks(): Promise<PromoLink[]> {
    return [...this.promoLinks.values()].map((l) => ({ ...l })).sort((a, b) => b.createdAt - a.createdAt);
  }

  async promoLinkStats(): Promise<Record<string, PromoLinkStats>> {
    const out: Record<string, PromoLinkStats> = {};
    for (const code of this.promoLinks.keys()) {
      const ids = new Set([...this.users.values()].filter((u) => u.source === code).map((u) => u.id));
      const paid = this.payments.filter((p) => p.userId !== null && ids.has(p.userId) && p.status === 'paid');
      const purchases = paid.filter((p) => p.kind === 'purchase');
      const fromAuthors = paid.filter((p) => p.kind !== 'purchase');
      out[code] = {
        users: ids.size,
        authors: [...ids].filter((id) => this.authors.has(id)).length,
        purchases: purchases.length,
        revenuePurchases: purchases.reduce((s, p) => s + p.amount, 0),
        revenueAuthors: fromAuthors.reduce((s, p) => s + p.amount, 0),
      };
    }
    return out;
  }

  async adminStats(since: number): Promise<AdminStats> {
    const paid = this.payments.filter((p) => p.status === 'paid' && (p.paidAt ?? 0) >= since);
    const revenue: AdminStats['revenue'] = {};
    const byProduct = new Map<string, { count: number; sum: number }>();
    for (const p of paid) {
      revenue[p.kind] = (revenue[p.kind] ?? 0) + p.amount;
      if (p.kind === 'purchase') {
        const cur = byProduct.get(p.refId) ?? { count: 0, sum: 0 };
        byProduct.set(p.refId, { count: cur.count + 1, sum: cur.sum + p.amount });
      }
    }
    return {
      revenue,
      sales: [...byProduct].map(([productId, v]) => ({ productId, ...v })).sort((a, b) => b.sum - a.sum).slice(0, 50),
      newUsers: [...this.users.values()].filter((u) => u.createdAt >= since).length,
      newAuthors: [...this.authorCreatedAt.values()].filter((t) => t >= since).length,
    };
  }

  async createBroadcast(b: Broadcast): Promise<void> {
    this.broadcasts.push({ ...b });
  }

  async runningBroadcasts(limit: number): Promise<Broadcast[]> {
    return this.broadcasts.filter((b) => b.status === 'running').slice(0, limit).map((b) => ({ ...b }));
  }

  async updateBroadcast(id: string, patch: Partial<Pick<Broadcast, 'cursor' | 'status'>>): Promise<void> {
    const b = this.broadcasts.find((x) => x.id === id);
    if (b) Object.assign(b, patch);
  }

  private segmentIds(segment: Broadcast['segment']): number[] {
    const buyers = new Set(this.payments.filter((p) => p.kind === 'purchase' && p.status === 'paid').flatMap((p) => (p.userId === null ? [] : [p.userId])));
    return [...this.users.values()]
      .filter((u) => !u.botBlocked)
      .filter((u) => segment === 'all' || (segment === 'authors' ? this.authors.has(u.id) : buyers.has(u.id)))
      .map((u) => u.id)
      .sort((a, b) => a - b);
  }

  async broadcastCount(segment: Broadcast['segment']): Promise<number> {
    return this.segmentIds(segment).length;
  }

  async broadcastRecipients(segment: Broadcast['segment'], afterId: number, limit: number): Promise<number[]> {
    return this.segmentIds(segment).filter((id) => id > afterId).slice(0, limit);
  }

  // --- Крон ---

  async authorsToRemind(now: number, until: number, limit: number): Promise<AuthorRow[]> {
    return [...this.authors.values()]
      .filter((a) => {
        const u = Math.max(a.trialUntil ?? 0, a.paidUntil ?? 0);
        return u > now && u <= until && a.remindedFor !== u;
      })
      .sort((a, b) => a.userId - b.userId)
      .slice(0, limit)
      .map((a) => ({ ...a }));
  }

  async authorsToExpire(now: number, limit: number): Promise<AuthorRow[]> {
    return [...this.authors.values()]
      .filter((a) => {
        const u = Math.max(a.trialUntil ?? 0, a.paidUntil ?? 0);
        return u > 0 && u <= now && a.expiredNotifiedFor !== u;
      })
      .sort((a, b) => a.userId - b.userId)
      .slice(0, limit)
      .map((a) => ({ ...a }));
  }

  async markAuthorNotices(marks: AuthorNoticeMark[]): Promise<void> {
    for (const m of marks) {
      const a = this.authors.get(m.userId);
      if (!a) continue;
      if (m.remindedFor !== undefined) a.remindedFor = m.remindedFor;
      if (m.expiredNotifiedFor !== undefined) a.expiredNotifiedFor = m.expiredNotifiedFor;
    }
  }

  async productsPendingDiscount(now: number, limit: number): Promise<ProductRow[]> {
    return [...this.products.values()]
      .filter((p) => p.discountPending && isVisible(p, p.authorId === null ? null : (this.authors.get(p.authorId) ?? null), now))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((p) => ({ ...p, discountCursor: p.discountCursor ?? 0 }));
  }

  async setDiscountProgress(
    updates: { productId: string; cursor: number; done: boolean; expectedCursor: number; expectedPrice: number }[],
  ): Promise<void> {
    for (const u of updates) {
      const p = this.products.get(u.productId);
      if (!p || (p.discountCursor ?? 0) !== u.expectedCursor || p.price !== u.expectedPrice) continue; // CAS
      this.products.set(u.productId, u.done ? { ...p, discountPending: false, discountCursor: 0 } : { ...p, discountCursor: u.cursor });
    }
  }

  private cronLockedUntil = 0;

  async tryCronLock(now: number, ttl: number): Promise<number | null> {
    if (this.cronLockedUntil >= now) return null;
    this.cronLockedUntil = now + ttl;
    return this.cronLockedUntil;
  }

  async releaseCronLock(token: number): Promise<void> {
    if (this.cronLockedUntil === token) this.cronLockedUntil = 0;
  }

  async setBotBlockedMany(ids: number[]): Promise<void> {
    for (const id of ids) await this.setBotBlocked(id, true);
  }

  // --- Только для тестов и dev: прямое наполнение состояния (нет в интерфейсе Repo). ---

  seed(d: {
    products?: ProductRow[];
    sections?: Section[];
    collections?: Collection[];
    promotions?: Promotion[];
    payments?: Payment[];
    promoLinks?: PromoLink[];
    services?: Service[];
    orders?: Order[];
    broadcasts?: Broadcast[];
    favorites?: { userId: number; productId: string }[];
  }): void {
    for (const p of d.products ?? []) this.products.set(p.id, { ...p });
    this.sections.push(...(d.sections ?? []));
    this.collections.push(...(d.collections ?? []));
    this.promotions.push(...(d.promotions ?? []));
    for (const p of d.payments ?? []) {
      this.payments.push({ ...p });
      this.paymentCreatedAt.set(p.id, this.now());
    }
    for (const l of d.promoLinks ?? []) this.promoLinks.set(l.code, { ...l });
    for (const x of d.services ?? []) this.services.set(x.id, { ...x });
    this.orders.push(...(d.orders ?? []).map((o) => ({ ...o })));
    this.broadcasts.push(...(d.broadcasts ?? []).map((b) => ({ ...b })));
    for (const f of d.favorites ?? []) this.favorites.add(`${f.userId}:${f.productId}`);
  }

  /** Только для тестов: подменить тариф. */
  setTariff(t: Tariff): void {
    this.tariffs = this.tariffs.filter((x) => x.code !== t.code).concat({ ...t });
  }

  /** Записанные события (для проверок в тестах). */
  events(): { productId: string; userId: number; type: EventType; at: number }[] {
    return this.eventLog.map((e) => ({ ...e }));
  }
}

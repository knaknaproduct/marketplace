import { DAY, earliestSlot } from './slots';
import type { Collection, EventType, Payment, PromoLink, Promotion, Report, Section, Tariff, User } from '../shared/types';
import { matchesFilter } from './catalog-filter';
import { MAX_CATALOG_ROWS, type AuthorRow, type ProductFilter, type ProductRow, type ProductStats, type Repo } from './repo';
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
  private promoLinks = new Map<string, PromoLink>();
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

  async upsertAuthor(a: AuthorRow): Promise<void> {
    this.authors.set(a.userId, { ...a });
  }

  /** Те же 4 тарифа, что засеяны в 0001_init.sql. */
  private tariffs: Tariff[] = [
    { code: 'sub', title: 'Подписка автора', price: 500, days: 30, slots: null },
    { code: 'top', title: 'Топ раздела', price: 700, days: 7, slots: 3 },
    { code: 'banner', title: 'Баннер', price: 1500, days: 7, slots: 3 },
    { code: 'mailing', title: 'Рассылка', price: 1000, days: 0, slots: null },
  ];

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
    return this.sections.map((s) => ({ ...s }));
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

  async markPaid(id: string, prodamusId: string, now: number): Promise<Payment | null> {
    const p = this.payments.find((x) => x.id === id);
    if (!p || p.status !== 'pending') return null;
    // как unique(prodamus_id) в базе
    if (this.payments.some((x) => x.prodamusId === prodamusId)) throw Object.assign(new Error('payments: duplicate prodamus_id'), { code: '23505' });
    p.status = 'paid';
    p.prodamusId = prodamusId;
    p.paidAt = now;
    return { ...p };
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
    this.products.delete(id);
    for (const k of [...this.favorites]) if (k.endsWith(`:${id}`)) this.favorites.delete(k);
    this.eventLog = this.eventLog.filter((e) => e.productId !== id);
    this.reports = this.reports.filter((r) => r.productId !== id);
    return true;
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

  // --- Только для тестов и dev: прямое наполнение состояния (нет в интерфейсе Repo). ---

  seed(d: {
    products?: ProductRow[];
    sections?: Section[];
    collections?: Collection[];
    promotions?: Promotion[];
    payments?: Payment[];
    promoLinks?: PromoLink[];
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

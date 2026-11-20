import type { Collection, EventType, Payment, Promotion, Section, User } from '../shared/types';
import { matchesFilter } from './catalog-filter';
import { MAX_CATALOG_ROWS, type AuthorRow, type ProductFilter, type ProductRow, type Repo } from './repo';
import { isVisible } from './visibility';

/** Репозиторий в памяти для `npm run dev` и тестов. */
export class MemoryRepo implements Repo {
  private users = new Map<number, User>();
  private authors = new Map<number, AuthorRow>();
  private products = new Map<string, ProductRow>();
  private sections: Section[] = [];
  private collections: Collection[] = [];
  private promotions: Promotion[] = [];
  private favorites = new Set<string>();
  private payments: Payment[] = [];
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

  async listSections(): Promise<Section[]> {
    return this.sections.map((s) => ({ ...s }));
  }

  async listCollections(): Promise<Collection[]> {
    return this.collections.map((c) => ({ ...c, productIds: [...c.productIds] }));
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

  async paidPurchase(userId: number, productId: string): Promise<Payment | null> {
    const p = this.payments.find(
      (x) => x.userId === userId && x.kind === 'purchase' && x.refId === productId && x.status === 'paid',
    );
    return p ? { ...p } : null;
  }

  // --- Только для тестов и dev: прямое наполнение состояния (нет в интерфейсе Repo). ---

  seed(d: {
    products?: ProductRow[];
    sections?: Section[];
    collections?: Collection[];
    promotions?: Promotion[];
    payments?: Payment[];
    favorites?: { userId: number; productId: string }[];
  }): void {
    for (const p of d.products ?? []) this.products.set(p.id, { ...p });
    this.sections.push(...(d.sections ?? []));
    this.collections.push(...(d.collections ?? []));
    this.promotions.push(...(d.promotions ?? []));
    this.payments.push(...(d.payments ?? []));
    for (const f of d.favorites ?? []) this.favorites.add(`${f.userId}:${f.productId}`);
  }

  /** Записанные события (для проверок в тестах). */
  events(): { productId: string; userId: number; type: EventType; at: number }[] {
    return this.eventLog.map((e) => ({ ...e }));
  }
}

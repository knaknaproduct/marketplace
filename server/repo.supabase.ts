import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Broadcast, Collection, EventType, Format, Order, Payment, Product, PromoLink, Promotion, Report, Section, Service, Tariff, User } from '../shared/types';
import { MAX_CATALOG_ROWS, type AdminStats, type AuthorNoticeMark, type AuthorRow, type ProductFilter, type ProductRow, type ProductStats, type PromoLinkStats, type Repo } from './repo';

type UserDbRow = {
  id: number;
  name: string;
  username: string | null;
  source: string | null;
  bot_blocked: boolean;
  created_at: number;
};

type AuthorDbRow = {
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  contact_url: string;
  trial_until: number | null;
  paid_until: number | null;
  reminded_for: number | null;
  expired_notified_for: number | null;
};

const USER_COLS = 'id, name, username, source, bot_blocked, created_at';
const AUTHOR_COLS =
  'user_id, display_name, avatar_url, contact_url, trial_until, paid_until, reminded_for, expired_notified_for';

const toUser = (r: UserDbRow): User => ({
  id: r.id,
  name: r.name,
  username: r.username,
  source: r.source,
  botBlocked: r.bot_blocked,
  createdAt: r.created_at,
});

const toAuthor = (r: AuthorDbRow): AuthorRow => ({
  userId: r.user_id,
  displayName: r.display_name,
  avatarUrl: r.avatar_url,
  contactUrl: r.contact_url,
  trialUntil: r.trial_until,
  paidUntil: r.paid_until,
  remindedFor: r.reminded_for,
  expiredNotifiedFor: r.expired_notified_for,
});

const fromAuthor = (a: AuthorRow): AuthorDbRow => ({
  user_id: a.userId,
  display_name: a.displayName,
  avatar_url: a.avatarUrl,
  contact_url: a.contactUrl,
  trial_until: a.trialUntil,
  paid_until: a.paidUntil,
  reminded_for: a.remindedFor,
  expired_notified_for: a.expiredNotifiedFor,
});

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    // cause сохраняет исходную ошибку PostgREST (code '23505' = нарушение уникальности).
    throw Object.assign(new Error(res.error.message, { cause: res.error }), {
      code: (res.error as { code?: string }).code,
    });
  }
  return res.data;
}

const PAYMENT_COLS = 'id, user_id, kind, ref_id, amount, status, prodamus_id, paid_at, delivered_at';

const PROMO_COLS = 'id, product_id, type, starts_at, ends_at, payment_id';
type PromoDbRow = { id: string; product_id: string; type: Promotion['type']; starts_at: number | null; ends_at: number | null; payment_id: string | null };
const toPromotion = (r: PromoDbRow): Promotion => ({
  id: r.id, productId: r.product_id, type: r.type, startsAt: r.starts_at, endsAt: r.ends_at, paymentId: r.payment_id,
});

type PaymentDbRow = {
  id: string; user_id: number | null; kind: Payment['kind']; ref_id: string; amount: number;
  status: Payment['status']; prodamus_id: string | null; paid_at: number | null; delivered_at: number | null;
};

const toPayment = (r: PaymentDbRow): Payment => ({
  id: r.id,
  userId: r.user_id,
  kind: r.kind,
  refId: r.ref_id,
  amount: r.amount,
  status: r.status,
  prodamusId: r.prodamus_id,
  paidAt: r.paid_at,
  deliveredAt: r.delivered_at,
});

type ProductDbRow = {
  id: string;
  author_id: number | null;
  section_id: string | null;
  title: string;
  summary: string;
  description: string;
  cover_url: string | null;
  preview_urls: string[];
  price: number;
  old_price: number | null;
  format: Format;
  kind: Product['kind'];
  buy_url: string | null;
  status: Product['status'];
  file_ids: string[];
  discount_pending: boolean;
  discount_cursor?: number;
  created_at: number;
};

const toProductRow = (r: ProductDbRow): ProductRow => ({
  id: r.id,
  authorId: r.author_id,
  sectionId: r.section_id,
  title: r.title,
  summary: r.summary,
  description: r.description,
  coverUrl: r.cover_url,
  previewUrls: r.preview_urls,
  price: r.price,
  oldPrice: r.old_price,
  format: r.format,
  kind: r.kind,
  buyUrl: r.buy_url,
  status: r.status,
  fileIds: r.file_ids,
  discountPending: r.discount_pending,
  discountCursor: Number(r.discount_cursor ?? 0),
  createdAt: r.created_at,
});

const fromProductRow = (p: Partial<ProductRow>): Partial<ProductDbRow> => {
  const m: Partial<Record<keyof ProductRow, [keyof ProductDbRow, unknown]>> = {
    authorId: ['author_id', p.authorId], sectionId: ['section_id', p.sectionId], title: ['title', p.title],
    summary: ['summary', p.summary], description: ['description', p.description], coverUrl: ['cover_url', p.coverUrl],
    previewUrls: ['preview_urls', p.previewUrls], price: ['price', p.price], oldPrice: ['old_price', p.oldPrice],
    format: ['format', p.format], kind: ['kind', p.kind], buyUrl: ['buy_url', p.buyUrl], status: ['status', p.status],
    fileIds: ['file_ids', p.fileIds], discountPending: ['discount_pending', p.discountPending], discountCursor: ['discount_cursor', p.discountCursor], createdAt: ['created_at', p.createdAt],
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(p) as (keyof ProductRow)[]) {
    if (p[k] !== undefined && m[k]) out[m[k]![0]] = m[k]![1];
  }
  if (p.id !== undefined) out.id = p.id;
  return out as Partial<ProductDbRow>;
};

const IMAGE_BUCKET = 'images';

const ORDER_COLS = 'id, author_id, service_id, comment, status, result, created_at';
type OrderDbRow = { id: string; author_id: number; service_id: string; comment: string; status: Order['status']; result: string | null; created_at: number };
const toOrder = (r: OrderDbRow): Order => ({
  id: r.id, authorId: r.author_id, serviceId: r.service_id, comment: r.comment, status: r.status, result: r.result, createdAt: r.created_at,
});

const SERVICE_COLS = 'id, title, description, price, active';
const toService = (r: Service): Service => ({ id: r.id, title: r.title, description: r.description, price: Number(r.price), active: r.active });

const BROADCAST_COLS = 'id, text, segment, cursor, status';
const toBroadcast = (r: Broadcast): Broadcast => ({ id: r.id, text: r.text, segment: r.segment, cursor: Number(r.cursor), status: r.status });

const toTariff = (r: Tariff): Tariff => ({ code: r.code, title: r.title, price: Number(r.price), days: Number(r.days), slots: r.slots === null ? null : Number(r.slots) });

type CollectionDbRow = { id: string; title: string; description: string; sort: number; product_ids: string[] };
const toCollection = (r: CollectionDbRow): Collection => ({ id: r.id, title: r.title, description: r.description, sort: r.sort, productIds: r.product_ids });
const fromCollection = (c: Partial<Collection>) => ({
  ...(c.id !== undefined && { id: c.id }), ...(c.title !== undefined && { title: c.title }),
  ...(c.description !== undefined && { description: c.description }), ...(c.sort !== undefined && { sort: c.sort }),
  ...(c.productIds !== undefined && { product_ids: c.productIds }),
});

type ReportDbRow = {
  id: string;
  product_id: string;
  user_id: number;
  reason: string;
  status: Report['status'];
  created_at: number;
};

const REPORT_COLS = 'id, product_id, user_id, reason, status, created_at';

const toReport = (r: ReportDbRow): Report => ({
  id: r.id,
  productId: r.product_id,
  userId: r.user_id,
  reason: r.reason,
  status: r.status,
  createdAt: r.created_at,
});

/** `%`, `_`, `\` в LIKE-шаблоне — обычные символы, затем значение в кавычках для or-фильтра PostgREST. */
export const likeArg = (q: string): string => {
  const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  return `"${like.replace(/[\\"]/g, (c) => '\\' + c)}"`;
};

// Правило видимости товара живёт в одном месте — SQL-функции visible_products(now)
// (supabase/migrations/0003_visible_products.sql), синхронно с server/visibility.ts.
// Любой запрос «видимых товаров» обязан идти через неё.

export class SupabaseRepo implements Repo {
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  }

  async ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User> {
    // Вставка без перезаписи: существующий source и created_at остаются.
    check(
      await this.db
        .from('users')
        .upsert(
          { id: u.id, name: u.name, username: u.username, source: u.source, created_at: Math.floor(Date.now() / 1000) },
          { onConflict: 'id', ignoreDuplicates: true },
        ),
    );
    // Имя и username обновляем всегда, source не трогаем.
    const res = await this.db
      .from('users')
      .update({ name: u.name, username: u.username })
      .eq('id', u.id)
      .select(USER_COLS)
      .single();
    return toUser(check(res) as UserDbRow);
  }

  async getUser(id: number): Promise<User | null> {
    const r = check(await this.db.from('users').select(USER_COLS).eq('id', id).maybeSingle()) as UserDbRow | null;
    return r ? toUser(r) : null;
  }

  async setBotBlocked(id: number, blocked: boolean): Promise<void> {
    check(await this.db.from('users').update({ bot_blocked: blocked }).eq('id', id));
  }

  async getAuthor(userId: number): Promise<AuthorRow | null> {
    const r = check(
      await this.db.from('authors').select(AUTHOR_COLS).eq('user_id', userId).maybeSingle(),
    ) as AuthorDbRow | null;
    return r ? toAuthor(r) : null;
  }

  async getAuthors(userIds: number[]): Promise<AuthorRow[]> {
    // Порциями: длинный .in() раздувает URL запроса PostgREST сверх лимитов шлюза.
    const out: AuthorRow[] = [];
    for (let i = 0; i < userIds.length; i += 100) {
      const rows = check(await this.db.from('authors').select(AUTHOR_COLS).in('user_id', userIds.slice(i, i + 100))) as AuthorDbRow[];
      out.push(...rows.map(toAuthor));
    }
    return out;
  }

  async upsertAuthor(a: AuthorRow): Promise<void> {
    check(await this.db.from('authors').upsert(fromAuthor(a), { onConflict: 'user_id' }));
  }

  async updateAuthorProfile(userId: number, p: { displayName: string; contactUrl: string }, trialUntil: number | null): Promise<AuthorRow> {
    // Вставка «on conflict do nothing» (новый автор), затем апдейт только колонок профиля:
    // paid_until/trial_until/отметки крона, записанные параллельно, остаются как есть.
    const fresh: AuthorRow = { userId, displayName: p.displayName, avatarUrl: null, contactUrl: p.contactUrl, trialUntil, paidUntil: null, remindedFor: null, expiredNotifiedFor: null };
    check(await this.db.from('authors').upsert(fromAuthor(fresh), { onConflict: 'user_id', ignoreDuplicates: true }));
    const r = check(
      await this.db.from('authors').update({ display_name: p.displayName, contact_url: p.contactUrl }).eq('user_id', userId).select(AUTHOR_COLS).maybeSingle(),
    ) as AuthorDbRow | null;
    if (!r) throw new Error('updateAuthorProfile: автор не найден после вставки');
    return toAuthor(r);
  }

  async listTariffs(): Promise<Tariff[]> {
    const rows = check(await this.db.from('tariffs').select('code, title, price, days, slots')) as Tariff[];
    return rows.map((r) => ({ code: r.code, title: r.title, price: Number(r.price), days: Number(r.days), slots: r.slots === null ? null : Number(r.slots) }));
  }

  async getTariff(code: Tariff['code']): Promise<Tariff | null> {
    const r = check(
      await this.db.from('tariffs').select('code, title, price, days, slots').eq('code', code).maybeSingle(),
    ) as Tariff | null;
    return r ? { code: r.code, title: r.title, price: Number(r.price), days: Number(r.days), slots: r.slots === null ? null : Number(r.slots) } : null;
  }

  async extendAuthorPaid(userId: number, days: number, now: number): Promise<number | null> {
    // Атомарно в SQL (0008_extend_author_paid.sql): без чтения-изменения-записи в JS.
    const v = check(await this.db.rpc('extend_author_paid', { p_user: userId, p_days: days, p_now: now })) as number | string | null;
    return v === null ? null : Number(v);
  }

  async listVisibleProducts(f: ProductFilter, now: number): Promise<ProductRow[]> {
    let q = this.db.rpc('visible_products', { p_now: now });
    if (f.sectionId !== undefined) q = q.eq('section_id', f.sectionId);
    if (f.format !== undefined) q = q.eq('format', f.format);
    if (f.minPrice !== undefined) q = q.gte('price', f.minPrice);
    if (f.maxPrice !== undefined) q = q.lte('price', f.maxPrice);
    if (f.q) q = q.or(`title.ilike.${likeArg(f.q)},summary.ilike.${likeArg(f.q)}`);
    // Явный порядок и лимит: без них PostgREST режет выборку на 1000 строк произвольно.
    q = q.order('created_at', { ascending: false }).limit(MAX_CATALOG_ROWS);
    return (check(await q) as ProductDbRow[]).map(toProductRow);
  }

  async getProduct(id: string): Promise<ProductRow | null> {
    const r = check(await this.db.from('products').select('*').eq('id', id).maybeSingle()) as ProductDbRow | null;
    return r ? toProductRow(r) : null;
  }

  async getProducts(ids: string[]): Promise<ProductRow[]> {
    if (ids.length === 0) return [];
    const rows = check(await this.db.from('products').select('*').in('id', ids)) as ProductDbRow[];
    return rows.map(toProductRow);
  }

  async listSections(): Promise<Section[]> {
    const rows = check(await this.db.from('sections').select('id, title, emoji, sort').order('sort')) as Section[];
    return rows.map((r) => ({ id: r.id, title: r.title, emoji: r.emoji, sort: r.sort }));
  }

  async listCollections(): Promise<Collection[]> {
    const rows = check(
      await this.db.from('collections').select('id, title, description, sort, product_ids').order('sort'),
    ) as { id: string; title: string; description: string; sort: number; product_ids: string[] }[];
    return rows.map((r) => ({ id: r.id, title: r.title, description: r.description, sort: r.sort, productIds: r.product_ids }));
  }

  async getPromotion(id: string): Promise<Promotion | null> {
    const r = check(await this.db.from('promotions').select(PROMO_COLS).eq('id', id).maybeSingle()) as PromoDbRow | null;
    return r ? toPromotion(r) : null;
  }

  async createPromotion(p: Promotion): Promise<void> {
    check(await this.db.from('promotions').insert({
      id: p.id, product_id: p.productId, type: p.type, starts_at: p.startsAt, ends_at: p.endsAt, payment_id: p.paymentId,
    }));
  }

  async assignPromotionWindow(
    promotionId: string, type: Promotion['type'], sectionId: string | null, days: number, slots: number | null, now: number,
  ): Promise<{ startsAt: number; endsAt: number } | null> {
    const rows = check(
      await this.db.rpc('assign_promotion_window', {
        p_id: promotionId, p_type: type, p_section: type === 'top' ? sectionId : null, p_days: days, p_slots: slots, p_now: now,
      }),
    ) as { out_starts: number; out_ends: number }[] | null;
    return rows && rows[0] ? { startsAt: rows[0].out_starts, endsAt: rows[0].out_ends } : null;
  }

  async promotionsOverlapping(type: Promotion['type'], sectionId: string | null, from: number, to: number): Promise<Promotion[]> {
    // Один запрос: inner join на products для раздела товара (только у top).
    let q = this.db
      .from('promotions')
      .select(`${PROMO_COLS}, products!inner(section_id)`)
      .eq('type', type)
      .not('starts_at', 'is', null)
      .lt('starts_at', to)
      .gt('ends_at', from);
    if (type === 'top') q = sectionId === null ? q.is('products.section_id', null) : q.eq('products.section_id', sectionId);
    return (check(await q) as unknown as PromoDbRow[]).map(toPromotion);
  }

  async listAuthorPromotions(authorId: number): Promise<Promotion[]> {
    const rows = check(
      await this.db.from('promotions').select(`${PROMO_COLS}, products!inner(author_id)`).eq('products.author_id', authorId),
    ) as unknown as PromoDbRow[];
    return rows.map(toPromotion);
  }

  async activePromotions(now: number): Promise<Promotion[]> {
    const rows = check(
      await this.db
        .from('promotions')
        .select('id, product_id, type, starts_at, ends_at, payment_id')
        .gt('ends_at', now)
        .or(`starts_at.is.null,starts_at.lte.${now}`),
    ) as { id: string; product_id: string; type: Promotion['type']; starts_at: number | null; ends_at: number | null; payment_id: string | null }[];
    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      type: r.type,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      paymentId: r.payment_id,
    }));
  }

  async addEvent(productId: string, userId: number, type: EventType, at: number): Promise<void> {
    check(await this.db.from('events').insert({ product_id: productId, user_id: userId, type, at }));
  }

  async isFavorite(userId: number, productId: string): Promise<boolean> {
    const r = check(
      await this.db.from('favorites').select('product_id').eq('user_id', userId).eq('product_id', productId).maybeSingle(),
    );
    return r !== null;
  }

  async setFavorite(userId: number, productId: string, on: boolean): Promise<void> {
    if (on) {
      check(
        await this.db
          .from('favorites')
          .upsert({ user_id: userId, product_id: productId }, { onConflict: 'user_id,product_id', ignoreDuplicates: true }),
      );
    } else {
      check(await this.db.from('favorites').delete().eq('user_id', userId).eq('product_id', productId));
    }
  }

  async listFavorites(userId: number, now: number): Promise<ProductRow[]> {
    // SQL-функция поверх visible_products (0005): порядок — created_at избранного, лимит 1000
    // намеренный (как MAX_CATALOG_ROWS).
    const rows = check(await this.db.rpc('visible_favorites', { p_user: userId, p_now: now })) as ProductDbRow[];
    return rows.map(toProductRow);
  }

  async favoritersOf(productId: string): Promise<number[]> {
    const rows = check(await this.db.from('favorites').select('user_id').eq('product_id', productId)) as { user_id: number }[];
    return rows.map((r) => r.user_id);
  }

  async favoritersAfter(productId: string, afterUserId: number, limit: number): Promise<number[]> {
    const rows = check(
      await this.db
        .from('favorites')
        .select('user_id, users!inner(bot_blocked)')
        .eq('product_id', productId)
        .gt('user_id', afterUserId)
        .eq('users.bot_blocked', false)
        .order('user_id')
        .limit(limit),
    ) as unknown as { user_id: number }[];
    return rows.map((r) => Number(r.user_id));
  }

  async getReport(id: string): Promise<Report | null> {
    const r = check(await this.db.from('reports').select(REPORT_COLS).eq('id', id).maybeSingle()) as ReportDbRow | null;
    return r ? toReport(r) : null;
  }

  async hideOpenReports(productId: string): Promise<void> {
    check(await this.db.from('reports').update({ status: 'hidden' }).eq('product_id', productId).eq('status', 'open'));
  }

  async addReport(r: { productId: string; userId: number; reason: string; at: number }): Promise<Report> {
    const row = check(
      await this.db
        .from('reports')
        .insert({ product_id: r.productId, user_id: r.userId, reason: r.reason, created_at: r.at })
        .select(REPORT_COLS)
        .single(),
    ) as ReportDbRow;
    return toReport(row);
  }

  async listReports(status: Report['status']): Promise<Report[]> {
    const rows = check(
      await this.db.from('reports').select(REPORT_COLS).eq('status', status).order('created_at', { ascending: false }),
    ) as ReportDbRow[];
    return rows.map(toReport);
  }

  async setReportStatus(id: string, status: Report['status']): Promise<void> {
    check(await this.db.from('reports').update({ status }).eq('id', id));
  }

  async paidPurchase(userId: number, productId: string): Promise<Payment | null> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .eq('user_id', userId)
        .eq('kind', 'purchase')
        .eq('ref_id', productId)
        .eq('status', 'paid')
        .limit(1),
    ) as PaymentDbRow[];
    return rows[0] ? toPayment(rows[0]) : null;
  }

  async pendingPurchase(userId: number, productId: string, since: number): Promise<Payment | null> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .eq('user_id', userId)
        .eq('kind', 'purchase')
        .eq('ref_id', productId)
        .eq('status', 'pending')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1),
    ) as PaymentDbRow[];
    return rows[0] ? toPayment(rows[0]) : null;
  }

  async listPurchases(userId: number): Promise<Payment[]> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .eq('user_id', userId)
        .eq('kind', 'purchase')
        .eq('status', 'paid')
        .order('paid_at', { ascending: false })
        .limit(200),
    ) as PaymentDbRow[];
    return rows.map(toPayment);
  }

  async undeliveredPurchases(userId: number): Promise<Payment[]> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .eq('user_id', userId)
        .eq('kind', 'purchase')
        .eq('status', 'paid')
        .is('delivered_at', null)
        .order('paid_at', { ascending: true }),
    ) as PaymentDbRow[];
    return rows.map(toPayment);
  }

  async getPaymentCreatedAt(id: string): Promise<number | null> {
    const r = check(await this.db.from('payments').select('created_at').eq('id', id).maybeSingle()) as { created_at: number } | null;
    return r ? Number(r.created_at) : null;
  }

  async setDelivered(paymentId: string, at: number): Promise<void> {
    check(await this.db.from('payments').update({ delivered_at: at }).eq('id', paymentId));
  }

  async createPayment(p: Payment): Promise<void> {
    check(
      await this.db.from('payments').insert({
        id: p.id,
        user_id: p.userId,
        kind: p.kind,
        ref_id: p.refId,
        amount: p.amount,
        status: p.status,
        prodamus_id: p.prodamusId,
        paid_at: p.paidAt,
        delivered_at: p.deliveredAt,
      }),
    );
  }

  async getPayment(id: string): Promise<Payment | null> {
    const r = check(await this.db.from('payments').select(PAYMENT_COLS).eq('id', id).maybeSingle()) as PaymentDbRow | null;
    return r ? toPayment(r) : null;
  }

  /** Один UPDATE … WHERE status='pending' — гонка двух вебхуков даёт строку ровно одному. */
  async markPaid(id: string, prodamusId: string, now: number, emailHash?: string | null): Promise<Payment | null> {
    const rows = check(
      await this.db
        .from('payments')
        .update({ status: 'paid', prodamus_id: prodamusId, paid_at: now, ...(emailHash ? { email_hash: emailHash } : {}) })
        .eq('id', id)
        .eq('status', 'pending')
        .select(PAYMENT_COLS),
    ) as PaymentDbRow[];
    return rows[0] ? toPayment(rows[0]) : null;
  }

  /** Один UPDATE … WHERE user_id IS NULL — из двух одновременных привязок строку получает одна. */
  async claimPayment(id: string, userId: number): Promise<{ result: 'claimed' | 'own' | 'taken'; payment: Payment } | null> {
    const rows = check(
      await this.db.from('payments').update({ user_id: userId }).eq('id', id).is('user_id', null).select(PAYMENT_COLS),
    ) as PaymentDbRow[];
    if (rows[0]) return { result: 'claimed', payment: toPayment(rows[0]) };
    const cur = await this.getPayment(id);
    if (!cur) return null;
    return { result: cur.userId === userId ? 'own' : 'taken', payment: cur };
  }

  async reassignPayment(id: string, userId: number): Promise<Payment | null> {
    const rows = check(
      await this.db.from('payments').update({ user_id: userId, delivered_at: null }).eq('id', id).select(PAYMENT_COLS),
    ) as PaymentDbRow[];
    return rows[0] ? toPayment(rows[0]) : null;
  }

  async paymentsByEmail(emailHash: string): Promise<Payment[]> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .eq('email_hash', emailHash)
        .eq('kind', 'purchase')
        .eq('status', 'paid')
        .order('paid_at', { ascending: false })
        .limit(20),
    ) as PaymentDbRow[];
    return rows.map(toPayment);
  }

  async unclaimedPayments(paidBefore: number): Promise<Payment[]> {
    const rows = check(
      await this.db
        .from('payments')
        .select(PAYMENT_COLS)
        .is('user_id', null)
        .eq('status', 'paid')
        .lte('paid_at', paidBefore)
        .order('paid_at', { ascending: true })
        .limit(100),
    ) as PaymentDbRow[];
    return rows.map(toPayment);
  }

  async getSiteLinks(): Promise<boolean> {
    const r = check(await this.db.from('settings').select('value').eq('key', 'site_links').maybeSingle()) as { value: unknown } | null;
    return r === null ? true : r.value !== false; // нет строки — включено, как по умолчанию в миграции
  }

  async setSiteLinks(on: boolean): Promise<void> {
    check(await this.db.from('settings').upsert({ key: 'site_links', value: on }));
  }

  async hitRate(key: string, windowSec: number, max: number, now: number): Promise<boolean> {
    return check(await this.db.rpc('hit_rate', { p_key: key, p_window: windowSec, p_max: max, p_now: now })) as boolean;
  }

  async getPromoLink(code: string): Promise<PromoLink | null> {
    const r = check(
      await this.db.from('promo_links').select('code, label, trial_days, created_at').eq('code', code).maybeSingle(),
    ) as { code: string; label: string; trial_days: number; created_at: number } | null;
    return r ? { code: r.code, label: r.label, trialDays: r.trial_days, createdAt: r.created_at } : null;
  }

  async createProduct(row: ProductRow): Promise<ProductRow> {
    const r = check(await this.db.from('products').insert(fromProductRow(row)).select('*').single()) as ProductDbRow;
    return toProductRow(r);
  }

  async updateProduct(authorId: number | null, id: string, patch: Partial<ProductRow>): Promise<ProductRow | null> {
    const q = this.db.from('products').update(fromProductRow({ ...patch, id: undefined })).eq('id', id).neq('status', 'blocked');
    const r = check(
      await (authorId === null ? q.is('author_id', null) : q.eq('author_id', authorId)).select('*').maybeSingle(),
    ) as ProductDbRow | null;
    return r ? toProductRow(r) : null;
  }

  async deleteProduct(authorId: number | null, id: string): Promise<boolean> {
    const q = this.db.from('products').delete().eq('id', id);
    const rows = check(await (authorId === null ? q.is('author_id', null) : q.eq('author_id', authorId)).select('id')) as { id: string }[];
    return rows.length > 0;
  }

  async listOwnProducts(): Promise<ProductRow[]> {
    const rows = check(
      await this.db.from('products').select('*').is('author_id', null).eq('kind', 'own').order('created_at', { ascending: false }).limit(MAX_CATALOG_ROWS),
    ) as ProductDbRow[];
    return rows.map(toProductRow);
  }

  async listAuthorProducts(authorId: number): Promise<ProductRow[]> {
    const rows = check(
      await this.db.from('products').select('*').eq('author_id', authorId).order('created_at', { ascending: false }).limit(MAX_CATALOG_ROWS),
    ) as ProductDbRow[];
    return rows.map(toProductRow);
  }

  async hasPromotions(productId: string): Promise<boolean> {
    const rows = check(await this.db.from('promotions').select('id').eq('product_id', productId).limit(1)) as { id: string }[];
    return rows.length > 0;
  }

  async stats(authorId: number, since: number): Promise<ProductStats[]> {
    // Агрегация в SQL (0006_author_stats.sql), а не выборка всех событий в JS.
    const rows = check(await this.db.rpc('author_stats', { p_author: authorId, p_since: since })) as {
      product_id: string; views: number; buy_clicks: number; favorites: number; shares: number;
    }[];
    return rows.map((r) => ({
      productId: r.product_id, views: Number(r.views), buyClicks: Number(r.buy_clicks),
      favorites: Number(r.favorites), shares: Number(r.shares),
    }));
  }

  // --- Админка ---

  async adminUpdateProduct(id: string, patch: Partial<ProductRow>): Promise<ProductRow | null> {
    const r = check(
      await this.db.from('products').update(fromProductRow({ ...patch, id: undefined })).eq('id', id).select('*').maybeSingle(),
    ) as ProductDbRow | null;
    return r ? toProductRow(r) : null;
  }

  async createSection(s: Section): Promise<Section> {
    return check(await this.db.from('sections').insert(s).select('id, title, emoji, sort').single()) as Section;
  }

  async updateSection(id: string, patch: Partial<Omit<Section, 'id'>>): Promise<Section | null> {
    return check(await this.db.from('sections').update(patch).eq('id', id).select('id, title, emoji, sort').maybeSingle()) as Section | null;
  }

  async deleteSection(id: string): Promise<boolean> {
    return (check(await this.db.from('sections').delete().eq('id', id).select('id')) as { id: string }[]).length > 0;
  }

  async createCollection(c: Collection): Promise<Collection> {
    return toCollection(check(await this.db.from('collections').insert(fromCollection(c)).select('*').single()) as CollectionDbRow);
  }

  async updateCollection(id: string, patch: Partial<Omit<Collection, 'id'>>): Promise<Collection | null> {
    const r = check(await this.db.from('collections').update(fromCollection(patch)).eq('id', id).select('*').maybeSingle()) as CollectionDbRow | null;
    return r ? toCollection(r) : null;
  }

  async deleteCollection(id: string): Promise<boolean> {
    return (check(await this.db.from('collections').delete().eq('id', id).select('id')) as { id: string }[]).length > 0;
  }

  async listServices(activeOnly: boolean): Promise<Service[]> {
    let q = this.db.from('services').select(SERVICE_COLS).order('title');
    if (activeOnly) q = q.eq('active', true);
    return (check(await q) as Service[]).map(toService);
  }

  async getService(id: string): Promise<Service | null> {
    const r = check(await this.db.from('services').select(SERVICE_COLS).eq('id', id).maybeSingle()) as Service | null;
    return r ? toService(r) : null;
  }

  async createService(s: Service): Promise<Service> {
    return toService(check(await this.db.from('services').insert(s).select(SERVICE_COLS).single()) as Service);
  }

  async updateService(id: string, patch: Partial<Omit<Service, 'id'>>): Promise<Service | null> {
    const r = check(await this.db.from('services').update(patch).eq('id', id).select(SERVICE_COLS).maybeSingle()) as Service | null;
    return r ? toService(r) : null;
  }

  async deleteService(id: string): Promise<boolean> {
    // FK orders.service_id без каскада: при заказах придёт 23503 (check пробрасывает code).
    return (check(await this.db.from('services').delete().eq('id', id).select('id')) as { id: string }[]).length > 0;
  }

  async createOrder(o: Order): Promise<void> {
    check(await this.db.from('orders').insert({
      id: o.id, author_id: o.authorId, service_id: o.serviceId, comment: o.comment, status: o.status, result: o.result, created_at: o.createdAt,
    }));
  }

  async getOrder(id: string): Promise<Order | null> {
    const r = check(await this.db.from('orders').select(ORDER_COLS).eq('id', id).maybeSingle()) as OrderDbRow | null;
    return r ? toOrder(r) : null;
  }

  async listOrders(authorId?: number): Promise<Order[]> {
    let q = this.db.from('orders').select(ORDER_COLS).order('created_at', { ascending: false }).limit(200);
    if (authorId !== undefined) q = q.eq('author_id', authorId);
    return (check(await q) as OrderDbRow[]).map(toOrder);
  }

  async updateOrder(id: string, patch: Partial<Pick<Order, 'status' | 'result'>>): Promise<Order | null> {
    const r = check(await this.db.from('orders').update(patch).eq('id', id).select(ORDER_COLS).maybeSingle()) as OrderDbRow | null;
    return r ? toOrder(r) : null;
  }

  async updateTariff(code: Tariff['code'], patch: Partial<Pick<Tariff, 'price' | 'days' | 'slots'>>): Promise<Tariff | null> {
    const r = check(
      await this.db.from('tariffs').update(patch).eq('code', code).select('code, title, price, days, slots').maybeSingle(),
    ) as Tariff | null;
    return r ? toTariff(r) : null;
  }

  async createPromoLink(l: PromoLink): Promise<void> {
    check(await this.db.from('promo_links').insert({ code: l.code, label: l.label, trial_days: l.trialDays, created_at: l.createdAt }));
  }

  async listPromoLinks(): Promise<PromoLink[]> {
    const rows = check(
      await this.db.from('promo_links').select('code, label, trial_days, created_at').order('created_at', { ascending: false }),
    ) as { code: string; label: string; trial_days: number; created_at: number }[];
    return rows.map((r) => ({ code: r.code, label: r.label, trialDays: r.trial_days, createdAt: r.created_at }));
  }

  async promoLinkStats(): Promise<Record<string, PromoLinkStats>> {
    const rows = check(await this.db.rpc('promo_link_stats')) as {
      code: string; users: number | string; authors: number | string; purchases: number | string;
      revenue_purchases: number | string; revenue_authors: number | string;
    }[];
    return Object.fromEntries(
      rows.map((r) => [r.code, { users: Number(r.users), authors: Number(r.authors), purchases: Number(r.purchases),
        revenuePurchases: Number(r.revenue_purchases), revenueAuthors: Number(r.revenue_authors) }]),
    );
  }

  async adminStats(since: number): Promise<AdminStats> {
    const r = check(await this.db.rpc('admin_summary', { p_since: since })) as {
      revenue: Record<string, number | string>;
      sales: { product_id: string; count: number | string; sum: number | string }[];
      new_users: number | string;
      new_authors: number | string;
    };
    return {
      revenue: Object.fromEntries(Object.entries(r.revenue).map(([k, v]) => [k, Number(v)])),
      sales: r.sales.map((x) => ({ productId: x.product_id, count: Number(x.count), sum: Number(x.sum) })),
      newUsers: Number(r.new_users),
      newAuthors: Number(r.new_authors),
    };
  }

  async createBroadcast(b: Broadcast): Promise<void> {
    check(await this.db.from('broadcasts').insert({ id: b.id, text: b.text, segment: b.segment, cursor: b.cursor, status: b.status }));
  }

  async runningBroadcasts(limit: number): Promise<Broadcast[]> {
    const rows = check(await this.db.from('broadcasts').select(BROADCAST_COLS).eq('status', 'running').limit(limit)) as Broadcast[];
    return rows.map(toBroadcast);
  }

  async updateBroadcast(id: string, patch: Partial<Pick<Broadcast, 'cursor' | 'status'>>): Promise<void> {
    check(await this.db.from('broadcasts').update(patch).eq('id', id));
  }

  async broadcastCount(segment: Broadcast['segment']): Promise<number> {
    return Number(check(await this.db.rpc('broadcast_count', { p_segment: segment })));
  }

  async broadcastRecipients(segment: Broadcast['segment'], afterId: number, limit: number): Promise<number[]> {
    const rows = check(await this.db.rpc('broadcast_recipients', { p_segment: segment, p_after: afterId, p_limit: limit })) as { user_id: number }[];
    return rows.map((r) => Number(r.user_id));
  }

  // --- Крон ---

  async authorsToRemind(now: number, until: number, limit: number): Promise<AuthorRow[]> {
    return (check(await this.db.rpc('authors_to_remind', { p_now: now, p_until: until, p_limit: limit })) as AuthorDbRow[]).map(toAuthor);
  }

  async authorsToExpire(now: number, limit: number): Promise<AuthorRow[]> {
    return (check(await this.db.rpc('authors_to_expire', { p_now: now, p_limit: limit })) as AuthorDbRow[]).map(toAuthor);
  }

  async markAuthorNotices(marks: AuthorNoticeMark[]): Promise<void> {
    if (marks.length === 0) return;
    check(await this.db.rpc('mark_author_notices', {
      p_marks: marks.map((m) => ({ user_id: m.userId, reminded_for: m.remindedFor ?? null, expired_notified_for: m.expiredNotifiedFor ?? null })),
    }));
  }

  async productsPendingDiscount(now: number, limit: number): Promise<ProductRow[]> {
    const rows = check(
      await this.db.rpc('visible_products', { p_now: now }).eq('discount_pending', true).order('created_at').limit(limit),
    ) as ProductDbRow[];
    return rows.map(toProductRow);
  }

  async setDiscountProgress(
    updates: { productId: string; cursor: number; done: boolean; expectedCursor: number; expectedPrice: number }[],
  ): Promise<void> {
    if (updates.length === 0) return;
    check(await this.db.rpc('set_discount_progress', {
      p_updates: updates.map((u) => ({
        product_id: u.productId, cursor: u.cursor, done: u.done, expected_cursor: u.expectedCursor, expected_price: u.expectedPrice,
      })),
    }));
  }

  async tryCronLock(now: number, ttl: number): Promise<number | null> {
    const v = check(await this.db.rpc('try_cron_lock', { p_now: now, p_ttl: ttl })) as number | string | null;
    return v === null ? null : Number(v);
  }

  async releaseCronLock(token: number): Promise<void> {
    check(await this.db.from('cron_lock').update({ locked_until: 0 }).eq('id', 1).eq('locked_until', token));
  }

  async setBotBlockedMany(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    check(await this.db.from('users').update({ bot_blocked: true }).in('id', ids));
  }

  async putImage(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { error } = await this.db.storage.from(IMAGE_BUCKET).upload(path, bytes, { contentType, upsert: false });
    if (error) throw new Error(error.message, { cause: error });
  }

  async getImage(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const { data, error } = await this.db.storage.from(IMAGE_BUCKET).download(path);
    if (error) {
      const e = error as { status?: number; statusCode?: string | number; message: string };
      // Нет объекта: storage отвечает 404 (в старых версиях — 400 «Object not found»).
      if (!/bucket/i.test(e.message) && (Number(e.statusCode ?? e.status) === 404 || /object not found/i.test(e.message))) return null;
      throw new Error(e.message, { cause: error });
    }
    return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type };
  }
}

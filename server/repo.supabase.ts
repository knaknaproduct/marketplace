import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Collection, EventType, Format, Payment, Product, PromoLink, Promotion, Report, Section, Tariff, User } from '../shared/types';
import { MAX_CATALOG_ROWS, type AuthorRow, type ProductFilter, type ProductRow, type ProductStats, type Repo } from './repo';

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
  id: string; user_id: number; kind: Payment['kind']; ref_id: string; amount: number;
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
  createdAt: r.created_at,
});

const fromProductRow = (p: Partial<ProductRow>): Partial<ProductDbRow> => {
  const m: Partial<Record<keyof ProductRow, [keyof ProductDbRow, unknown]>> = {
    authorId: ['author_id', p.authorId], sectionId: ['section_id', p.sectionId], title: ['title', p.title],
    summary: ['summary', p.summary], description: ['description', p.description], coverUrl: ['cover_url', p.coverUrl],
    previewUrls: ['preview_urls', p.previewUrls], price: ['price', p.price], oldPrice: ['old_price', p.oldPrice],
    format: ['format', p.format], kind: ['kind', p.kind], buyUrl: ['buy_url', p.buyUrl], status: ['status', p.status],
    fileIds: ['file_ids', p.fileIds], discountPending: ['discount_pending', p.discountPending], createdAt: ['created_at', p.createdAt],
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(p) as (keyof ProductRow)[]) {
    if (p[k] !== undefined && m[k]) out[m[k]![0]] = m[k]![1];
  }
  if (p.id !== undefined) out.id = p.id;
  return out as Partial<ProductDbRow>;
};

const IMAGE_BUCKET = 'images';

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

  async upsertAuthor(a: AuthorRow): Promise<void> {
    check(await this.db.from('authors').upsert(fromAuthor(a), { onConflict: 'user_id' }));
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
  async markPaid(id: string, prodamusId: string, now: number): Promise<Payment | null> {
    const rows = check(
      await this.db
        .from('payments')
        .update({ status: 'paid', prodamus_id: prodamusId, paid_at: now })
        .eq('id', id)
        .eq('status', 'pending')
        .select(PAYMENT_COLS),
    ) as PaymentDbRow[];
    return rows[0] ? toPayment(rows[0]) : null;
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

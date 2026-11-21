import type { AuthorProfile, Collection, EventType, Format, Payment, Product, PromoLink, Promotion, Report, Section, Tariff, User } from '../shared/types';

/** Серверная строка автора: добавляет служебные курсоры напоминаний. */
export type AuthorRow = AuthorProfile & { remindedFor: number | null; expiredNotifiedFor: number | null };

/** Серверная строка товара: поля, которые клиенту не отдаются. */
export type ProductRow = Product & { fileIds: string[]; discountPending: boolean };

/** Фильтры каталога; видимость (опубликован + активный автор) применяется всегда. */
export type ProductFilter = { sectionId?: string; q?: string; format?: Format; minPrice?: number; maxPrice?: number };

/**
 * Потолок строк, которые listVisibleProducts отдаёт за раз (совпадает с лимитом PostgREST по умолчанию).
 * При превышении побеждают самые новые товары; при росте каталога перенести сортировку и пейджинг в SQL.
 */
export const MAX_CATALOG_ROWS = 1000;

/** Статистика одного товара за период. */
export type ProductStats = { productId: string; views: number; buyClicks: number; favorites: number; shares: number };


export interface Repo {
  /** Создаёт пользователя или обновляет name/username; существующему `source` не меняет. */
  ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User>;
  getUser(id: number): Promise<User | null>;
  setBotBlocked(id: number, blocked: boolean): Promise<void>;
  getAuthor(userId: number): Promise<AuthorRow | null>;
  upsertAuthor(a: AuthorRow): Promise<void>;
  /** Тариф по коду; null, если строки нет. */
  getTariff(code: Tariff['code']): Promise<Tariff | null>;
  /**
   * Атомарно: paid_until = max(now, paid_until, trial_until) + days*86400; возвращает новое значение.
   * null — автора нет. Не через upsertAuthor: целиковая запись теряет параллельные изменения.
   */
  extendAuthorPaid(userId: number, days: number, now: number): Promise<number | null>;

  /** Только видимые товары (см. visibility.ts), порядок не определён — сортирует вызывающий. */
  listVisibleProducts(f: ProductFilter, now: number): Promise<ProductRow[]>;
  /** Товары по id независимо от видимости (одним запросом); отсутствующие пропускаются. */
  getProducts(ids: string[]): Promise<ProductRow[]>;
  /** Товар независимо от видимости. */
  getProduct(id: string): Promise<ProductRow | null>;
  listSections(): Promise<Section[]>;
  listCollections(): Promise<Collection[]>;
  /** Промо по id; null, если нет. */
  getPromotion(id: string): Promise<Promotion | null>;
  /** Новое продвижение (при оплате ещё без окна). */
  createPromotion(p: Promotion): Promise<void>;
  /**
   * Атомарно выдаёт продвижению окно: ближайшее t ≥ now, где в [t, t+days) занято < slots (slots=null — сразу now);
   * для top занятость считается в разделе sectionId. Записывает окно и возвращает его.
   * null — окно уже было (идемпотентность). Бросает, если мест нет вовсе (slots < 1) или промо не найдено.
   */
  assignPromotionWindow(promotionId: string, type: Promotion['type'], sectionId: string | null, days: number, slots: number | null, now: number): Promise<{ startsAt: number; endsAt: number } | null>;
  /**
   * Продвижения типа type с окном, пересекающим [from, to): startsAt < to и endsAt > from; без окна не входят.
   * top — только товары раздела sectionId (null — товары без раздела), остальные типы — все.
   */
  promotionsOverlapping(type: Promotion['type'], sectionId: string | null, from: number, to: number): Promise<Promotion[]>;
  /** Продвижения товаров автора (с окнами и без), новые первыми не гарантируются — сортирует вызывающий. */
  listAuthorPromotions(authorId: number): Promise<Promotion[]>;
  /** Промо с началом ≤ now < конец (startsAt null — с самого начала). */
  activePromotions(now: number): Promise<Promotion[]>;
  addEvent(productId: string, userId: number, type: EventType, at: number): Promise<void>;
  isFavorite(userId: number, productId: string): Promise<boolean>;
  /** Идемпотентно: повторное включение не меняет позицию в списке, выключение несуществующего — no-op. */
  setFavorite(userId: number, productId: string, on: boolean): Promise<void>;
  /** Видимые товары из избранного пользователя, недавно добавленные — первыми. */
  listFavorites(userId: number, now: number): Promise<ProductRow[]>;
  /** Кто добавил товар в избранное (для уведомлений о скидке). */
  favoritersOf(productId: string): Promise<number[]>;
  addReport(r: { productId: string; userId: number; reason: string; at: number }): Promise<Report>;
  /** Жалобы с данным статусом, новые первыми. */
  listReports(status: Report['status']): Promise<Report[]>;
  setReportStatus(id: string, status: Report['status']): Promise<void>;
  /** Оплаченная покупка товара (kind='purchase', refId=productId, status='paid'). */
  paidPurchase(userId: number, productId: string): Promise<Payment | null>;

  /** Свежий неоплаченный платёж за товар (создан не раньше since), новейший; null — нет. */
  pendingPurchase(userId: number, productId: string, since: number): Promise<Payment | null>;
  /** Оплаченные покупки пользователя (kind='purchase'), новые первыми, не больше 200. */
  listPurchases(userId: number): Promise<Payment[]>;
  /** Оплаченные покупки, файлы по которым ещё не доставлены (delivered_at null), старые первыми. */
  undeliveredPurchases(userId: number): Promise<Payment[]>;
  setDelivered(paymentId: string, at: number): Promise<void>;

  /** Новый платёж (обычно pending). */
  createPayment(p: Payment): Promise<void>;
  getPayment(id: string): Promise<Payment | null>;
  /** Атомарно pending → paid (prodamus_id, paid_at); null, если платежа нет или он уже не pending. */
  markPaid(id: string, prodamusId: string, now: number): Promise<Payment | null>;

  // --- Кабинет автора ---
  getPromoLink(code: string): Promise<PromoLink | null>;
  createProduct(row: ProductRow): Promise<ProductRow>;
  /** Меняет товар, только если он принадлежит authorId (null — товар владельца) и не заблокирован; иначе null. */
  updateProduct(authorId: number | null, id: string, patch: Partial<ProductRow>): Promise<ProductRow | null>;
  /** true, если товар был его и удалён. Каскадом уходят избранное, события и жалобы. */
  deleteProduct(authorId: number | null, id: string): Promise<boolean>;
  /** Все товары автора во всех статусах, новые первыми. */
  listAuthorProducts(authorId: number): Promise<ProductRow[]>;
  /** Есть ли у товара строки promotions (FK restrict не даёт его удалить). */
  hasPromotions(productId: string): Promise<boolean>;
  /** Событий с at >= since по каждому товару автора (нули включены). */
  stats(authorId: number, since: number): Promise<ProductStats[]>;
  putImage(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getImage(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

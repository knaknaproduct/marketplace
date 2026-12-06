import type { AuthorProfile, Broadcast, Collection, EventType, Format, Order, Payment, Product, PromoLink, Promotion, Report, Section, Service, Tariff, User } from '../shared/types';

/** Серверная строка автора: добавляет служебные курсоры напоминаний. */
export type AuthorRow = AuthorProfile & { remindedFor: number | null; expiredNotifiedFor: number | null };

/** Серверная строка товара: поля, которые клиенту не отдаются. */
export type ProductRow = Product & {
  fileIds: string[];
  discountPending: boolean;
  /** Последний user_id избранного, которому уже ушло сообщение о скидке (0 — никому). */
  discountCursor: number;
};

/** Сегменты рассылки: все, авторы, покупатели (хотя бы одна оплаченная покупка). */
export const BROADCAST_SEGMENTS: Broadcast['segment'][] = ['all', 'authors', 'buyers'];

/** Счётчики промо-ссылки по users.source. revenuePurchases — оплаченные покупки (kind='purchase'); revenueAuthors — оплаченные subscription/promotion/service. */
export type PromoLinkStats = { users: number; authors: number; purchases: number; revenuePurchases: number; revenueAuthors: number };

/** Агрегаты админ-сводки за период (считаются в БД, без выборки строк): выручка по видам, продажи по товарам. */
export type AdminStats = {
  revenue: Partial<Record<Payment['kind'], number>>;
  /** Оплаченные покупки по товарам (refId), сумма по убыванию, не больше 50. */
  sales: { productId: string; count: number; sum: number }[];
  newUsers: number;
  newAuthors: number;
};

/** Отметка уведомления автору: пишутся только присланные поля. */
export type AuthorNoticeMark = { userId: number; remindedFor?: number; expiredNotifiedFor?: number };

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
  /** Авторы по id одним запросом; отсутствующих пропускает. */
  getAuthors(userIds: number[]): Promise<AuthorRow[]>;
  upsertAuthor(a: AuthorRow): Promise<void>;
  /**
   * Сохранение профиля автора: у существующего меняет ТОЛЬКО display_name/contact_url (оплата, триал и
   * отметки крона, записанные параллельно вебхуком или кроном, не трогаются); нового создаёт с trialUntil
   * (при гонке вставка не перезаписывает чужую строку). Возвращает итоговую строку.
   */
  updateAuthorProfile(userId: number, p: { displayName: string; contactUrl: string }, trialUntil: number | null): Promise<AuthorRow>;
  /** Тариф по коду; null, если строки нет. */
  getTariff(code: Tariff['code']): Promise<Tariff | null>;
  listTariffs(): Promise<Tariff[]>;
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
  /** Кто добавил товар в избранное. Для уведомлений используйте favoritersAfter (с пагинацией). */
  favoritersOf(productId: string): Promise<number[]>;
  /** До limit пользователей, добавивших товар в избранное, с user_id > afterUserId, по возрастанию user_id; без botBlocked. */
  favoritersAfter(productId: string, afterUserId: number, limit: number): Promise<number[]>;
  addReport(r: { productId: string; userId: number; reason: string; at: number }): Promise<Report>;
  /** Жалобы с данным статусом, новые первыми. */
  listReports(status: Report['status']): Promise<Report[]>;
  getReport(id: string): Promise<Report | null>;
  setReportStatus(id: string, status: Report['status']): Promise<void>;
  /** Все открытые жалобы на товар → hidden. */
  hideOpenReports(productId: string): Promise<void>;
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
  /** Когда создан платёж (секунды, created_at); null — платежа нет. Нужен, чтобы отличить «ещё ждём» от «зависла». */
  getPaymentCreatedAt(id: string): Promise<number | null>;
  /** Атомарно pending → paid (prodamus_id, paid_at, отпечаток почты, если есть); null, если платежа нет или он уже не pending. */
  markPaid(id: string, prodamusId: string, now: number, emailHash?: string | null): Promise<Payment | null>;
  /** Атомарно: user_id ставится, только если он null. null — платежа нет. */
  claimPayment(id: string, userId: number): Promise<{ result: 'claimed' | 'own' | 'taken'; payment: Payment } | null>;
  /** Принудительная перепривязка админом; delivered_at сбрасывается. */
  reassignPayment(id: string, userId: number): Promise<Payment | null>;
  /** Оплаченные покупки по отпечатку почты, новые первыми, не больше 20. */
  paymentsByEmail(emailHash: string): Promise<Payment[]>;
  /** Оплачены не позже paidBefore и без пользователя, старые первыми, не больше 100. */
  unclaimedPayments(paidBefore: number): Promise<Payment[]>;
  /** Включены ли ссылки на сайт (settings.site_links). */
  getSiteLinks(): Promise<boolean>;
  setSiteLinks(on: boolean): Promise<void>;
  /** true — можно; считает попытку. Окно фиксированное, начинается с первой попытки. */
  hitRate(key: string, windowSec: number, max: number, now: number): Promise<boolean>;

  // --- Кабинет автора ---
  getPromoLink(code: string): Promise<PromoLink | null>;
  createProduct(row: ProductRow): Promise<ProductRow>;
  /** Меняет товар, только если он принадлежит authorId (null — товар владельца) и не заблокирован; иначе null. */
  updateProduct(authorId: number | null, id: string, patch: Partial<ProductRow>): Promise<ProductRow | null>;
  /** true, если товар был его и удалён. Каскадом уходят избранное, события и жалобы. */
  deleteProduct(authorId: number | null, id: string): Promise<boolean>;
  /** Все товары автора во всех статусах, новые первыми. */
  listAuthorProducts(authorId: number): Promise<ProductRow[]>;
  /** Свои товары площадки (kind='own', без автора) любого статуса, новые первыми. */
  listOwnProducts(): Promise<ProductRow[]>;
  /** Есть ли у товара строки promotions (FK restrict не даёт его удалить). */
  hasPromotions(productId: string): Promise<boolean>;
  /** Событий с at >= since по каждому товару автора (нули включены). */
  stats(authorId: number, since: number): Promise<ProductStats[]>;
  putImage(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getImage(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;

  // --- Админка ---
  /** Меняет товар независимо от автора и статуса (в т.ч. blocked); null — товара нет. */
  adminUpdateProduct(id: string, patch: Partial<ProductRow>): Promise<ProductRow | null>;

  createSection(s: Section): Promise<Section>;
  updateSection(id: string, patch: Partial<Omit<Section, 'id'>>): Promise<Section | null>;
  deleteSection(id: string): Promise<boolean>;
  createCollection(c: Collection): Promise<Collection>;
  updateCollection(id: string, patch: Partial<Omit<Collection, 'id'>>): Promise<Collection | null>;
  deleteCollection(id: string): Promise<boolean>;

  /** Все услуги или только активные. */
  listServices(activeOnly: boolean): Promise<Service[]>;
  getService(id: string): Promise<Service | null>;
  createService(s: Service): Promise<Service>;
  updateService(id: string, patch: Partial<Omit<Service, 'id'>>): Promise<Service | null>;
  /** Бросает ошибку с code '23503', если на услугу есть заказы. */
  deleteService(id: string): Promise<boolean>;

  createOrder(o: Order): Promise<void>;
  getOrder(id: string): Promise<Order | null>;
  /** Заказы автора (authorId) или все (undefined), новые первыми, не больше 200. */
  listOrders(authorId?: number): Promise<Order[]>;
  updateOrder(id: string, patch: Partial<Pick<Order, 'status' | 'result'>>): Promise<Order | null>;

  updateTariff(code: Tariff['code'], patch: Partial<Pick<Tariff, 'price' | 'days' | 'slots'>>): Promise<Tariff | null>;

  /** Бросает ошибку с code '23505' при дубле кода. */
  createPromoLink(l: PromoLink): Promise<void>;
  listPromoLinks(): Promise<PromoLink[]>;
  /** Счётчики по каждому коду (один запрос). */
  promoLinkStats(): Promise<Record<string, PromoLinkStats>>;

  adminStats(since: number): Promise<AdminStats>;

  createBroadcast(b: Broadcast): Promise<void>;
  /** Рассылки в работе, старые первыми. */
  runningBroadcasts(limit: number): Promise<Broadcast[]>;
  updateBroadcast(id: string, patch: Partial<Pick<Broadcast, 'cursor' | 'status'>>): Promise<void>;
  /** Сколько получателей в сегменте (без botBlocked). */
  broadcastCount(segment: Broadcast['segment']): Promise<number>;
  /** До limit получателей сегмента с id > afterId по возрастанию; без botBlocked. */
  broadcastRecipients(segment: Broadcast['segment'], afterId: number, limit: number): Promise<number[]>;

  // --- Крон: по одному запросу на категорию, отметки — пакетом ---
  /** Авторы с activeUntil ∈ (now, until], remindedFor ≠ activeUntil. */
  authorsToRemind(now: number, until: number, limit: number): Promise<AuthorRow[]>;
  /** Авторы с 0 < activeUntil ≤ now, expiredNotifiedFor ≠ activeUntil. */
  authorsToExpire(now: number, limit: number): Promise<AuthorRow[]>;
  markAuthorNotices(marks: AuthorNoticeMark[]): Promise<void>;
  /** Видимые товары с discountPending, старые первыми. */
  productsPendingDiscount(now: number, limit: number): Promise<ProductRow[]>;
  /** done → discountPending=false и discountCursor=0, иначе только курсор. */
  /**
   * done → discountPending=false и discountCursor=0, иначе только курсор. CAS: запись применяется к товару, только если
   * его discountCursor === expectedCursor и price === expectedPrice (значения, прочитанные запуском). Повторное снижение цены
   * посреди запуска меняет цену/сбрасывает курсор — тогда устаревшая запись пропускается и новая скидка уйдёт со следующего запуска.
   */
  setDiscountProgress(updates: { productId: string; cursor: number; done: boolean; expectedCursor: number; expectedPrice: number }[]): Promise<void>;
  /** Аренда крона на ttl секунд: возвращает токен (выданный locked_until) или null, если занято. */
  tryCronLock(now: number, ttl: number): Promise<number | null>;
  /** Снять аренду досрочно, только если она ещё наша (locked_until === token); чужую не трогает. */
  releaseCronLock(token: number): Promise<void>;
  setBotBlockedMany(ids: number[]): Promise<void>;
}

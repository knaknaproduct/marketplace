// Общие типы клиента и сервера. Время — unix-секунды, деньги — целые рубли.

export type Format = 'pdf' | 'table' | 'course' | 'audio' | 'bundle';
export type ProductKind = 'own' | 'external';
export type ProductStatus = 'draft' | 'published' | 'blocked';

export type Product = {
  id: string;
  authorId: number | null;
  sectionId: string | null;
  title: string;
  summary: string;
  description: string;
  coverUrl: string | null;
  previewUrls: string[];
  price: number;
  oldPrice: number | null;
  format: Format;
  kind: ProductKind;
  buyUrl: string | null;
  status: ProductStatus;
  createdAt: number;
};

export type User = {
  id: number;
  name: string;
  username: string | null;
  source: string | null;
  botBlocked: boolean;
  createdAt: number;
};

export type AuthorProfile = {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  contactUrl: string;
  trialUntil: number | null;
  paidUntil: number | null;
};

export type Section = { id: string; title: string; emoji: string; sort: number };
export type Collection = { id: string; title: string; description: string; sort: number; productIds: string[] };

/** top — слотов на раздел, banner — всего. */
export type Tariff = { code: 'sub' | 'top' | 'banner' | 'mailing'; title: string; price: number; days: number; slots: number | null };

export type Payment = {
  id: string;
  userId: number | null; // null — оплачено на сайте, ещё не привязано
  kind: 'purchase' | 'subscription' | 'promotion' | 'service';
  refId: string;
  amount: number;
  status: 'pending' | 'paid';
  prodamusId: string | null;
  paidAt: number | null;
  deliveredAt: number | null;
};

export type Promotion = {
  id: string;
  productId: string;
  type: 'top' | 'banner' | 'mailing';
  startsAt: number | null;
  endsAt: number | null;
  paymentId: string | null;
};

export type Service = { id: string; title: string; description: string; price: number; active: boolean };

export type Order = {
  id: string;
  authorId: number;
  serviceId: string;
  comment: string;
  status: 'pending_payment' | 'paid' | 'in_work' | 'done';
  result: string | null;
  createdAt: number;
};

export type PromoLink = { code: string; label: string; trialDays: number; createdAt: number };

export type Report = {
  id: string;
  productId: string;
  userId: number;
  reason: string;
  status: 'open' | 'hidden' | 'rejected';
  createdAt: number;
};

export type EventType = 'view' | 'buy_click' | 'share' | 'favorite';

export type Broadcast = {
  id: string;
  text: string;
  segment: 'all' | 'buyers' | 'authors';
  cursor: number;
  status: 'running' | 'done';
};

/** Ответ GET /api/me. */
export type Me = {
  id: number;
  name: string;
  isAdmin: boolean;
  author: AuthorProfile | null;
  startProduct: string | null;
  /** Прямая ссылка на мини-приложение (t.me/бот/приложение) — для «Поделиться». */
  appLink: string;
};

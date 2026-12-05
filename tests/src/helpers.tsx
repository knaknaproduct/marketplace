import { vi } from 'vitest';
import { resetMe } from '../../src/lib/me';
import { resetRouter } from '../../src/lib/router';

export const ME = { id: 1, name: 'T', isAdmin: false, author: null, startProduct: null, appLink: 'https://t.me/b/a' };

type Handler = unknown | ((init: RequestInit, url: URL) => unknown);
export type Calls = { method: string; path: string; body: unknown }[];

/** fetch по таблице «METHOD /path» → ответ (значение или функция); `{ __status: n }` даёт ошибку. */
export function mockApi(routes: Record<string, Handler>) {
  const calls: Calls = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://x');
    const method = init.method ?? 'GET';
    calls.push({ method, path: url.pathname + url.search, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    const key = `${method} ${url.pathname}`;
    const h = key in routes ? routes[key] : key === 'GET /api/me' ? ME : undefined;
    if (h === undefined) return new Response(JSON.stringify({ error: `no mock ${key}` }), { status: 500 });
    const v = typeof h === 'function' ? (h as (i: RequestInit, u: URL) => unknown)(init, url) : h;
    if (v && typeof v === 'object' && '__status' in v) {
      const { __status, error } = v as { __status: number; error?: string };
      return new Response(JSON.stringify({ error }), { status: __status });
    }
    return v === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(v));
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

/** Telegram.WebApp с шпионами на открытие ссылок. */
export function mockTelegram() {
  const tg = { initData: 'x', ready: vi.fn(), expand: vi.fn(), openLink: vi.fn(), openTelegramLink: vi.fn() };
  window.Telegram = { WebApp: tg } as never;
  resetMe();
  resetRouter();
  return tg;
}

export function cleanup() {
  vi.unstubAllGlobals();
  delete window.Telegram;
}

export const card = (over: Record<string, unknown> = {}) =>
  ({ id: 'p1', title: 'Сон за 14 вечеров', coverUrl: null, format: 'pdf', kind: 'own', badge: null, author: null, ...over }) as never;

export const page = (over: Record<string, unknown> = {}) => ({
  id: 'p1', authorId: null, sectionId: null, title: 'Сон за 14 вечеров', summary: 'Коротко', description: 'Подробно', coverUrl: null, previewUrls: [],
  price: 990, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null, status: 'published', createdAt: 1,
  author: null, isFavorite: false, purchased: false, similar: [], disclaimer: null, ...over,
});

/** Ответ GET /api/products/:id для покупателя: без цены и ссылки на оплату, с адресом страницы на сайте. */
export const buyerPage = (over: Record<string, unknown> = {}) => {
  const { price: _p, oldPrice: _o, buyUrl: _b, ...rest } = page();
  return { ...rest, siteUrl: null, ...over };
};

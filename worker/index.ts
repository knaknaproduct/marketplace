import type { Fetcher } from '@cloudflare/workers-types';
import { telegramBot } from '../server/bot';
import { isSiteHost, parseAdminIds, parseSiteUrl, type Deps } from '../server/deps';
import { runCron } from '../server/cron';
import { makeHandler } from '../server/handler';
import { httpMailer, noMailer } from '../server/mailer';
import { makeSiteHandler } from '../server/site/handler';
import { reply } from '../server/site/html';
import { unavailablePage } from '../server/site/pages';
import { noDbHandler, pickRepo } from './pick-repo';

export { isSiteHost };

export interface Env {
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  BOT_WEBHOOK_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** 1 — разрешить MemoryRepo (только локальная разработка). */
  ALLOW_MEMORY_REPO?: string;
  PRODAMUS_SHOP_URL: string;
  PRODAMUS_SECRET: string;
  PRODAMUS_ALLOW_DEMO?: string;
  ADMIN_IDS: string;
  CRON_SECRET?: string;
  APP_LINK: string;
  /** Адрес сайта (https://…); пусто — сайта нет. */
  SITE_URL?: string;
  /** Секрет подписи ссылок привязки; без него сайт выключен. */
  LINK_SECRET?: string;
  /** 1 — продажи на сайте открыты. */
  SITE_SALES?: string;
  /** Ключ API Unisender Go; без него (или без MAIL_FROM) письма не уходят, админы получают алерт. */
  MAIL_API_KEY?: string;
  /** Адрес отправителя, подтверждённый в Unisender Go. */
  MAIL_FROM?: string;
  /** Имя отправителя; по умолчанию «Полка». */
  MAIL_FROM_NAME?: string;
  /** Данные продавца для оферты и политики (простой текст). */
  SELLER_INFO?: string;
}

type Handler = (req: Request, waitUntil?: (p: Promise<unknown>) => void) => Promise<Response>;
type SiteHandler = (req: Request, waitUntil?: (p: Promise<unknown>) => void) => Promise<Response>;

let cached: { deps: Deps | null; handler: Handler; site: SiteHandler } | undefined;
let cachedSiteUrl: string | null | undefined;

/** Адрес сайта, один раз на изолят. Отдельно от getApp: приложение на других хостах не должно зависеть от базы. */
function siteUrlOf(env: Env): string | null {
  if (cachedSiteUrl === undefined) {
    cachedSiteUrl = parseSiteUrl(env.SITE_URL);
    if (cachedSiteUrl && !env.LINK_SECRET) {
      console.error('SITE_URL задан, а LINK_SECRET пуст: сайт выключен');
      cachedSiteUrl = null;
    }
  }
  return cachedSiteUrl;
}

/** Собирается один раз на изолят (общие deps для запросов и крона). Repo: Supabase при заданных секретах; память — только при ALLOW_MEMORY_REPO=1 (локально); иначе API отвечает 500. */
function getApp(env: Env) {
  if (!cached) {
    const siteUrl = siteUrlOf(env);
    const picked = pickRepo(env);
    if (picked.kind === 'none') {
      console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY не заданы (и ALLOW_MEMORY_REPO!=1): база не настроена');
      cached = { deps: null, handler: noDbHandler(), site: async (req) => reply(req, unavailablePage(siteUrl)) };
      return cached;
    }
    const deps: Deps = {
      repo: picked.repo,
      repoKind: picked.kind,
      bot: telegramBot(env.BOT_TOKEN),
      botToken: env.BOT_TOKEN,
      now: () => Math.floor(Date.now() / 1000),
      adminIds: parseAdminIds(env.ADMIN_IDS),
      prodamus: { shopUrl: env.PRODAMUS_SHOP_URL, secret: env.PRODAMUS_SECRET, allowDemo: env.PRODAMUS_ALLOW_DEMO === '1' },
      appLink: env.APP_LINK,
      botWebhookSecret: env.BOT_WEBHOOK_SECRET,
      cronSecret: env.CRON_SECRET,
      siteUrl,
      linkSecret: env.LINK_SECRET ?? '',
      salesOpen: env.SITE_SALES === '1',
      mailer: env.MAIL_API_KEY && env.MAIL_FROM
        ? httpMailer({ apiKey: env.MAIL_API_KEY, from: env.MAIL_FROM, fromName: env.MAIL_FROM_NAME || 'Полка' })
        : noMailer(),
      sellerInfo: env.SELLER_INFO ?? '',
    };
    cached = { deps, handler: makeHandler(deps), site: makeSiteHandler(deps) };
  }
  return cached;
}

export default {
  async fetch(req: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    const waitUntil = ctx && ((p: Promise<unknown>) => ctx.waitUntil(p)); // на запрос, не в кэше deps
    if (url.pathname.startsWith('/api/')) return getApp(env).handler(req, waitUntil);
    if (isSiteHost(url, siteUrlOf(env))) return getApp(env).site(req, waitUntil);
    return (await env.ASSETS.fetch(req as never)) as unknown as Response;
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    // Крон-триггер (wrangler.jsonc): те же deps, что у запросов. Ошибка уходит в логи Workers.
    const { deps } = getApp(env);
    if (!deps) throw new Error('База не настроена: крон пропущен');
    await runCron(deps);
  },
};

import type { Fetcher } from '@cloudflare/workers-types';
import { telegramBot } from '../server/bot';
import { parseAdminIds, parseSiteUrl, type Deps } from '../server/deps';
import { runCron } from '../server/cron';
import { makeHandler } from '../server/handler';
import { httpMailer, noMailer } from '../server/mailer';
import { noDbHandler, pickRepo } from './pick-repo';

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
}

let cached: { deps: Deps | null; handler: (req: Request) => Promise<Response> } | undefined;

/** Собирается один раз на изолят (общие deps для запросов и крона). Repo: Supabase при заданных секретах; память — только при ALLOW_MEMORY_REPO=1 (локально); иначе API отвечает 500. */
function getApp(env: Env) {
  if (!cached) {
    const picked = pickRepo(env);
    if (picked.kind === 'none') {
      console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY не заданы (и ALLOW_MEMORY_REPO!=1): база не настроена');
      cached = { deps: null, handler: noDbHandler() };
      return cached;
    }
    const linkSecret = env.LINK_SECRET ?? '';
    let siteUrl = parseSiteUrl(env.SITE_URL);
    if (siteUrl && !linkSecret) {
      console.error('SITE_URL задан, а LINK_SECRET пуст: сайт выключен');
      siteUrl = null;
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
      linkSecret,
      salesOpen: env.SITE_SALES === '1',
      mailer: env.MAIL_API_KEY && env.MAIL_FROM
        ? httpMailer({ apiKey: env.MAIL_API_KEY, from: env.MAIL_FROM, fromName: env.MAIL_FROM_NAME || 'Полка' })
        : noMailer(),
    };
    cached = { deps, handler: makeHandler(deps) };
  }
  return cached;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (new URL(req.url).pathname.startsWith('/api/')) return getApp(env).handler(req);
    return (await env.ASSETS.fetch(req as never)) as unknown as Response;
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    // Крон-триггер (wrangler.jsonc): те же deps, что у запросов. Ошибка уходит в логи Workers.
    const { deps } = getApp(env);
    if (!deps) throw new Error('База не настроена: крон пропущен');
    await runCron(deps);
  },
};

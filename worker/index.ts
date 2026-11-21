import type { Fetcher } from '@cloudflare/workers-types';
import { telegramBot } from '../server/bot';
import { parseAdminIds, type Deps } from '../server/deps';
import { runCron } from '../server/cron';
import { makeHandler } from '../server/handler';
import { pickRepo } from './pick-repo';

export interface Env {
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  BOT_WEBHOOK_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  PRODAMUS_SHOP_URL: string;
  PRODAMUS_SECRET: string;
  PRODAMUS_ALLOW_DEMO?: string;
  ADMIN_IDS: string;
  CRON_SECRET?: string;
  APP_LINK: string;
}

let cached: { deps: Deps; handler: (req: Request) => Promise<Response> } | undefined;

/** Собирается один раз на изолят (общие deps для запросов и крона). Repo: Supabase при заданных секретах, иначе память (локально). */
function getApp(env: Env) {
  if (!cached) {
    const deps: Deps = {
      repo: pickRepo(env),
      bot: telegramBot(env.BOT_TOKEN),
      botToken: env.BOT_TOKEN,
      now: () => Math.floor(Date.now() / 1000),
      adminIds: parseAdminIds(env.ADMIN_IDS),
      prodamus: { shopUrl: env.PRODAMUS_SHOP_URL, secret: env.PRODAMUS_SECRET, allowDemo: env.PRODAMUS_ALLOW_DEMO === '1' },
      appLink: env.APP_LINK,
      botWebhookSecret: env.BOT_WEBHOOK_SECRET,
      cronSecret: env.CRON_SECRET,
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
    await runCron(getApp(env).deps);
  },
};

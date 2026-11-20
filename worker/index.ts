import type { Fetcher } from '@cloudflare/workers-types';
import type { Bot } from '../server/bot';
import type { Deps } from '../server/deps';
import { makeHandler } from '../server/handler';
import { MemoryRepo } from '../server/repo.memory';

export interface Env {
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  BOT_WEBHOOK_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  PRODAMUS_SHOP_URL: string;
  PRODAMUS_SECRET: string;
  ADMIN_IDS: string;
  CRON_SECRET?: string;
  APP_LINK: string;
}

let handler: ((req: Request) => Promise<Response>) | undefined;

/** Собирается один раз на изолят. Реальные Repo/Bot подключаются в Task 2–3. */
function getHandler(env: Env) {
  if (!handler) {
    const deps: Deps = {
      repo: new MemoryRepo(),
      bot: {} as Bot,
      botToken: env.BOT_TOKEN,
      now: () => Math.floor(Date.now() / 1000),
      adminIds: env.ADMIN_IDS.split(',').map((s) => Number(s.trim())).filter(Number.isFinite),
      prodamus: { shopUrl: env.PRODAMUS_SHOP_URL, secret: env.PRODAMUS_SECRET },
      appLink: env.APP_LINK,
      botWebhookSecret: env.BOT_WEBHOOK_SECRET,
      cronSecret: env.CRON_SECRET,
    };
    handler = makeHandler(deps);
  }
  return handler;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (new URL(req.url).pathname.startsWith('/api/')) return getHandler(env)(req);
    return (await env.ASSETS.fetch(req as never)) as unknown as Response;
  },
  async scheduled(): Promise<void> {
    // Заглушка до Task 11.
  },
};

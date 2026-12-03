import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import type { Deps } from '../../server/deps';
import { FakeBot, signInitData } from '../helpers';
import { TOKEN, NOW } from './engagement-setup';

export const ADMIN = 99;
export const APP = 'https://t.me/b/a';

export function marketSetup(opts: { cronSecret?: string; now?: () => number; bot?: FakeBot; siteUrl?: string | null; salesOpen?: boolean } = {}) {
  const now = opts.now ?? (() => NOW);
  const repo = new MemoryRepo(now);
  const bot = opts.bot ?? new FakeBot();
  const deps: Deps = {
    repo, bot, botToken: TOKEN, now, adminIds: [ADMIN],
    prodamus: { shopUrl: 'https://shop.payform.ru/', secret: 'k' }, appLink: APP, botWebhookSecret: 's', siteUrl: opts.siteUrl ?? null, linkSecret: 'ls', salesOpen: opts.salesOpen ?? true,
    cronSecret: opts.cronSecret,
  };
  const handle = makeHandler(deps);
  const call = async (method: string, path: string, userId = 1, body?: unknown, user: { first_name?: string; username?: string } = {}) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: user.first_name ?? 'U' + userId, username: user.username }, NOW) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  const admin = (method: string, path: string, body?: unknown) => call(method, path, ADMIN, body);
  return { repo, bot, deps, handle, call, admin };
}

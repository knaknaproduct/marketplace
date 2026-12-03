// Только для `npm run dev`: API в памяти и тестовая подпись initData,
// чтобы приложение работало в обычном браузере без Supabase и Telegram.
// Сайт открывается на http://site.localhost:5173, приложение — на остальных адресах.
// В production-сборку не попадает (apply: 'serve').
import { createHmac } from 'node:crypto';
import type { Plugin } from 'vite';
import type { Bot } from '../server/bot';
import { isSiteHost, type Deps } from '../server/deps';
import { makeHandler } from '../server/handler';
import { logMailer } from '../server/mailer';
import { MemoryRepo } from '../server/repo.memory';
import { makeSiteHandler } from '../server/site/handler';

const DEV_TOKEN = 'dev:local-only-token';
const SITE_URL = 'http://site.localhost:5173';

function devInitData(): string {
  const params: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 1, first_name: 'Dev' }),
  };
  const dataCheck = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(DEV_TOKEN).digest();
  const hash = createHmac('sha256', secret).update(dataCheck).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}

export function devApi(): Plugin {
  // Уведомления бота в dev не уходят в Telegram, а пишутся в консоль.
  const bot: Bot = {
    sendMessage: async (chatId, text, button) => {
      console.log('[dev bot] message', chatId, text, button ?? '');
      return 'ok';
    },
    sendFiles: async (chatId, fileIds, caption) => {
      console.log('[dev bot] files', chatId, fileIds, caption);
      return 'ok';
    },
  };
  const deps: Deps = {
    repo: new MemoryRepo(),
    bot,
    botToken: DEV_TOKEN,
    now: () => Math.floor(Date.now() / 1000),
    adminIds: [1],
    prodamus: { shopUrl: 'http://localhost/prodamus', secret: 'dev-secret' },
    appLink: 'https://t.me/dev_bot/app',
    botWebhookSecret: 'dev-webhook-secret',
    siteUrl: SITE_URL,
    linkSecret: 'dev',
    salesOpen: true,
    mailer: logMailer(),
    sellerInfo: '',
  };
  const api = makeHandler(deps);
  const site = makeSiteHandler(deps);
  return {
    name: 'dev-api',
    apply: 'serve',
    config: () => ({ define: { 'import.meta.env.VITE_DEV_INIT_DATA': JSON.stringify(devInitData()) } }),
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const origin = `http://${req.headers.host ?? 'localhost'}`;
        const isApi = req.url?.startsWith('/api/');
        if (!isApi && !(URL.canParse(origin) && isSiteHost(new URL(origin), SITE_URL))) return next();
        const handle = isApi ? api : site;
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const response = await handle(
          new Request(`http://localhost${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
          }),
        );
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    },
  };
}

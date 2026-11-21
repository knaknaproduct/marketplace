import { verifyInitData, type Ctx } from './auth';
import type { Deps } from './deps';
import { body, HttpError, json, routeOf } from './http';
import { addEvent, addReport, favorites, setFavorite } from './routes/engagement';
import { home, productPage, products } from './routes/catalog';
import { authorRoute, serveImage } from './routes/author';
import { me, purchases, resend, sourceOf } from './routes/me';
import { buy } from './routes/billing';
import { payWebhook, botWebhook } from './routes/webhooks';
import { adminRoute } from './routes/admin';
import { cronEndpoint } from './routes/cron';
import { listServices } from './routes/services';

/** Пути, не требующие x-init-data. */
const PUBLIC = [/^health$/, /^img\/.+/, /^pay\/webhook$/, /^bot\/webhook$/, /^cron$/];

const unauthorized = () => new HttpError(401, 'Нет авторизации');

async function authenticate(req: Request, deps: Deps): Promise<Ctx> {
  const initData = req.headers.get('x-init-data');
  if (!initData) throw unauthorized();
  const now = deps.now();
  const tg = await verifyInitData(initData, deps.botToken, now);
  if (!tg) throw unauthorized();
  const user = await deps.repo.ensureUser({
    id: tg.id,
    name: tg.first_name,
    username: tg.username ?? null,
    source: sourceOf(tg.startParam),
  });
  return { user, isAdmin: deps.adminIds.includes(tg.id), now, startParam: tg.startParam };
}

export function makeHandler(deps: Deps): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const route = routeOf(req);
      const path = route.join('/');
      if (req.method === 'GET' && path === 'health') return json(200, { ok: true, repo: deps.repoKind ?? 'memory' });
      if (req.method === 'GET' && route[0] === 'img') return await serveImage(deps, route.slice(1).join('/'));
      if (path === 'pay/webhook') return await payWebhook(req, deps);
      if (path === 'bot/webhook') return await botWebhook(req, deps);
      if (path === 'cron') return await cronEndpoint(req, deps);
      if (PUBLIC.some((re) => re.test(path))) throw new HttpError(404, 'Не найдено');

      const ctx = await authenticate(req, deps);
      if (req.method === 'GET' && path === 'me') return await me(ctx, deps);
      if (req.method === 'GET' && path === 'home') return await home(ctx, deps);
      if (req.method === 'GET' && path === 'products') return await products(ctx, deps, new URL(req.url).searchParams);
      if (req.method === 'GET' && route[0] === 'products' && route.length === 2) return await productPage(ctx, deps, route[1]);
      if (req.method === 'POST' && route[0] === 'products' && route.length === 3 && route[2] === 'buy') return await buy(ctx, deps, route[1]);
      if (req.method === 'GET' && path === 'purchases') return await purchases(ctx, deps);
      if (req.method === 'POST' && route[0] === 'purchases' && route.length === 3 && route[2] === 'resend') return await resend(ctx, deps, route[1]);
      if (route[0] === 'favorites') {
        if (req.method === 'GET' && route.length === 1) return await favorites(ctx, deps);
        if ((req.method === 'PUT' || req.method === 'DELETE') && route.length === 2) {
          return await setFavorite(ctx, deps, route[1], req.method === 'PUT');
        }
      }
      if (req.method === 'GET' && path === 'services') return await listServices(deps);
      if (route[0] === 'admin') return await adminRoute(ctx, deps, req, route);
      if (route[0] === 'author') return await authorRoute(ctx, deps, req, route);
      if (req.method === 'POST' && path === 'events') return await addEvent(ctx, deps, await body(req));
      if (req.method === 'POST' && path === 'reports') return await addReport(ctx, deps, await body(req));
      throw new HttpError(404, 'Не найдено');
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Внутренняя ошибка' });
    }
  };
}

import { verifyInitData, type Ctx } from './auth';
import type { Deps } from './deps';
import { HttpError, json, routeOf } from './http';
import { me, sourceOf } from './routes/me';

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
      if (req.method === 'GET' && path === 'health') return json(200, { ok: true });
      if (PUBLIC.some((re) => re.test(path))) throw new HttpError(404, 'Не найдено');

      const ctx = await authenticate(req, deps);
      if (req.method === 'GET' && path === 'me') return await me(ctx, deps);
      throw new HttpError(404, 'Не найдено');
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Внутренняя ошибка' });
    }
  };
}

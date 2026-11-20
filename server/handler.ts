import type { Deps } from './deps';
import { HttpError, json, routeOf } from './http';

/** Пути, не требующие x-init-data. */
const PUBLIC = [/^health$/, /^img\/.+/, /^pay\/webhook$/, /^bot\/webhook$/, /^cron$/];

export function makeHandler(_deps: Deps): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const route = routeOf(req);
      const path = route.join('/');
      if (req.method === 'GET' && path === 'health') return json(200, { ok: true });
      if (!PUBLIC.some((re) => re.test(path)) && !req.headers.get('x-init-data')) {
        throw new HttpError(401, 'Нет авторизации');
      }
      throw new HttpError(404, 'Не найдено');
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Внутренняя ошибка' });
    }
  };
}

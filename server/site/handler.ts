// Маршруты сайта: страницы собирает сервер, приложение и /api/* сюда не попадают.
import type { Deps } from '../deps';
import { makePrivate, reply } from './html';
import { errorPage, homePage, methodNotAllowedPage, notFoundPage, privacyPage, productPage, sectionPage, termsPage } from './pages';

async function route(deps: Deps, req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowedPage(deps);
  const { pathname, searchParams } = new URL(req.url);
  const now = deps.now();
  if (pathname === '/') {
    const section = searchParams.get('section');
    return section === null ? homePage(deps, now) : sectionPage(deps, now, section, searchParams.get('page'));
  }
  if (pathname === '/terms') return termsPage(deps);
  if (pathname === '/privacy') return privacyPage(deps);
  const product = /^\/p\/([^/]+)$/.exec(pathname);
  if (product) return productPage(deps, now, product[1], searchParams.get('u'));
  return notFoundPage(deps);
}

/** Адрес с меткой пользователя (u) или кодом привязки (c): ответ закрыт всегда, даже если это 404 или метка не действует. */
const hasSecret = (req: Request) => {
  const q = new URL(req.url).searchParams;
  return q.has('u') || q.has('c');
};

export function makeSiteHandler(deps: Deps): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const res = await route(deps, req);
      return reply(req, hasSecret(req) ? makePrivate(res) : res);
    } catch (e) {
      console.error('Сайт: страница не собрана', e);
      return reply(req, errorPage(deps));
    }
  };
}

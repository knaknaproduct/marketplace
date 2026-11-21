import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, body, HttpError, json, str, UUID } from '../http';
import type { ProductRow } from '../repo';
import { buyPromotion, promotionOffer, subscribe } from './billing';
import { listAuthorOrders, orderService } from './services';
import { toPublicProduct } from './catalog';
import { toAuthorProfile } from './me';
import { httpsUrl, parseProductInput, PRODUCT_INPUT_KEYS as INPUT_KEYS, type ProductInput } from './author.validate';

const DAY = 86_400;
const MAX_IMAGE = 2 * 1024 * 1024;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const IMG_PATH = /^(admin|\d+)\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
const PROMO_BLOCKS_DELETE = 'У товара есть продвижения — его можно снять с публикации';
const CONTENT_TYPE: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const notFound = () => new HttpError(404, 'Не найдено');

/** POST /api/author — единственный маршрут кабинета, не требующий профиля автора. */
async function upsertAuthor(ctx: Ctx, deps: Deps, req: Request): Promise<Response> {
  const b = await body(req);
  const displayName = str(b.displayName, 'displayName', 2, 60);
  const contactUrl = httpsUrl(b.contactUrl, 'contactUrl');
  const cur = await deps.repo.getAuthor(ctx.user.id);
  let trialUntil: number | null = null;
  if (!cur) {
    const link = ctx.user.source ? await deps.repo.getPromoLink(ctx.user.source) : null;
    trialUntil = link && link.trialDays > 0 ? ctx.now + link.trialDays * DAY : null;
  }
  // Только колонки профиля: целиковая запись затёрла бы оплату, пришедшую параллельно (вебхук/крон).
  const row = await deps.repo.updateAuthorProfile(ctx.user.id, { displayName, contactUrl }, trialUntil);
  return json(200, toAuthorProfile(row));
}

/** Читает тело, не выходя за лимит: Content-Length не доверяем, считаем фактические байты. */
async function readCapped(req: Request, max: number): Promise<Uint8Array> {
  const tooBig = () => new HttpError(413, 'Файл больше 2 МБ');
  if (Number(req.headers.get('content-length')) > max) throw tooBig();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw tooBig();
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** POST /api/author/images?type=cover|preview — автору и админу. */
async function uploadImage(ctx: Ctx, deps: Deps, req: Request): Promise<Response> {
  if (!ctx.isAdmin && !(await deps.repo.getAuthor(ctx.user.id))) throw new HttpError(403, 'Сначала станьте автором');
  const type = new URL(req.url).searchParams.get('type');
  if (type !== 'cover' && type !== 'preview') throw bad('type: cover или preview');
  const contentType = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const ext = EXT[contentType];
  if (!ext) throw new HttpError(415, 'Допустимы JPEG, PNG или WebP');
  const bytes = await readCapped(req, MAX_IMAGE);
  if (bytes.byteLength === 0) throw bad('Пустой файл');
  // Папка admin/ — только для формы товара площадки (?for=admin) и только админу; иначе своя: author-маршруты принимают лишь /api/img/<userId>/.
  const forAdmin = ctx.isAdmin && new URL(req.url).searchParams.get('for') === 'admin';
  const path = `${forAdmin ? 'admin' : ctx.user.id}/${crypto.randomUUID()}.${ext}`;
  await deps.repo.putImage(path, bytes, contentType);
  return json(200, { url: `/api/img/${path}` });
}

/** GET /api/img/<path> — публично, без авторизации. */
export async function serveImage(deps: Deps, path: string): Promise<Response> {
  if (!IMG_PATH.test(path)) throw notFound();
  const img = await deps.repo.getImage(path);
  if (!img) throw notFound();
  return new Response(img.bytes as BodyInit, {
    headers: {
      'content-type': CONTENT_TYPE[path.slice(path.lastIndexOf('.') + 1)],
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function ownProduct(ctx: Ctx, deps: Deps, id: string): Promise<ProductRow> {
  if (!UUID.test(id)) throw notFound();
  const p = await deps.repo.getProduct(id);
  if (!p || p.authorId !== ctx.user.id) throw notFound();
  return p;
}

const sectionIds = async (deps: Deps) => new Set((await deps.repo.listSections()).map((s) => s.id));

async function createProduct(ctx: Ctx, deps: Deps, req: Request): Promise<Response> {
  const input = parseProductInput(await body(req), null, await sectionIds(deps), ctx.user.id);
  const row = await deps.repo.createProduct({
    ...input, id: crypto.randomUUID(), authorId: ctx.user.id, kind: 'external', createdAt: ctx.now, fileIds: [], discountPending: false, discountCursor: 0,
  });
  return json(200, toPublicProduct(row));
}

async function patchProduct(ctx: Ctx, deps: Deps, req: Request, id: string): Promise<Response> {
  const cur = await ownProduct(ctx, deps, id);
  const raw = await body(req);
  if (cur.status === 'blocked' && raw.status !== undefined) throw bad('Товар заблокирован — статус менять нельзя');
  const base = Object.fromEntries(INPUT_KEYS.map((k) => [k, cur[k]])) as ProductInput;
  const next = parseProductInput(raw, base, await sectionIds(deps), ctx.user.id);
  // Пишем только присланные ключи: остальное могло измениться после чтения снимка.
  const patch: Partial<ProductRow> = Object.fromEntries(INPUT_KEYS.filter((k) => raw[k] !== undefined).map((k) => [k, next[k]]));
  if (next.price < cur.price && next.status === 'published') {
    patch.discountPending = true;
    patch.discountCursor = 0; // новая скидка — рассылка с начала
  }
  const row = await deps.repo.updateProduct(ctx.user.id, id, patch);
  if (!row) {
    // Защищённый апдейт не трогает заблокированные строки: различаем «заблокировали между чтением и записью» и «нет».
    const now = await deps.repo.getProduct(id);
    if (now && now.authorId === ctx.user.id && now.status === 'blocked') throw bad('Товар заблокирован — менять его нельзя');
    throw notFound();
  }
  return json(200, toPublicProduct(row));
}

async function deleteProduct(ctx: Ctx, deps: Deps, id: string): Promise<Response> {
  await ownProduct(ctx, deps, id);
  if (await deps.repo.hasPromotions(id)) throw new HttpError(409, PROMO_BLOCKS_DELETE);
  let deleted: boolean;
  try {
    deleted = await deps.repo.deleteProduct(ctx.user.id, id);
  } catch (e) {
    // Продвижение могло появиться после проверки: FK restrict (23503).
    if ((e as { code?: string }).code === '23503') throw new HttpError(409, PROMO_BLOCKS_DELETE);
    throw e;
  }
  if (!deleted) throw notFound();
  return json(204);
}

async function stats(ctx: Ctx, deps: Deps, sp: URLSearchParams): Promise<Response> {
  const days = sp.get('days');
  if (days !== '7' && days !== '30') throw bad('days: 7 или 30');
  return json(200, await deps.repo.stats(ctx.user.id, ctx.now - Number(days) * DAY));
}

/** Маршруты /api/author/*; route[0] === 'author'. */
export async function authorRoute(ctx: Ctx, deps: Deps, req: Request, route: string[]): Promise<Response> {
  const [, a, id] = route;
  const m = req.method;
  if (route.length === 1 && m === 'POST') return upsertAuthor(ctx, deps, req);
  if (route.length === 2 && a === 'images' && m === 'POST') return uploadImage(ctx, deps, req);

  const known =
    (route.length === 2 && ((a === 'products' && (m === 'GET' || m === 'POST')) || (a === 'stats' && m === 'GET') || (a === 'subscription' && m === 'POST'))) ||
    (route.length === 2 && a === 'orders' && (m === 'GET' || m === 'POST')) ||
    (route.length === 2 && a === 'promotions' && (m === 'GET' || m === 'POST')) ||
    (route.length === 3 && a === 'promotions' && id === 'offer' && m === 'GET') ||
    (route.length === 3 && a === 'products' && (m === 'PATCH' || m === 'DELETE'));
  if (!known) throw notFound();
  if (!(await deps.repo.getAuthor(ctx.user.id))) throw new HttpError(403, 'Сначала станьте автором');

  if (a === 'subscription') return subscribe(ctx, deps);
  if (a === 'orders') return m === 'POST' ? orderService(ctx, deps, await body(req)) : listAuthorOrders(ctx, deps);
  if (a === 'promotions') {
    if (id === 'offer') return promotionOffer(ctx, deps, new URL(req.url).searchParams);
    if (m === 'POST') return buyPromotion(ctx, deps, await body(req));
    return json(200, await deps.repo.listAuthorPromotions(ctx.user.id));
  }
  if (a === 'stats') return stats(ctx, deps, new URL(req.url).searchParams);
  if (route.length === 2) {
    if (m === 'POST') return createProduct(ctx, deps, req);
    return json(200, (await deps.repo.listAuthorProducts(ctx.user.id)).map(toPublicProduct));
  }
  return m === 'PATCH' ? patchProduct(ctx, deps, req, id) : deleteProduct(ctx, deps, id);
}

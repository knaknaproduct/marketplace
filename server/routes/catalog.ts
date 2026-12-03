import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, HttpError, json, UUID } from '../http';
import type { ProductRow } from '../repo';
import { isVisible } from '../visibility';
import type { Collection, Format, Product, Promotion, Section } from '../../shared/types';

export const DISCLAIMER = 'Площадка не несёт ответственности за товары авторов. Покупка и оплата — напрямую у автора.';

const PAGE = 20;
const FRESH = 10;
const SIMILAR = 6;
const FORMATS: Format[] = ['pdf', 'table', 'course', 'audio', 'bundle'];
const SORTS = ['default', 'price_asc', 'price_desc', 'new'] as const;
type Sort = (typeof SORTS)[number];

export type ProductCard = Pick<Product, 'id' | 'title' | 'coverUrl' | 'price' | 'oldPrice' | 'format' | 'kind'> & {
  badge: 'own' | 'top' | null;
  /** Отображаемое имя автора; null у товаров владельца площадки. */
  author: string | null;
};

export type HomePage = {
  banners: ProductCard[];
  sections: Section[];
  collections: (Collection & { products: ProductCard[] })[];
  fresh: ProductCard[];
};

export type ProductPage = Product & {
  author: { name: string; contactUrl: string } | null;
  isFavorite: boolean;
  purchased: boolean;
  similar: ProductCard[];
  disclaimer: string | null;
};

/** Единственный путь от серверной строки к клиентскому товару: убирает fileIds и discountPending. */
export function toPublicProduct(row: ProductRow): Product {
  const { fileIds: _f, discountPending: _d, discountCursor: _c, ...p } = row;
  return p;
}

/** user_id → имя автора для карточек. Имя косметическое: при сбое отдаём пустую карту (автор = null), выдача не падает. */
export async function authorNamesOf(deps: Deps, rows: ProductRow[]): Promise<Map<number, string>> {
  const ids = [...new Set(rows.flatMap((p) => (p.authorId === null ? [] : [p.authorId])))];
  try {
    return new Map((await deps.repo.getAuthors(ids)).map((a) => [a.userId, a.displayName]));
  } catch (e) {
    console.error('getAuthors failed', e);
    return new Map();
  }
}

export const toCard = (p: ProductRow, topIds: Set<string>, names: Map<number, string>): ProductCard => ({
  id: p.id,
  title: p.title,
  coverUrl: p.coverUrl,
  price: p.price,
  oldPrice: p.oldPrice,
  format: p.format,
  kind: p.kind,
  badge: topIds.has(p.id) ? 'top' : p.authorId === null ? 'own' : null,
  author: p.authorId === null ? null : (names.get(p.authorId) ?? null),
});

export const topIdsOf = (promos: Promotion[]) => new Set(promos.filter((x) => x.type === 'top').map((x) => x.productId));

export const byNewest = (a: ProductRow, b: ProductRow) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);

/** Порядок «по умолчанию»: топ → товары владельца → остальные; внутри групп — новые сверху. */
function sortDefault(list: ProductRow[], topIds: Set<string>): ProductRow[] {
  const rank = (p: ProductRow) => (topIds.has(p.id) ? 0 : p.authorId === null ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || byNewest(a, b));
}

function sortBy(list: ProductRow[], sort: Sort, topIds: Set<string>): ProductRow[] {
  switch (sort) {
    case 'price_asc':
      return [...list].sort((a, b) => a.price - b.price || byNewest(a, b));
    case 'price_desc':
      return [...list].sort((a, b) => b.price - a.price || byNewest(a, b));
    case 'new':
      return [...list].sort(byNewest);
    default:
      return sortDefault(list, topIds);
  }
}

export async function home(ctx: Ctx, deps: Deps): Promise<Response> {
  const [all, promos, sections, collections] = await Promise.all([
    deps.repo.listVisibleProducts({}, ctx.now),
    deps.repo.activePromotions(ctx.now),
    deps.repo.listSections(),
    deps.repo.listCollections(),
  ]);
  const topIds = topIdsOf(promos);
  const byId = new Map(all.map((p) => [p.id, p]));

  const bannerRows = promos
    .filter((x) => x.type === 'banner')
    .sort((a, b) => (b.startsAt ?? 0) - (a.startsAt ?? 0) || a.id.localeCompare(b.id))
    .map((x) => byId.get(x.productId))
    .filter((p): p is ProductRow => !!p);
  const collectionRows = collections.map((c) => ({ c, visible: c.productIds.map((id) => byId.get(id)).filter((p): p is ProductRow => !!p) }));
  const freshRows = [...all].sort(byNewest).slice(0, FRESH);
  // Имена — только для товаров, которые реально уходят в ответ.
  const names = await authorNamesOf(deps, [...bannerRows, ...collectionRows.flatMap((x) => x.visible), ...freshRows]);
  const card = (p: ProductRow) => toCard(p, topIds, names);
  const banners = bannerRows.map(card);

  const body: HomePage = {
    banners,
    sections,
    // productIds тоже чистим: скрытые товары не должны попадать в ответ даже id-шниками.
    collections: collectionRows.map(({ c, visible }) => ({ ...c, productIds: visible.map((p) => p.id), products: visible.map(card) })),
    fresh: freshRows.map(card),
  };
  return json(200, body);
}

function intParam(sp: URLSearchParams, name: string): number | undefined {
  const v = sp.get(name);
  if (v === null || v === '') return undefined;
  if (!/^\d{1,9}$/.test(v)) throw bad(`Параметр ${name}: ожидается неотрицательное целое число`);
  return Number(v);
}

export async function products(ctx: Ctx, deps: Deps, sp: URLSearchParams): Promise<Response> {
  const section = sp.get('section') || undefined;
  if (section !== undefined && !UUID.test(section)) throw bad('Некорректный раздел');
  const q = (sp.get('q') ?? '').trim();
  if ([...q].length > 100) throw bad('Поисковый запрос не длиннее 100 символов');
  const format = sp.get('format') || undefined;
  if (format !== undefined && !FORMATS.includes(format as Format)) throw bad('Некорректный формат');
  const sort = (sp.get('sort') || 'default') as Sort;
  if (!SORTS.includes(sort)) throw bad('Некорректная сортировка');
  const minPrice = intParam(sp, 'minPrice');
  const maxPrice = intParam(sp, 'maxPrice');
  const offset = intParam(sp, 'offset') ?? 0;

  const [list, promos] = await Promise.all([
    deps.repo.listVisibleProducts(
      { sectionId: section, q: q || undefined, format: format as Format | undefined, minPrice, maxPrice },
      ctx.now,
    ),
    deps.repo.activePromotions(ctx.now),
  ]);
  const topIds = topIdsOf(promos);
  const sorted = sortBy(list, sort, topIds);
  const page = sorted.slice(offset, offset + PAGE);
  const names = await authorNamesOf(deps, page);
  const items = page.map((p) => toCard(p, topIds, names));
  return json(200, { items, next: offset + PAGE < sorted.length ? offset + PAGE : null });
}

export async function productPage(ctx: Ctx, deps: Deps, id: string): Promise<Response> {
  if (!UUID.test(id)) throw new HttpError(404, 'Не найдено');
  const row = await deps.repo.getProduct(id);
  if (!row) throw new HttpError(404, 'Не найдено');
  const isOwnAuthor = row.authorId !== null && row.authorId === ctx.user.id;
  const author = row.authorId === null ? null : await deps.repo.getAuthor(row.authorId);
  if (!isVisible(row, author, ctx.now) && !isOwnAuthor) throw new HttpError(404, 'Не найдено');

  const [favorite, purchase, promos, sameSection] = await Promise.all([
    deps.repo.isFavorite(ctx.user.id, id),
    deps.repo.paidPurchase(ctx.user.id, id),
    deps.repo.activePromotions(ctx.now),
    row.sectionId ? deps.repo.listVisibleProducts({ sectionId: row.sectionId }, ctx.now) : Promise.resolve([]),
  ]);
  if (!isOwnAuthor) {
    try {
      await deps.repo.addEvent(id, ctx.user.id, 'view', ctx.now);
    } catch (e) {
      console.error('addEvent view failed', e); // статистика не должна ронять карточку
    }
  }

  const topIds = topIdsOf(promos);
  const similarRows = [...sameSection.filter((p) => p.id !== id)]
    .sort((a, b) => Number(b.authorId === null) - Number(a.authorId === null) || byNewest(a, b))
    .slice(0, SIMILAR);
  const names = await authorNamesOf(deps, similarRows);
  const similar = similarRows.map((p) => toCard(p, topIds, names));

  const body: ProductPage = {
    ...toPublicProduct(row),
    author: author && { name: author.displayName, contactUrl: author.contactUrl },
    isFavorite: favorite,
    purchased: purchase !== null,
    similar,
    disclaimer: row.kind === 'external' ? DISCLAIMER : null,
  };
  return json(200, body);
}

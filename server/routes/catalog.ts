import type { Ctx } from '../auth';
import type { Deps } from '../deps';
import { bad, HttpError, json, UUID } from '../http';
import type { ProductRow } from '../repo';
import { userTag } from '../links';
import { isVisible } from '../visibility';
import type { Collection, Format, Product, Promotion, Section } from '../../shared/types';

/** Для приложения: без слов о покупке и оплате, их там нет. */
export const LIABILITY = 'Площадка не несёт ответственности за товары авторов.';
/** Для сайта, где товар автора покупают у автора. */
export const DISCLAIMER = `${LIABILITY} Покупка и оплата — напрямую у автора.`;

const PAGE = 20;
const FRESH = 10;
const SIMILAR = 6;
const FORMATS: Format[] = ['pdf', 'table', 'course', 'audio', 'bundle'];
const SORTS = ['default', 'new'] as const;
type Sort = (typeof SORTS)[number];

/** Карточка покупателя: цен нет, в приложении они не показываются. */
export type ProductCard = Pick<Product, 'id' | 'title' | 'coverUrl' | 'format' | 'kind'> & {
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

export type ProductPage = Omit<Product, 'price' | 'oldPrice' | 'buyUrl'> & {
  author: { name: string; contactUrl: string } | null;
  isFavorite: boolean;
  purchased: boolean;
  similar: ProductCard[];
  disclaimer: string | null;
  /** Страница товара на сайте с меткой пользователя; null — ссылки не нужны или выключены. */
  siteUrl: string | null;
};

/** Товар для автора и админа: убирает fileIds и служебные поля скидок, цены остаются. */
export function toPublicProduct(row: ProductRow): Product {
  const { fileIds: _f, discountPending: _d, discountCursor: _c, ...p } = row;
  return p;
}

/** Товар для покупателя: то же, но без цен и ссылки на оплату автора. */
function toBuyerProduct(row: ProductRow): Omit<Product, 'price' | 'oldPrice' | 'buyUrl'> {
  const { price: _p, oldPrice: _o, buyUrl: _b, ...p } = toPublicProduct(row);
  return p;
}

/** Выключатель ссылок на сайт; сбой чтения не должен ронять страницу товара — считаем, что выключено. */
async function siteLinksOn(deps: Deps): Promise<boolean> {
  try {
    return await deps.repo.getSiteLinks();
  } catch (e) {
    console.error('getSiteLinks failed', e);
    return false;
  }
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
  return sort === 'new' ? [...list].sort(byNewest) : sortDefault(list, topIds);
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
  const offset = intParam(sp, 'offset') ?? 0;

  const [list, promos] = await Promise.all([
    deps.repo.listVisibleProducts(
      { sectionId: section, q: q || undefined, format: format as Format | undefined },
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
  const visible = isVisible(row, author, ctx.now);
  if (!visible && !isOwnAuthor) throw new HttpError(404, 'Не найдено');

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

  // Ссылка нужна тому, кто ещё не купил и видит товар в каталоге; метка привязывает покупку на сайте к этому аккаунту.
  const siteUrl =
    deps.siteUrl && visible && purchase === null && (await siteLinksOn(deps))
      ? `${deps.siteUrl}/p/${id}?u=${await userTag(deps.linkSecret, ctx.user.id, ctx.now)}`
      : null;

  const body: ProductPage = {
    ...toBuyerProduct(row),
    author: author && { name: author.displayName, contactUrl: author.contactUrl },
    isFavorite: favorite,
    purchased: purchase !== null,
    similar,
    disclaimer: row.kind === 'external' ? LIABILITY : null,
    siteUrl,
  };
  return json(200, body);
}

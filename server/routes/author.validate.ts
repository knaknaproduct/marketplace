import { bad, str, UUID } from '../http';
import type { Format, Product } from '../../shared/types';

const FORMATS: Format[] = ['pdf', 'table', 'course', 'audio', 'bundle'];
const MAX_PREVIEWS = 3;
const IMG_URL = /^\/api\/img\/(admin|\d+)\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Ключи ProductInput (для выборки присланных полей). */
export const PRODUCT_INPUT_KEYS: (keyof ProductInput)[] = [
  'sectionId', 'title', 'summary', 'description', 'coverUrl', 'previewUrls', 'price', 'oldPrice', 'format', 'buyUrl', 'status',
];

/** Поля, которые автор вправе задавать; всё остальное в теле игнорируется. */
export type ProductInput = Pick<
  Product,
  'sectionId' | 'title' | 'summary' | 'description' | 'coverUrl' | 'previewUrls' | 'price' | 'oldPrice' | 'format' | 'buyUrl' | 'status'
>;

/** Только https://, ≤ 500 символов, без логина/пароля в адресе. */
export function httpsUrl(v: unknown, field: string): string {
  if (typeof v !== 'string') throw bad(`${field}: ожидается ссылка`);
  const t = v.trim();
  if (t.length > 500 || !/^https:\/\//i.test(t)) throw bad(`${field}: нужна ссылка https:// до 500 символов`);
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw bad(`${field}: некорректная ссылка`);
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) throw bad(`${field}: некорректная ссылка`);
  if (u.href.length > 500) throw bad(`${field}: ссылка длиннее 500 символов`);
  return u.href;
}

function imageUrl(v: unknown, field: string, owner: number | 'admin'): string {
  if (typeof v !== 'string' || !IMG_URL.test(v) || !v.startsWith(`/api/img/${owner}/`)) throw bad(`${field}: нужна своя загруженная картинка`);
  return v;
}

export const int = (v: unknown, field: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad(`${field}: целое от ${min} до ${max}`);
  return v;
};

/**
 * owner — id автора или 'admin' (картинки лежат в своей папке). requireBuyUrl=false — для своих товаров админа.
 * Разбирает тело создания (base=null: title, summary, price, format обязательны) или правки (base — текущие значения).
 * Возвращает итоговые значения всех полей; межполевые проверки идут по итогу.
 */
export function parseProductInput(
  raw: Record<string, unknown>,
  base: ProductInput | null,
  sectionIds: Set<string>,
  owner: number | 'admin',
  opts: { requireBuyUrl?: boolean } = {},
): ProductInput {
  const out: ProductInput = base
    ? { ...base }
    : { sectionId: null, title: '', summary: '', description: '', coverUrl: null, previewUrls: [], price: 0, oldPrice: null, format: 'pdf', buyUrl: null, status: 'draft' };
  const given = (k: string) => raw[k] !== undefined;
  if (!base) for (const k of ['title', 'summary', 'price', 'format']) if (!given(k)) throw bad(`${k}: обязательное поле`);

  if (given('title')) out.title = str(raw.title, 'title', 3, 120);
  if (given('summary')) out.summary = str(raw.summary, 'summary', 10, 300);
  if (given('description')) out.description = str(raw.description, 'description', 0, 5000);
  if (given('sectionId')) {
    const s = raw.sectionId;
    if (s !== null && (typeof s !== 'string' || !UUID.test(s) || !sectionIds.has(s))) throw bad('sectionId: нет такого раздела');
    out.sectionId = s as string | null;
  }
  if (given('price')) out.price = int(raw.price, 'price', 0, 100_000);
  if (given('oldPrice')) out.oldPrice = raw.oldPrice === null ? null : int(raw.oldPrice, 'oldPrice', 1, 1_000_000);
  if (given('format')) {
    if (!FORMATS.includes(raw.format as Format)) throw bad('format: недопустимый формат');
    out.format = raw.format as Format;
  }
  if (given('buyUrl')) out.buyUrl = raw.buyUrl === null || raw.buyUrl === '' ? null : httpsUrl(raw.buyUrl, 'buyUrl');
  if (given('coverUrl')) out.coverUrl = raw.coverUrl === null ? null : imageUrl(raw.coverUrl, 'coverUrl', owner);
  if (given('previewUrls')) {
    const p = raw.previewUrls;
    if (!Array.isArray(p) || p.length > MAX_PREVIEWS) throw bad(`previewUrls: не больше ${MAX_PREVIEWS} картинок`);
    out.previewUrls = p.map((u) => imageUrl(u, 'previewUrls', owner));
  }
  if (given('status')) {
    if (raw.status !== 'draft' && raw.status !== 'published') throw bad('status: draft или published');
    out.status = raw.status;
  }

  if (out.oldPrice !== null && out.oldPrice <= out.price) throw bad('oldPrice: должна быть больше price');
  if ((opts.requireBuyUrl ?? true) && out.status === 'published' && !out.buyUrl) throw bad('buyUrl: для публикации укажите, где купить');
  return out;
}

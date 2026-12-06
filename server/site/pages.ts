// Страницы сайта: витрина, раздел, товар, документы и страницы ошибок.
import { FORMAT_LABEL } from '../../shared/formats';
import type { Payment } from '../../shared/types';
import type { Deps } from '../deps';
import { UUID } from '../http';
import { botStartUrl, parseUserTag } from '../links';
import type { ProductRow } from '../repo';
import { byNewest, DISCLAIMER } from '../routes/catalog';
import { isSellable } from '../sellable';
import { isVisible } from '../visibility';
import { html, page, type Html } from './html';
import { privacyBody, termsBody } from './legal';

const FRESH = 12;
const COLLECTIONS = 6;
const IN_COLLECTION = 6;
const PAGE = 20;

const SOON = 'Скоро в продаже';

/** 1490 → «1 490 ₽»; в разметке цена стоит в элементе с запретом переноса (b, s, .nb). */
const rub = (n: number) => `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} ₽`;

/** Цена 0 у своего товара значит «ещё не назначена», у товара автора — бесплатно. */
const priceLabel = (p: ProductRow) => (p.price > 0 ? rub(p.price) : p.kind === 'own' ? SOON : 'Бесплатно');

/** У своего товара без цены старой цены тоже нет. */
const oldPrice = (p: ProductRow) =>
  p.oldPrice !== null && p.oldPrice > p.price && (p.price > 0 || p.kind !== 'own') && html`<s><span class="vh">Старая цена: </span>${rub(p.oldPrice)}</s>`;

/** Только загруженные к нам картинки: чужие адреса не подключаем. */
const isOurImage = (url: string | null): url is string => !!url && url.startsWith('/api/img/');

const placeholder = (p: ProductRow) => html`<span class="ph">${FORMAT_LABEL[p.format]}</span>`;

const card = (p: ProductRow) => html`<li><a class="card" href="/p/${p.id}"><span class="cv">${
  isOurImage(p.coverUrl) ? html`<img src="${p.coverUrl}" alt="" loading="lazy">` : placeholder(p)
}</span><span class="x"><span class="n">${p.title}</span><span class="pr"><b>${priceLabel(p)}</b>${oldPrice(p)}</span></span></a></li>
`;

const grid = (list: ProductRow[]) => html`<ul class="grid" role="list">${list.map(card)}</ul>`;

const sectionPath = (id: string, n = 1) => `/?section=${id}${n > 1 ? `&page=${n}` : ''}`;

/** Ссылки на разделы; current — id открытого раздела, null — главная. */
async function sectionNav(deps: Deps, current: string | null) {
  const sections = await deps.repo.listSections();
  const item = (path: string, label: string, on: boolean) => html`<li><a href="${path}"${on && html` aria-current="page"`}>${label}</a></li>`;
  const nav = sections.length > 0 && html`<nav aria-label="Разделы"><ul class="chips" role="list">${item('/', 'Все', current === null)}${
    sections.map((s) => item(sectionPath(s.id), `${s.emoji} ${s.title}`.trim(), s.id === current))
  }</ul></nav>`;
  return { nav, section: sections.find((s) => s.id === current) ?? null };
}

export async function homePage(deps: Deps, now: number): Promise<Response> {
  const [all, collections, { nav }] = await Promise.all([
    deps.repo.listVisibleProducts({}, now),
    deps.repo.listCollections(),
    sectionNav(deps, null),
  ]);
  const byId = new Map(all.map((p) => [p.id, p]));
  const shelves = collections
    .map((c) => ({ c, list: c.productIds.flatMap((id) => byId.get(id) ?? []).slice(0, IN_COLLECTION) }))
    .filter((x) => x.list.length > 0)
    .slice(0, COLLECTIONS);
  const content = all.length === 0
    ? html`<p class="lead">Скоро здесь появятся продукты</p>`
    : html`<p class="lead">PDF, таблицы и мини-курсы на одной полке</p>
${nav}
<section><h2>Новинки</h2>${grid([...all].sort(byNewest).slice(0, FRESH))}</section>
${shelves.map(({ c, list }) => html`<section><h2>${c.title}</h2>${c.description && html`<p class="sub">${c.description}</p>`}${grid(list)}</section>
`)}`;
  return page(deps, {
    title: 'Цифровые мини-продукты',
    description: 'PDF, таблицы и мини-курсы на одной полке',
    path: '/',
    body: html`<h1>Цифровые мини-продукты</h1>${content}`,
  });
}

export async function sectionPage(deps: Deps, now: number, rawId: string, rawPage: string | null): Promise<Response> {
  if (!UUID.test(rawId)) return notFoundPage(deps);
  const id = rawId.toLowerCase();
  const n = /^[1-9]\d*$/.test(rawPage ?? '') ? Number(rawPage) : 1;
  const [{ nav, section }, all] = await Promise.all([sectionNav(deps, id), deps.repo.listVisibleProducts({ sectionId: id }, now)]);
  const list = [...all].sort(byNewest).slice((n - 1) * PAGE, n * PAGE);
  if (!section || (n > 1 && list.length === 0)) return notFoundPage(deps);
  const more = all.length > n * PAGE;
  return page(deps, {
    title: n > 1 ? `${section.title}, страница ${n}` : section.title,
    path: sectionPath(id, n),
    body: html`<h1>${section.title}</h1>
${nav}
${list.length === 0 ? html`<p class="lead">В этом разделе пока пусто</p>` : html`<section><h2 class="vh">Товары раздела</h2>${grid(list)}</section>`}
${(n > 1 || more) && html`<nav class="pager" aria-label="Страницы">${
    n > 1 && html`<a href="${sectionPath(id, n - 1)}" rel="prev">Назад</a>`}${
    more && html`<a href="${sectionPath(id, n + 1)}" rel="next">Дальше</a>`}</nav>`}`,
  });
}

/** Ссылка автора, только если это https. */
function httpsHref(raw: string | null): string | null {
  try {
    const u = new URL(raw ?? '');
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Блок покупки своего товара. */
function buyForm(deps: Deps, p: ProductRow, buyer: { name: string; tag: string } | null): Html {
  if (!deps.salesOpen || !isSellable(p)) return html`<p class="soon">${SOON}</p>`;
  return html`<form method="post" action="/checkout">
<input type="hidden" name="product" value="${p.id}">${buyer && html`<input type="hidden" name="u" value="${buyer.tag}">`}
${buyer && html`<p class="note">Доступ получит Telegram: ${buyer.name}. <a href="/p/${p.id}">Это не я</a></p>`}
<button class="buy">Купить за <span class="nb">${rub(p.price)}</span></button>
<p class="note">После оплаты файлы придут в Telegram.</p>
<p class="note">Нажимая «Купить», вы принимаете <a href="/terms">оферту</a></p>
</form>`;
}

/** tag — метка пользователя из ссылки (?u=) или null, если её нет. */
export async function productPage(deps: Deps, now: number, rawId: string, tag: string | null): Promise<Response> {
  if (!UUID.test(rawId)) return notFoundPage(deps);
  const p = await deps.repo.getProduct(rawId.toLowerCase());
  const author = p?.authorId == null ? null : await deps.repo.getAuthor(p.authorId);
  if (!p || !isVisible(p, author, now)) return notFoundPage(deps);

  const own = p.kind === 'own';
  const userId = own && tag ? await parseUserTag(deps.linkSecret, tag, now) : null;
  const user = userId === null ? null : await deps.repo.getUser(userId);
  const buyUrl = own ? null : httpsHref(p.buyUrl);
  const cover = isOurImage(p.coverUrl) ? p.coverUrl : undefined;
  const shots = p.previewUrls.filter(isOurImage);
  const old = oldPrice(p);
  const discount = old && p.price > 0 ? Math.round((1 - p.price / p.oldPrice!) * 100) : 0;

  return page(deps, {
    title: p.title,
    description: p.summary,
    image: cover,
    path: `/p/${p.id}`,
    body: html`<a class="back" href="/">‹ Все продукты</a>
<article class="p">
<div class="hero">${cover ? html`<img src="${cover}" alt="Обложка: ${p.title}">` : placeholder(p)}</div>
<div class="side block">
<h1>${p.title}</h1>
${p.summary && html`<p class="lead">${p.summary}</p>`}
<ul class="tags" role="list"><li>${FORMAT_LABEL[p.format]}</li>${author && html`<li>Автор: ${author.displayName}</li>`}</ul>
${(p.price > 0 || !own) && html`<p class="price"><b>${priceLabel(p)}</b>${old}${discount > 0 && html`<em>−${discount}%</em>`}</p>`}
${own
    ? buyForm(deps, p, user && { name: user.name, tag: tag! })
    : html`${buyUrl && html`<a class="buy" href="${buyUrl}" rel="noopener nofollow">Купить у автора</a>`}<p class="note">${DISCLAIMER}</p>`}
</div>
${(p.description || shots.length > 0) && html`<div class="about">
${p.description && html`<section class="block"><h2>Описание</h2><p class="pre">${p.description}</p></section>`}
${shots.length > 0 && html`<div class="shots">${shots.map((u, i) => html`<a href="${u}"><img src="${u}" alt="Пример ${i + 1}" loading="lazy"></a>`)}</div>`}
</div>`}
</article>`,
  });
}

export const termsPage = (deps: Deps) =>
  page(deps, { title: 'Оферта', path: '/terms', body: termsBody(deps.sellerInfo) });

export const privacyPage = (deps: Deps) =>
  page(deps, { title: 'Политика конфиденциальности', path: '/privacy', body: privacyBody(deps.sellerInfo) });

const message = (title: string, text: string) =>
  html`<div class="msg"><h1>${title}</h1><p class="lead">${text}</p><a class="buy" href="/">На главную</a></div>`;

/** Страница с коротким сообщением и ссылкой на главную; статус и текст задаёт вызывающий. */
export const messagePage = (deps: Deps, status: number, title: string, text: string) =>
  page(deps, { title, status, body: message(title, text) });

const TELEGRAM_BUTTON = (url: string) => html`<a class="buy" href="${url}" rel="noopener">Открыть в Telegram</a>`;

/** Покупатель с меткой уже купил этот товар: повторной оплаты нет, только вход в бота. */
export function alreadyBoughtPage(deps: Deps, code: string): Response {
  return page(deps, {
    title: 'Уже куплено',
    private: true,
    body: html`<div class="msg"><h1>Уже куплено</h1><p class="lead">Этот продукт уже есть у вас. Файлы лежат в чате с ботом.</p>${
      TELEGRAM_BUTTON(botStartUrl(deps.appLink, code))}<a class="alt" href="/">На главную</a></div>`,
  });
}

/** Куда Prodamus возвращает после оплаты: код привязки уже проверен. title — название товара, если он ещё есть. stale — оплата не подтверждается слишком давно. */
export function paidPage(deps: Deps, payment: Payment, title: string | null, code: string, stale = false): Response {
  if (stale && payment.status === 'pending') {
    return page(deps, {
      title: 'Оплата не подтвердилась',
      private: true,
      body: html`<div class="msg"><h1>Оплата пока не подтвердилась</h1>${title && html`<p class="note">${title}</p>`}<p class="lead">Оплата пока не подтвердилась. Если деньги списались, напишите продавцу: мы проверим и пришлём файлы.</p><a class="buy" href="/terms">Контакты продавца</a><a class="alt" href="/">На главную</a></div>`,
    });
  }
  const paid = payment.status === 'paid';
  const lead = payment.userId !== null
    ? 'Файлы придут в чат с ботом.'
    : paid
      ? 'Откройте бота в Telegram: файлы придут в чат. Если вы указали почту, письмо с той же ссылкой придёт и туда.'
      : 'Обычно это занимает меньше минуты, страница обновится сама. Когда оплата подтвердится, откройте бота в Telegram: файлы придут в чат.';
  const head = paid ? 'Оплата прошла' : 'Ждём подтверждения';
  return page(deps, {
    title: head,
    private: true,
    refresh: payment.status === 'pending' ? 5 : undefined,
    body: html`<div class="msg"><h1>${head}</h1>${title && html`<p class="note">${title}</p>`}<p class="lead">${lead}</p>${
      TELEGRAM_BUTTON(botStartUrl(deps.appLink, code))}<p class="note">Не пришли файлы? <a href="/restore">Восстановить доступ по почте</a></p><a class="alt" href="/">На главную</a></div>`,
  });
}

/** Форма восстановления доступа. error — подсказка для неверного адреса; email возвращается в поле только при ошибке. */
export function restorePage(deps: Deps, o: { error?: boolean; email?: string } = {}): Response {
  return page(deps, {
    title: 'Восстановить доступ',
    status: o.error ? 400 : 200,
    private: true,
    body: html`<div class="msg"><h1>Восстановить доступ</h1><p class="lead">Укажите почту, на которую оплачивали покупку: мы отправим ссылки на файлы.</p>
<form method="post" action="/restore">
<label for="email">Почта</label>
<input id="email" type="email" name="email" value="${o.email ?? ''}" autocomplete="email" required${o.error && html` aria-invalid="true" aria-describedby="err"`}>
${o.error && html`<p class="err" id="err">Проверьте адрес почты</p>`}
<button class="buy">Отправить письмо</button>
</form><a class="alt" href="/">На главную</a></div>`,
  });
}

/** Ответ на любой верный адрес: одинаков, есть покупки или нет, ушло письмо или нет. */
export const restoreSentPage = (deps: Deps) =>
  page(deps, {
    title: 'Проверьте почту',
    private: true,
    body: html`<div class="msg"><h1>Проверьте почту</h1><p class="lead">Если такая покупка есть, письмо придёт в течение нескольких минут. Загляните и в папку «Спам».</p><a class="buy" href="/">На главную</a></div>`,
  });

export const notFoundPage = (deps: Deps) =>
  page(deps, { title: 'Страница не найдена', status: 404, body: message('Страница не найдена', 'Возможно, продукт сняли с продажи или в адресе ошибка.') });

export const errorPage = (deps: Deps) =>
  page(deps, { title: 'Что-то сломалось', status: 500, private: true, body: message('Что-то сломалось', 'Мы уже записали ошибку. Попробуйте открыть страницу ещё раз через минуту.') });

export function methodNotAllowedPage(deps: Deps): Response {
  const res = page(deps, { title: 'Так открыть нельзя', status: 405, private: true, body: message('Так открыть нельзя', 'Откройте страницу по обычной ссылке.') });
  res.headers.set('allow', 'GET, HEAD');
  return res;
}

/** База не настроена: полных deps ещё нет. */
export const unavailablePage = (siteUrl: string | null) =>
  page({ siteUrl, prodamus: { shopUrl: '', secret: '' } }, {
    title: 'Сайт временно недоступен',
    status: 503,
    private: true,
    body: message('Сайт временно недоступен', 'Попробуйте зайти чуть позже.'),
  });

// Каркас страниц сайта: экранирование, стили, заголовки ответа. Без JavaScript.
import type { Deps } from '../deps';

/** Готовая разметка: вставляется как есть. Создавать только из своего текста, данные вставлять через html``. */
export class Html {
  constructor(readonly value: string) {}
}

const ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function render(v: unknown): string {
  if (v instanceof Html) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return String(v).replace(/[&<>"']/g, (c) => ESCAPE[c]);
}

/** Шаблон разметки: строки экранируются (и в тексте, и в атрибутах в кавычках), Html — нет, массивы склеиваются. */
export function html(parts: TemplateStringsArray, ...values: unknown[]): Html {
  return new Html(parts.reduce((out, part, i) => out + render(values[i - 1]) + part));
}

/** Цвета и радиусы приложения (src/styles.css); серый, ссылки и кнопки чуть контрастнее: на сайте нет темы Telegram. */
const CSS = `
:root{color-scheme:light dark;--bg:#efeff4;--sec:#fff;--text:#000;--hint:#66666c;--link:#0062cc;--btn:#1c73b8;--sep:#c8c7cc80;--danger:#d3281e;--ph:#dfe6ee}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1d;--sec:#2c2c2e;--text:#fff;--hint:#a6a6ac;--link:#6ea8ff;--btn:#2b6fd8;--sep:#48484b;--ph:#353a43}}
*{box-sizing:border-box;margin:0;padding:0}
body{min-height:100vh;display:flex;flex-direction:column;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;overflow-wrap:anywhere}
a{color:var(--link)}
:focus-visible{outline:3px solid var(--link);outline-offset:2px;border-radius:6px}
ul{list-style:none}
img{display:block;width:100%;height:100%}
header,main,footer{width:100%;max-width:1120px;margin:0 auto;padding:0 16px}
header{padding-top:14px;padding-bottom:14px}
main{flex:1}
.brand{display:inline-block;padding:4px 0;font-size:20px;font-weight:800;letter-spacing:-.02em;color:var(--text);text-decoration:none}
footer{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:40px;padding-top:16px;padding-bottom:28px;font-size:14px}
footer a{padding:6px 0}
h1{font-size:28px;font-weight:800;line-height:1.15;letter-spacing:-.02em;text-wrap:balance}
h2{font-size:20px;font-weight:700;line-height:1.25;letter-spacing:-.01em;margin:32px 0 10px}
.lead,.sub{color:var(--hint)}
.lead{margin-top:6px}
.sub{font-size:14px;margin:-6px 0 10px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
.chips a{display:block;padding:8px 14px;border-radius:18px;background:var(--sec);color:var(--text);font-size:14px;text-decoration:none}
.chips a[aria-current]{background:var(--btn);color:#fff}
.grid{background:var(--sec);border-radius:12px;overflow:hidden}
.vh+.grid,nav+.lead{margin-top:20px}
.card{display:flex;gap:12px;align-items:center;padding:10px 12px;color:inherit;text-decoration:none}
.grid .card:focus-visible{outline-offset:-3px}
.grid li+li{border-top:1px solid var(--sep)}
.cv{flex:none;width:76px;aspect-ratio:1;border-radius:10px;overflow:hidden;background:var(--ph)}
.cv img{object-fit:cover}
.ph{display:grid;place-items:center;height:100%;color:var(--hint);font-size:12px;font-weight:600}
.x{min-width:0}
.n{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:15px;line-height:1.3}
.pr{display:block;margin-top:4px;font-weight:700}
.pr s,.price s{color:var(--hint);font-weight:400}
.pr s{margin-left:6px;font-size:13px}
.pr b,s,.nb{white-space:nowrap}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.pager{display:flex;gap:10px;margin-top:20px}
.pager a{padding:11px 20px;border-radius:12px;background:var(--sec);text-decoration:none}
.pager a[rel=next]{margin-left:auto}
.block{padding:16px;border-radius:12px;background:var(--sec)}
.back{display:inline-block;padding:4px 0;margin-bottom:8px;text-decoration:none}
.p,.about{display:grid;gap:12px}
.hero{aspect-ratio:4/3;border-radius:16px;overflow:hidden;background:var(--ph)}
.hero img{object-fit:contain}
.hero .ph{font-size:20px}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.tags li{padding:3px 9px;border-radius:7px;background:var(--bg);color:var(--hint);font-size:13px}
.price{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:14px}
.price b{font-size:28px;font-weight:800;white-space:nowrap}
.price em{padding:2px 7px;border-radius:7px;background:var(--danger);color:#fff;font-size:13px;font-style:normal;font-weight:700}
.buy{display:block;width:100%;margin-top:14px;padding:14px 16px;border:0;border-radius:12px;background:var(--btn);color:#fff;font:inherit;font-size:17px;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
.buy:hover{filter:brightness(1.08)}
.soon{margin-top:14px;font-weight:600}
.note{margin-top:10px;font-size:14px;color:var(--hint)}
.block>h2:first-child{margin-top:0}
.pre{white-space:pre-wrap}
.shots{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.shots a{aspect-ratio:3/4;border-radius:12px;overflow:hidden;background:var(--ph)}
.shots img{object-fit:cover}
.doc{max-width:720px}
.doc h2{margin:24px 0 6px;font-size:18px}
.doc .block{margin-top:16px}
.doc .block>h2:first-child{margin-top:0}
.doc p+p{margin-top:8px}
.msg{max-width:520px;margin:8vh auto;text-align:center}
.msg .buy{display:inline-block;width:auto;margin-top:20px;padding-inline:28px}
.msg .alt{display:block;width:fit-content;margin:16px auto 0;padding:6px 0}
.msg form{margin-top:20px;text-align:left}
.msg label{display:block;margin-bottom:6px;font-size:14px;color:var(--hint)}
.msg input{display:block;width:100%;padding:13px 14px;border:1px solid var(--sep);border-radius:12px;background:var(--sec);color:var(--text);font:inherit}
.msg .err{margin-top:8px;color:var(--danger);font-size:14px}
.msg form .buy{display:block;width:100%}
@media (min-width:640px){
h1{font-size:36px}
h2{font-size:22px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px 16px;background:none;border-radius:0;overflow:visible}
.grid li+li{border:0}
.card{display:block;padding:0}
.grid .card:focus-visible{outline-offset:4px}
.cv{display:block;width:auto;aspect-ratio:3/4;border-radius:12px}
.x{display:block;margin-top:8px}
.ph{font-size:15px}
.card:hover .n{color:var(--link)}
}
@media (min-width:900px){
.grid{grid-template-columns:repeat(6,minmax(0,1fr))}
.p{grid-template-columns:minmax(0,1fr) 380px;gap:16px 24px;align-items:start}
.side{grid-column:2;grid-row:1/span 2;position:sticky;top:16px}
.side h1{font-size:28px}
.block{padding:20px}
}
`;

/** Источник формы оплаты для CSP: без него Chrome не пустит форму «Купить» дальше нашего сайта. */
function shopOrigin(shopUrl: string): string {
  try {
    const u = new URL(shopUrl);
    return u.protocol === 'https:' || u.protocol === 'http:' ? ` ${u.origin}` : '';
  } catch {
    return '';
  }
}

/** Закрытая страница: не кешируется и не индексируется. */
const PRIVATE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };

export type PageOptions = {
  title: string;
  description?: string;
  /** Путь картинки на сайте для Open Graph. */
  image?: string;
  body: Html;
  status?: number;
  /** Через сколько секунд браузер сам обновит страницу. */
  refresh?: number;
  /** Не кешировать и не индексировать (страницы сбоя). Адреса с меткой или кодом закрывает обработчик: makePrivate. */
  private?: boolean;
  /** Путь страницы для канонического адреса; без него адреса нет. */
  path?: string;
};

/** Ответ с полной страницей. Абсолютные адреса строятся от siteUrl, а не от хоста запроса. */
export function page(deps: Pick<Deps, 'siteUrl' | 'prodamus'>, o: PageOptions): Response {
  const abs = (path: string | undefined) => (path && deps.siteUrl ? new URL(path, deps.siteUrl).href : null);
  const url = abs(o.path);
  const image = abs(o.image);
  const doc = html`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title} · Полка</title>
${o.description && html`<meta name="description" content="${o.description}">
<meta property="og:description" content="${o.description}">`}
<meta property="og:title" content="${o.title}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Полка">
${image && html`<meta property="og:image" content="${image}">`}
${url && html`<link rel="canonical" href="${url}">
<meta property="og:url" content="${url}">`}
${o.refresh && html`<meta http-equiv="refresh" content="${o.refresh}">`}
<style>${new Html(CSS)}</style>
</head>
<body>
<header><a class="brand" href="/">Полка</a></header>
<main>${o.body}</main>
<footer><a href="/terms">Оферта</a><a href="/privacy">Политика конфиденциальности</a></footer>
</body>
</html>`;
  return new Response(doc.value, {
    status: o.status ?? 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      ...(o.private ? PRIVATE : { 'cache-control': 'public, max-age=60' }),
      'x-content-type-options': 'nosniff',
      // same-origin, а не no-referrer: при no-referrer браузеры шлют на форму Origin: null, и проверка Origin в checkout.ts отказала бы всем.
      // Другим сайтам (в том числе Prodamus) Referer по-прежнему не уходит, поэтому ?u= остаётся закрытой.
      'referrer-policy': 'same-origin',
      'content-security-policy':
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; " +
        `form-action 'self'${shopOrigin(deps.prodamus.shopUrl)}`,
    },
  });
}

/** Закрывает готовый ответ от кеша и поиска. */
export function makePrivate(res: Response): Response {
  for (const [k, v] of Object.entries(PRIVATE)) res.headers.set(k, v);
  return res;
}

/** На HEAD отвечаем теми же статусом и заголовками, но без тела. */
export const reply = (req: Request, res: Response): Response => (req.method === 'HEAD' ? new Response(null, res) : res);

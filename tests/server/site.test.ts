// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { DISCLAIMER } from '../../server/routes/catalog';
import type { Deps } from '../../server/deps';
import { userTag } from '../../server/links';
import type { ProductRow } from '../../server/repo';
import { makeSiteHandler } from '../../server/site/handler';
import { html, Html } from '../../server/site/html';
import { author, DAY, id, NOW, prod } from './engagement-setup';
import { marketSetup } from './market-setup';

const SITE = 'https://polka.test';
const OWN = id(1);

function site(over: Partial<Deps> = {}) {
  const { repo, deps } = marketSetup({ siteUrl: SITE });
  const handle = makeSiteHandler({ ...deps, ...over });
  const get = (path: string, method = 'GET') => handle(new Request('http://other.host' + path, { method }));
  const text = async (path: string) => (await get(path)).text();
  const add = (over: Partial<ProductRow> & { id: string }) => repo.createProduct(prod(over));
  return { repo, get, text, add };
}

/** Видимый текст: разметка убрана, чтобы проверять фразы со ссылками внутри. */
const plain = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const count = (h: string, s: string) => h.split(s).length - 1;

/** Товары, которых на сайте быть не должно: черновик, заблокированный и товар автора с истёкшим сроком. Самые новые. */
const HIDDEN = [id(901), id(902), id(903)];
async function addHidden(repo: ReturnType<typeof site>['repo'], over: Partial<ProductRow> = {}) {
  await repo.upsertAuthor(author(6, NOW));
  const base = { title: 'Скрытый', createdAt: NOW, ...over };
  await repo.createProduct(prod({ ...base, id: HIDDEN[0], status: 'draft' }));
  await repo.createProduct(prod({ ...base, id: HIDDEN[1], status: 'blocked' }));
  await repo.createProduct(prod({ ...base, id: HIDDEN[2], authorId: 6, kind: 'external', buyUrl: 'https://example.com/pay' }));
}
const cards = (h: string) => count(h, '<a class="card"');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('html``', () => {
  test('строки экранируются, Html и массивы Html — нет, пустые значения пропадают', () => {
    const out = html`<a title="${`<&>"'`}">${[html`<b>${'<'}</b>`, '>']}${null}${undefined}${false}${0}</a>`;
    expect(out).toBeInstanceOf(Html);
    expect(out.value).toBe('<a title="&lt;&amp;&gt;&quot;&#39;"><b>&lt;</b>&gt;0</a>');
  });
});

describe('страница товара', () => {
  test('название с разметкой экранируется', async () => {
    const s = site();
    const evil = `<script>alert(1)</script>"'`;
    await s.add({ id: OWN, title: evil, summary: evil, description: evil });
    for (const path of [`/p/${OWN}`, '/']) {
      const t = await s.text(path);
      expect(t).not.toContain('<script');
      expect(t).not.toContain(`"'`);
      expect(t).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;');
    }
  });

  test('имя автора и имя покупателя с разметкой экранируются', async () => {
    const s = site();
    await s.repo.upsertAuthor({ ...author(5, NOW + DAY), displayName: '<b>Автор</b>' });
    await s.add({ id: id(2), authorId: 5, kind: 'external', buyUrl: 'https://example.com/pay' });
    expect(await s.text(`/p/${id(2)}`)).toContain('&lt;b&gt;Автор&lt;/b&gt;');

    await s.add({ id: OWN });
    await s.repo.ensureUser({ id: 7, name: '<img src=x>', username: null, source: null });
    expect(await s.text(`/p/${OWN}?u=${await userTag('ls', 7, NOW)}`)).toContain('Доступ получит Telegram: &lt;img src=x&gt;');
  });

  test('свой товар за 490: форма покупки без скриптов', async () => {
    const s = site();
    await s.add({ id: OWN, price: 490 });
    const r = await s.get(`/p/${OWN}`);
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(plain(t)).toContain('Купить за 490 ₽');
    expect(t).toContain('<span class="nb">490 ₽</span></button>'); // цена на кнопке не рвётся
    expect(t).toContain('action="/checkout"');
    expect(t).toContain(`name="product" value="${OWN}"`);
    expect(t).not.toContain('name="u"');
    expect(t).not.toContain('<script');
    expect(t).not.toContain(DISCLAIMER);
    expect(plain(t)).toContain('Нажимая «Купить», вы принимаете оферту');
    expect(count(t, '<h1')).toBe(1);
  });

  test('тысячи отделены пробелом, старая цена видна только когда она больше', async () => {
    const s = site();
    await s.add({ id: OWN, price: 1490, oldPrice: 12900 });
    await s.add({ id: id(2), price: 500, oldPrice: 400 });
    const t = await s.text(`/p/${OWN}`);
    expect(plain(t)).toContain('Купить за 1 490 ₽');
    expect(t).toContain('12 900 ₽');
    expect(await s.text(`/p/${id(2)}`)).not.toContain('400 ₽');
  });

  test('скидка меньше половины процента: без значка «−0%»', async () => {
    const s = site();
    await s.add({ id: OWN, price: 999, oldPrice: 1000 });
    await s.add({ id: id(2), price: 750, oldPrice: 1000 });
    const t = await s.text(`/p/${OWN}`);
    expect(t).toContain('1 000 ₽');
    expect(t).not.toContain('<em>');
    expect(await s.text(`/p/${id(2)}`)).toContain('<em>−25%</em>');
  });

  test('свой товар с ценой 0: старой цены нет ни на карточке, ни на странице', async () => {
    const s = site();
    await s.add({ id: OWN, price: 0, oldPrice: 900 });
    for (const path of ['/', `/p/${OWN}`]) {
      const t = await s.text(path);
      expect(t).toContain('Скоро в продаже');
      expect(t).not.toContain('900 ₽');
    }
  });

  test('продажи закрыты, цена 0 или нет файлов: «Скоро в продаже» без формы', async () => {
    const closed = site({ salesOpen: false });
    await closed.add({ id: OWN });
    const open = site();
    await open.add({ id: OWN, price: 0 });
    await open.add({ id: id(2), fileIds: [] });
    for (const t of [await closed.text(`/p/${OWN}`), await open.text(`/p/${OWN}`), await open.text(`/p/${id(2)}`)]) {
      expect(t).toContain('Скоро в продаже');
      expect(t).not.toContain('action="/checkout"');
    }
    expect(await open.text(`/p/${OWN}`)).not.toContain('>0 ₽');
  });

  test('товар автора: ссылка автора и дисклеймер, формы нет', async () => {
    const s = site();
    await s.repo.upsertAuthor(author(5, NOW + DAY));
    await s.add({ id: OWN, authorId: 5, kind: 'external', buyUrl: 'https://example.com/pay' });
    const t = await s.text(`/p/${OWN}`);
    expect(t).toMatch(/<a [^>]*href="https:\/\/example\.com\/pay" rel="noopener nofollow">Купить у автора<\/a>/);
    expect(t).toContain(DISCLAIMER);
    expect(t).toContain('Автор5');
    expect(t).not.toContain('action="/checkout"');
  });

  test.each(['javascript:alert(1)', 'http://example.com/pay', 'не ссылка', null])('ссылка автора не https (%s): не показывается', async (buyUrl) => {
    const s = site();
    await s.repo.upsertAuthor(author(5, NOW + DAY));
    await s.add({ id: OWN, authorId: 5, kind: 'external', buyUrl });
    const t = await s.text(`/p/${OWN}`);
    expect(t).not.toContain('Купить у автора');
    if (buyUrl) expect(t).not.toContain(buyUrl);
    expect(t).toContain(DISCLAIMER);
  });

  test('черновик, заблокированный, автор с истёкшим сроком, нет товара, не uuid: 404 со ссылкой на главную', async () => {
    const s = site();
    await s.repo.upsertAuthor(author(5, NOW));
    await s.add({ id: id(1), status: 'draft' });
    await s.add({ id: id(2), status: 'blocked' });
    await s.add({ id: id(3), authorId: 5, kind: 'external', buyUrl: 'https://example.com/pay' });
    for (const p of [id(1), id(2), id(3), id(4), 'abc', '%zz', '']) {
      const r = await s.get(`/p/${p}`);
      expect([p, r.status]).toEqual([p, 404]);
      expect(await r.text()).toContain('href="/"');
    }
  });

  test('Open Graph: название, описание и обложка с адресом сайта, а не хоста запроса', async () => {
    const s = site();
    const cover = `/api/img/admin/${id(9)}.jpg`;
    await s.add({ id: OWN, title: 'Сон "без слёз"', summary: 'Коротко о сне', coverUrl: cover });
    const t = await s.text(`/p/${OWN}`);
    expect(t).toContain('<meta property="og:title" content="Сон &quot;без слёз&quot;">');
    expect(t).toContain('<meta property="og:description" content="Коротко о сне">');
    expect(t).toContain(`<meta property="og:image" content="${SITE}${cover}">`);
    expect(t).toContain(`<link rel="canonical" href="${SITE}/p/${OWN}">`);
    expect(t).not.toContain('other.host');
    expect(t).toContain(`<img src="${cover}" alt="Обложка: Сон &quot;без слёз&quot;">`);
  });

  test('без обложки — заглушка с форматом, чужая картинка не подключается', async () => {
    const s = site();
    await s.add({ id: OWN, format: 'table' });
    await s.add({ id: id(2), format: 'audio', coverUrl: 'https://evil.example/x.png' });
    const t = await s.text(`/p/${OWN}`);
    expect(t).not.toContain('<img');
    expect(t).not.toContain('og:image');
    expect(t).toContain('Таблица');
    expect(await s.text(`/p/${id(2)}`)).not.toContain('evil.example');
  });
});

describe('метка ?u=', () => {
  async function withAnna() {
    const s = site();
    await s.add({ id: OWN, price: 490 });
    await s.repo.ensureUser({ id: 7, name: 'Анна', username: null, source: null });
    return s;
  }

  test('верная: имя, «Это не я» без метки, скрытое поле, no-store и noindex', async () => {
    const s = await withAnna();
    const tag = await userTag('ls', 7, NOW);
    const r = await s.get(`/p/${OWN}?u=${tag}`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const t = await r.text();
    expect(t).toContain('Доступ получит Telegram: Анна');
    expect(t).toContain(`<a href="/p/${OWN}">Это не я</a>`);
    expect(t).toContain(`name="u" value="${tag}"`);
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
  });

  test('любой адрес с u или c, даже 404 и HEAD: no-store и noindex; без них — обычный кеш', async () => {
    const s = await withAnna();
    await s.add({ id: id(2), status: 'draft' });
    const tag = await userTag('ls', 7, NOW);
    for (const [path, status] of [[`/p/${id(2)}?u=${tag}`, 404], [`/p/abc?u=${tag}`, 404], [`/nope?u=${tag}`, 404], [`/?u=${tag}`, 200], ['/terms?u=', 200], ['/?c=x', 200], [`/p/${OWN}?c=x`, 200]] as const) {
      for (const method of ['GET', 'HEAD']) {
        const r = await s.get(path, method);
        expect([path, r.status, r.headers.get('cache-control'), r.headers.get('x-robots-tag')]).toEqual([path, status, 'no-store', 'noindex']);
      }
    }
    const open = await s.get(`/p/${OWN}`);
    expect(open.headers.get('cache-control')).toBe('public, max-age=60');
    expect(open.headers.get('x-robots-tag')).toBeNull();
  });

  test('просроченная, поддельная и чужого неизвестного пользователя: обычная страница', async () => {
    const s = await withAnna();
    const valid = await userTag('ls', 7, NOW);
    for (const tag of [await userTag('ls', 7, NOW - 3601), valid.slice(0, -1) + (valid.endsWith('A') ? 'B' : 'A'), await userTag('ls', 8, NOW), '', 'x"><b>']) {
      const r = await s.get(`/p/${OWN}?u=${encodeURIComponent(tag)}`);
      expect(r.status).toBe(200);
      const t = await r.text();
      expect(plain(t)).toContain('Купить за 490 ₽');
      expect(t).not.toContain('Доступ получит');
      expect(t).not.toContain('Анна');
      expect(t).not.toContain('name="u"');
      if (tag) expect(t).not.toContain(tag);
    }
  });

  test('у товара автора имя не показывается: доступ выдаёт автор', async () => {
    const s = await withAnna();
    await s.repo.upsertAuthor(author(5, NOW + DAY));
    await s.add({ id: id(2), authorId: 5, kind: 'external', buyUrl: 'https://example.com/pay' });
    const r = await s.get(`/p/${id(2)}?u=${await userTag('ls', 7, NOW)}`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.text()).not.toContain('Доступ получит');
  });
});

describe('главная и разделы', () => {
  const SEC = id(100);

  test('пустой каталог', async () => {
    const r = await site().get('/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('Скоро здесь появятся продукты');
  });

  test('12 новинок, новые первыми; карточка с ценой и ленивой обложкой; невидимых нет', async () => {
    const s = site();
    for (let i = 1; i <= 15; i++) await s.add({ id: id(i), title: `Товар №${i}.`, createdAt: NOW - 1000 + i, price: 1490, oldPrice: 1990, coverUrl: `/api/img/admin/${id(i)}.jpg` });
    await addHidden(s.repo);
    const t = await s.text('/');
    expect(cards(t)).toBe(12);
    expect(t.indexOf('Товар №15.')).toBeLessThan(t.indexOf('Товар №14.'));
    expect(t).toContain('Товар №4.');
    expect(t).not.toContain('Товар №3.');
    expect(t).not.toContain('Скрытый');
    expect(t).toContain(`<a class="card" href="/p/${id(15)}">`);
    expect(t).toContain(`<img src="/api/img/admin/${id(15)}.jpg" alt="" loading="lazy">`);
    expect(t).toContain('1 490 ₽');
    expect(t).toContain('1 990 ₽');
    expect(count(t, '<h1')).toBe(1);
  });

  test('до 6 подборок по 6 видимых товаров, пустые подборки пропускаются', async () => {
    const s = site();
    for (let i = 1; i <= 8; i++) await s.add({ id: id(i) });
    await addHidden(s.repo);
    await s.repo.createCollection({ id: id(200), title: 'Пустая', description: '', sort: 0, productIds: HIDDEN });
    for (let i = 1; i <= 7; i++) {
      await s.repo.createCollection({ id: id(200 + i), title: `Подборка ${i}`, description: 'О подборке', sort: i, productIds: [...HIDDEN, ...[1, 2, 3, 4, 5, 6, 7, 8].map(id)] });
    }
    const t = await s.text('/');
    expect(cards(t)).toBe(8 + 6 * 6);
    expect(t).toContain('Подборка 6');
    expect(t).not.toContain('Подборка 7');
    expect(t).not.toContain('Пустая');
    expect(t).not.toContain('Скрытый');
  });

  async function withSection(n: number) {
    const s = site();
    await s.repo.createSection({ id: SEC, title: 'Дети & сон', emoji: '🧸', sort: 1 });
    for (let i = 1; i <= n; i++) await s.add({ id: id(i), title: `Товар №${i}.`, sectionId: SEC, createdAt: NOW - 1000 + i });
    await s.add({ id: id(99), title: 'Из другого раздела' });
    await addHidden(s.repo, { sectionId: SEC });
    return s;
  }

  test('раздел: ссылка с главной, по 20 товаров, «Дальше» и «Назад»', async () => {
    const s = await withSection(41);
    expect(await s.text('/')).toContain(`href="/?section=${SEC}"`);

    const p1 = await s.text(`/?section=${SEC}`);
    expect(p1).toMatch(/<h1[^>]*>Дети &amp; сон<\/h1>/);
    expect(cards(p1)).toBe(20);
    expect(p1).not.toContain('Из другого раздела');
    expect(p1).not.toContain('Скрытый');
    expect(p1).toContain(`href="/?section=${SEC}&amp;page=2"`);
    expect(p1).toContain('Дальше');
    expect(p1).not.toContain('Назад');

    const p2 = await s.text(`/?section=${SEC}&page=2`);
    expect(cards(p2)).toBe(20);
    expect(p2).toContain('Товар №21.');
    expect(p2).toMatch(new RegExp(`href="/\\?section=${SEC}"[^>]*>Назад`));
    expect(p2).toContain(`href="/?section=${SEC}&amp;page=3"`);
    expect(p2).toContain(`<link rel="canonical" href="${SITE}/?section=${SEC}&amp;page=2">`);

    const p3 = await s.text(`/?section=${SEC}&page=3`);
    expect(cards(p3)).toBe(1);
    expect(p3).not.toContain('Дальше');
  });

  test('ровно 20 товаров: одна страница', async () => {
    const s = await withSection(20);
    expect(await s.text(`/?section=${SEC}`)).not.toContain('Дальше');
    expect((await s.get(`/?section=${SEC}&page=2`)).status).toBe(404);
  });

  test('раздел неизвестный или не uuid, страница за концом: 404; кривой номер страницы: первая', async () => {
    const s = await withSection(21);
    for (const q of [`section=${id(101)}`, 'section=abc', 'section=', `section=${SEC}&page=3`, `section=${SEC}&page=99999999999999999999999`]) {
      expect([q, (await s.get(`/?${q}`)).status]).toEqual([q, 404]);
    }
    for (const page of ['0', '-1', 'abc', '1.5', '']) {
      const r = await s.get(`/?section=${SEC}&page=${page}`);
      expect([page, r.status]).toEqual([page, 200]);
      expect(await r.text()).toContain('Товар №21.');
    }
  });

  test('пустой раздел — страница, а не 404', async () => {
    const s = await withSection(0);
    const r = await s.get(`/?section=${SEC}`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('В этом разделе пока пусто');
  });

  /** Разные русские названия и случайные адреса: такие страницы сжимаются хуже, чем одинаковые. */
  const WORDS = 'сон малыш вечер план таблица бюджет семья деньги курс уроки нейросеть отчёт тело осанка завтрак меню стиль гардероб работа письмо клиент запуск продажи блог рилс сценарий привычка неделя месяц дом порядок ремонт сад отпуск маршрут язык чтение школа экзамен память'.split(' ');
  const longTitle = (n: number) => Array.from({ length: 16 }, (_, k) => WORDS[(n * (k + 3) + k * k * 7) % WORDS.length]).join(' ').slice(0, 120);

  test('главная при 1000 товаров укладывается в 14 КБ', async () => {
    const s = site();
    const ids = Array.from({ length: 1000 }, () => crypto.randomUUID());
    for (const [i, pid] of ids.entries()) {
      await s.add({ id: pid, title: longTitle(i), price: 100 + i, oldPrice: 2000 + i, createdAt: NOW - i, coverUrl: `/api/img/admin/${crypto.randomUUID()}.jpg` });
    }
    for (let i = 0; i < 20; i++) await s.repo.createSection({ id: crypto.randomUUID(), title: `${WORDS[i]} и ${WORDS[i + 9]}`, emoji: '🧸', sort: i });
    for (let i = 0; i < 8; i++) {
      await s.repo.createCollection({ id: crypto.randomUUID(), title: longTitle(i + 50).slice(0, 60), description: longTitle(i + 70), sort: i, productIds: ids.slice(20 + i * 6, 40 + i * 6) });
    }
    const t = await s.text('/');
    expect(cards(t)).toBe(48);
    expect(gzipSync(t).length).toBeLessThanOrEqual(14 * 1024);
  });

  test('товар с самым длинным описанием укладывается в 14 КБ', async () => {
    const s = site();
    const description = Array.from({ length: 60 }, (_, i) => longTitle(i * 13 + 1)).join('\n').slice(0, 5000);
    await s.add({ id: OWN, title: longTitle(3), summary: longTitle(4).repeat(3).slice(0, 300), description });
    expect(gzipSync(await s.text(`/p/${OWN}`)).length).toBeLessThanOrEqual(14 * 1024);
  });
});

describe('документы', () => {
  test('данные продавца из sellerInfo экранируются', async () => {
    const s = site({ sellerInfo: 'ИП <Иванова>\nhello@polka.test' });
    for (const path of ['/terms', '/privacy']) {
      const t = await s.text(path);
      expect(t).toContain('ИП &lt;Иванова&gt;\nhello@polka.test');
      expect(t).not.toContain('Данные продавца будут указаны');
      expect(count(t, '<h1')).toBe(1);
    }
  });

  test('без sellerInfo — честная фраза; пометок юристу на странице нет', async () => {
    const s = site();
    for (const path of ['/terms', '/privacy']) {
      const t = await s.text(path);
      expect(t).toContain('Данные продавца будут указаны до начала продаж');
      expect(t).not.toMatch(/юрист|черновик|undefined|null/i);
    }
    expect(await s.text('/terms')).toContain('Prodamus');
    const privacy = await s.text('/privacy');
    expect(privacy).toContain('отпечаток');
    expect(privacy).toContain('рассылки «Полки»');
    expect(privacy).toContain('заблокируйте бота');
    expect(privacy).toContain('Отпечаток сетевого адреса');
  });

  test('подвал любой страницы ведёт на оферту и политику', async () => {
    const s = site();
    await s.add({ id: OWN });
    for (const path of ['/', `/p/${OWN}`, '/terms', '/nope']) {
      const footer = /<footer[\s\S]*<\/footer>/.exec(await s.text(path))?.[0] ?? '';
      expect(footer).toContain('href="/terms"');
      expect(footer).toContain('href="/privacy"');
    }
  });
});

describe('ответы', () => {
  const CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

  test('заголовки на страницах и ошибках', async () => {
    const s = site();
    await s.add({ id: OWN });
    for (const path of ['/', `/p/${OWN}`, '/terms', '/nope']) {
      const { headers } = await s.get(path);
      expect(headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('referrer-policy')).toBe('same-origin');
      expect(headers.get('content-security-policy')).toBe(`${CSP} https://shop.payform.ru`);
      expect(headers.get('cache-control')).toBe('public, max-age=60');
    }
  });

  test.each(['', 'не адрес', 'javascript:alert(1)'])("адрес Prodamus не разобран (%s): form-action только 'self'", async (shopUrl) => {
    const s = site({ prodamus: { shopUrl, secret: 'k' } });
    expect((await s.get('/')).headers.get('content-security-policy')).toBe(CSP);
  });

  test('HEAD — те же статус и заголовки без тела', async () => {
    const s = site();
    const r = await s.get('/', 'HEAD');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await r.text()).toBe('');
    expect((await s.get('/nope', 'HEAD')).status).toBe(404);
  });

  test.each(['POST', 'PUT', 'DELETE', 'OPTIONS'])('%s — 405', async (method) => {
    const r = await site().get('/', method);
    expect(r.status).toBe(405);
    expect(r.headers.get('allow')).toBe('GET, HEAD');
  });

  test('неизвестный адрес — 404 со ссылкой на главную', async () => {
    const r = await site().get('/nope');
    expect(r.status).toBe(404);
    expect(await r.text()).toContain('href="/"');
  });

  test('сбой — страница 500 без подробностей и запись в лог', async () => {
    const s = site();
    const err = new Error('секретная строка подключения');
    vi.spyOn(s.repo, 'listVisibleProducts').mockRejectedValue(err);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await s.get('/');
    expect(r.status).toBe(500);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.text()).not.toContain('секретная');
    expect(log).toHaveBeenCalledWith(expect.any(String), err);
  });
});

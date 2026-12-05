// @vitest-environment node
import { readFileSync } from 'node:fs';
import { isSiteHost, type Env } from '../../worker/index';

const ENV = { ALLOW_MEMORY_REPO: '1', SITE_URL: 'https://polka.test', LINK_SECRET: 'ls', PRODAMUS_SHOP_URL: 'https://shop.payform.ru/', APP_LINK: 'https://t.me/b/a' };

/** Worker кеширует настройки на изолят, поэтому каждому набору env — свой экземпляр модуля. */
async function worker(env: Partial<Env> = ENV) {
  vi.resetModules();
  const { default: w } = await import('../../worker/index');
  const assets = vi.fn(async (_req: Request) => new Response('<div id="root"></div>', { headers: { 'content-type': 'text/html' } }));
  const get = (url: string, init?: RequestInit) => w.fetch(new Request(url, init), { ...env, ASSETS: { fetch: assets } } as unknown as Env);
  return { assets, get };
}

afterEach(() => {
  vi.restoreAllMocks();
});

test('isSiteHost: только хост сайта, порт учитывается', () => {
  const is = (url: string, siteUrl: string | null) => isSiteHost(new URL(url), siteUrl);
  expect(is('https://polka.test/p/1', 'https://polka.test')).toBe(true);
  expect(is('http://site.localhost:5173/', 'http://site.localhost:5173')).toBe(true);
  expect(is('http://site.localhost:5174/', 'http://site.localhost:5173')).toBe(false);
  expect(is('https://app.polka.test/', 'https://polka.test')).toBe(false);
  expect(is('https://x.workers.dev/', 'https://polka.test')).toBe(false);
  expect(is('https://polka.test/', null)).toBe(false);
});

test('домен сайта: страницы сайта, а не приложение', async () => {
  const { assets, get } = await worker();
  const home = await get('https://polka.test/');
  expect(home.status).toBe(200);
  expect(await home.text()).toContain('Скоро здесь появятся продукты');
  expect((await get('https://polka.test/index.html')).status).toBe(404);
  expect(assets).not.toHaveBeenCalled();
});

test('/api/health на домене сайта — JSON, а не HTML', async () => {
  const { get } = await worker();
  const r = await get('https://polka.test/api/health');
  expect(r.headers.get('content-type')).toContain('application/json');
  expect(await r.json()).toEqual({ ok: true, repo: 'memory' });
});

test('другие хосты: API и приложение как раньше, запрос уходит в ASSETS без изменений', async () => {
  const { assets, get } = await worker();
  for (const url of ['https://app.polka.test/', 'https://app.polka.test/any/route?x=1', 'https://x.workers.dev/assets/index.js', 'https://app.polka.test/terms']) {
    expect(await (await get(url)).text()).toBe('<div id="root"></div>');
    expect(assets.mock.lastCall![0].url).toBe(url);
  }
  expect(assets).toHaveBeenCalledTimes(4);
  expect(await (await get('https://app.polka.test/api/health')).json()).toEqual({ ok: true, repo: 'memory' });
  expect(assets).toHaveBeenCalledTimes(4);
});

test('база не настроена: сайт отвечает 503 по-русски, приложение и API — как раньше', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { assets, get } = await worker({ ...ENV, ALLOW_MEMORY_REPO: undefined });
  const r = await get('https://polka.test/');
  expect(r.status).toBe(503);
  expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(r.headers.get('cache-control')).toBe('no-store');
  expect(await r.text()).toContain('Сайт временно недоступен');
  expect(await (await get('https://polka.test/', { method: 'HEAD' })).text()).toBe('');
  expect(await (await get('https://polka.test/api/health')).json()).toEqual({ ok: true, repo: 'none' });
  await get('https://app.polka.test/');
  expect(assets).toHaveBeenCalledTimes(1);
});

test('SITE_URL без LINK_SECRET: сайт выключен, на его домене приложение', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { assets, get } = await worker({ ...ENV, LINK_SECRET: '' });
  await get('https://polka.test/');
  await get('https://polka.test/');
  expect(assets).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledTimes(1); // настройка разбирается один раз на изолят
});

test('SELLER_INFO попадает в оферту', async () => {
  const { get } = await worker({ ...ENV, SELLER_INFO: 'ИП Иванова' });
  expect(await (await get('https://polka.test/terms')).text()).toContain('ИП Иванова');
});

test('wrangler.jsonc: Worker получает всё, кроме файлов приложения: иначе «/» на домене сайта отдаст приложение', () => {
  const { assets } = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  expect(assets.run_worker_first).toEqual(['/*', '!/assets/*']);
  expect(assets.not_found_handling).toBe('single-page-application');
});

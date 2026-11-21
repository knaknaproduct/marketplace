import { ApiError, api } from '../../src/lib/api';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.Telegram = { WebApp: { initData: 'user=1&hash=abc', ready() {}, expand() {} } } as never;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.Telegram;
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('шлёт x-init-data и возвращает JSON', async () => {
  fetchMock.mockResolvedValue(reply(200, { ok: 1 }));
  expect(await api<{ ok: number }>('/api/me')).toEqual({ ok: 1 });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/me');
  expect(new Headers(init.headers).get('x-init-data')).toBe('user=1&hash=abc');
});

test('сохраняет заголовки вызова и ставит content-type для JSON-тела', async () => {
  fetchMock.mockResolvedValue(reply(200, {}));
  await api('/api/x', { method: 'POST', body: JSON.stringify({ a: 1 }), headers: { 'x-extra': '1' } });
  const h = new Headers(fetchMock.mock.calls[0][1].headers);
  expect(h.get('x-extra')).toBe('1');
  expect(h.get('content-type')).toBe('application/json');
  expect(h.get('x-init-data')).toBe('user=1&hash=abc');
});

test('{ error } с не-2xx превращается в ApiError со status и message', async () => {
  fetchMock.mockResolvedValue(reply(404, { error: 'Не найдено' }));
  const err = await api('/api/products/1').catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ status: 404, message: 'Не найдено' });
});

test('не-JSON ответ с ошибкой даёт ApiError с общим текстом', async () => {
  fetchMock.mockResolvedValue(new Response('oops', { status: 502 }));
  const err = (await api('/api/x').catch((e) => e)) as ApiError;
  expect(err).toBeInstanceOf(ApiError);
  expect(err.status).toBe(502);
  expect(err.message).toBeTruthy();
});

test('204 даёт undefined', async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  expect(await api('/api/x', { method: 'DELETE' })).toBeUndefined();
});

import { act, renderHook, waitFor } from '@testing-library/react';
import { resetRouter, useRoute } from '../../src/lib/router';
import { resetMe } from '../../src/lib/me';

const fetchMock = vi.fn();
const bb = { show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn() };

const me = (startProduct: string | null) =>
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ id: 1, name: 'T', isAdmin: false, author: null, startProduct }), { status: 200 }),
  );

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  Object.values(bb).forEach((f) => f.mockClear());
  window.Telegram = { WebApp: { initData: 'x', ready() {}, expand() {}, BackButton: bb } } as never;
  resetMe();
  resetRouter();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.Telegram;
});

test('startProduct из /api/me открывает карточку поверх вкладки', async () => {
  me('x');
  const { result } = renderHook(() => useRoute());
  expect(result.current.route).toEqual({ tab: 'home' });
  await waitFor(() => expect(result.current.route).toEqual({ tab: 'home', screen: { name: 'product', id: 'x' } }));
});

test('startProduct=null оставляет главную', async () => {
  me(null);
  const { result } = renderHook(() => useRoute());
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await act(async () => {});
  expect(result.current.route).toEqual({ tab: 'home' });
});

test('back() с экрана возвращает на вкладку, кнопка «Назад» показывается только на экране', async () => {
  me(null);
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  expect(bb.hide).toHaveBeenCalled();
  expect(bb.show).not.toHaveBeenCalled();

  act(() => result.current.go({ tab: 'catalog', screen: { name: 'section', id: 's1' } }));
  expect(bb.show).toHaveBeenCalled();

  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'catalog' });
  expect(bb.hide).toHaveBeenCalledTimes(2);
});

test('нативная кнопка «Назад» вызывает back()', async () => {
  me(null);
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.go({ tab: 'profile', screen: { name: 'author' } }));
  const handler = bb.onClick.mock.calls.at(-1)![0] as () => void;
  act(() => handler());
  expect(result.current.route).toEqual({ tab: 'profile' });
});

test('back() на вкладке без экрана ничего не делает', async () => {
  me(null);
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'home' });
});

test('смена вкладки сбрасывает экран', async () => {
  me(null);
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.go({ tab: 'home', screen: { name: 'product', id: 'p' } }));
  act(() => result.current.go({ tab: 'favorites' }));
  expect(result.current.route).toEqual({ tab: 'favorites' });
});

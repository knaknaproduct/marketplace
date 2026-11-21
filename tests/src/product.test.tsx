import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Product } from '../../src/screens/Product';
import { cleanup, mockApi, mockTelegram, page } from './helpers';

const DISCLAIMER = 'Площадка не несёт ответственности за товары авторов. Покупка и оплата — напрямую у автора.';
const ext = (over = {}) =>
  page({ kind: 'external', authorId: 5, buyUrl: 'https://example.com/pay', price: 1500, author: { name: 'Илья', contactUrl: 'https://t.me/ilya' }, disclaimer: DISCLAIMER, ...over });

let tg: ReturnType<typeof mockTelegram>;
beforeEach(() => {
  tg = mockTelegram();
});
afterEach(cleanup);

const open = () => render(<Product id="p1" onOpen={() => {}} />);

test('own: «Купить за 990 ₽» → POST /buy и openLink(url)', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': page(), 'POST /api/products/p1/buy': { url: 'https://pay.example/1' } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Купить за 990 ₽' }));
  await waitFor(() => expect(tg.openLink).toHaveBeenCalledWith('https://pay.example/1'));
  expect(calls.some((c) => c.method === 'POST' && c.path === '/api/products/p1/buy')).toBe(true);
  expect(screen.queryByText(DISCLAIMER)).not.toBeInTheDocument();
});

test('own + purchased: «Получить файлы» вызывает resend, покупки нет', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': page({ purchased: true }), 'POST /api/purchases/p1/resend': { delivered: true } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Получить файлы' }));
  await screen.findByText(/Файлы отправлены/);
  expect(calls.some((c) => c.path === '/api/purchases/p1/resend')).toBe(true);
  expect(screen.queryByRole('button', { name: /Купить/ })).not.toBeInTheDocument();
});

test('own: недоставленные файлы после resend → подсказка про «Запустить»', async () => {
  mockApi({ 'GET /api/products/p1': page({ purchased: true }), 'POST /api/purchases/p1/resend': { delivered: false } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Получить файлы' }));
  await screen.findByText(/нажмите «Запустить»/);
});

test('external: «Купить у автора» шлёт buy_click и открывает buyUrl, виден дисклеймер и «Пожаловаться»', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': ext(), 'POST /api/events': null });
  open();
  expect(await screen.findByText(DISCLAIMER)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Пожаловаться' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Купить у автора' }));
  expect(tg.openLink).toHaveBeenCalledWith('https://example.com/pay');
  await waitFor(() => expect(calls.find((c) => c.path === '/api/events')?.body).toEqual({ productId: 'p1', type: 'buy_click' }));
  expect(calls.some((c) => c.path.endsWith('/buy'))).toBe(false); // платёж внешнего товара не создаётся
});

test('external с t.me-ссылкой открывается через openTelegramLink', async () => {
  mockApi({ 'GET /api/products/p1': ext({ buyUrl: 'https://t.me/ilya_shop' }), 'POST /api/events': null });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Купить у автора' }));
  expect(tg.openTelegramLink).toHaveBeenCalledWith('https://t.me/ilya_shop');
  expect(tg.openLink).not.toHaveBeenCalled();
});

test('«Поделиться» шлёт share и открывает t.me/share/url со ссылкой startapp=p_<id>', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': page(), 'POST /api/events': null });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Поделиться' }));
  await waitFor(() => expect(tg.openTelegramLink).toHaveBeenCalled());
  const url = new URL(tg.openTelegramLink.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe('https://t.me/share/url');
  expect(url.searchParams.get('url')).toBe('https://t.me/b/a?startapp=p_p1');
  expect(calls.find((c) => c.path === '/api/events')?.body).toEqual({ productId: 'p1', type: 'share' });
});

test('oldPrice зачёркнута и показана скидка', async () => {
  mockApi({ 'GET /api/products/p1': page({ price: 990, oldPrice: 1490 }) });
  open();
  const old = await screen.findByText(/1\s490 ₽/);
  expect(old.tagName).toBe('S');
  expect(screen.getByText('−34%')).toBeInTheDocument();
});

test('избранное: переключатель шлёт PUT, затем DELETE', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': page(), 'PUT /api/favorites/p1': null, 'DELETE /api/favorites/p1': null });
  open();
  const btn = await screen.findByRole('button', { name: 'В избранное' });
  fireEvent.click(btn);
  const off = await screen.findByRole('button', { name: 'Убрать из избранного' });
  fireEvent.click(off);
  await screen.findByRole('button', { name: 'В избранное' });
  expect(calls.filter((c) => c.path === '/api/favorites/p1').map((c) => c.method)).toEqual(['PUT', 'DELETE']);
});

test('«Пожаловаться» отправляет причину в /api/reports', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': ext(), 'POST /api/reports': { id: 'r1' } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Пожаловаться' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Это обман' } });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  await screen.findByText(/Жалоба отправлена/);
  expect(calls.find((c) => c.path === '/api/reports')?.body).toEqual({ productId: 'p1', reason: 'Это обман' });
});

test('автор товара показан, ошибка загрузки — на русском', async () => {
  mockApi({ 'GET /api/products/p1': ext() });
  const { unmount } = open();
  expect(await screen.findByText('Илья')).toBeInTheDocument();
  unmount();
  mockApi({ 'GET /api/products/p1': { __status: 404, error: 'Не найдено' } });
  open();
  expect(await screen.findByText('Не найдено')).toBeInTheDocument();
});

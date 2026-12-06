import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Product } from '../../src/screens/Product';
import { buyerPage, cleanup, mockApi, mockTelegram } from './helpers';

const LIABILITY = 'Площадка не несёт ответственности за товары авторов.';
const SITE = 'https://polka.test/p/p1?u=7.1700003600.sig';
const ext = (over = {}) =>
  buyerPage({ kind: 'external', authorId: 5, author: { name: 'Илья', contactUrl: 'https://t.me/ilya' }, disclaimer: LIABILITY, siteUrl: SITE, ...over });

let tg: ReturnType<typeof mockTelegram>;
beforeEach(() => {
  tg = mockTelegram();
});
afterEach(cleanup);

const open = () => render(<Product id="p1" onOpen={() => {}} />);

test('«Подробнее на сайте» открывает siteUrl через openLink и пишет buy_click', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': buyerPage({ siteUrl: SITE }), 'POST /api/events': null });
  open();
  const btn = await screen.findByRole('button', { name: 'Подробнее на сайте' });
  fireEvent.click(btn);
  expect(tg.openLink).toHaveBeenCalledWith(SITE);
  expect(btn).toBeDisabled(); // пока клик обрабатывается
  await waitFor(() => expect(calls.find((c) => c.path === '/api/events')?.body).toEqual({ productId: 'p1', type: 'buy_click' }));
  await waitFor(() => expect(btn).toBeEnabled());
  expect(calls.some((c) => c.path.endsWith('/buy'))).toBe(false);
  expect(tg.openTelegramLink).not.toHaveBeenCalled();
});

test('двойное нажатие: сайт открывается и buy_click пишется один раз', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': buyerPage({ siteUrl: SITE }), 'POST /api/events': null });
  open();
  const btn = await screen.findByRole('button', { name: 'Подробнее на сайте' });
  // Оба клика в одном такте React: disabled из state ещё не применился, спасает только ref-защита.
  act(() => {
    fireEvent.click(btn);
    fireEvent.click(btn);
  });
  expect(tg.openLink).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(btn).toBeEnabled());
  expect(calls.filter((c) => c.path === '/api/events')).toHaveLength(1);
});

test('сбой записи buy_click не мешает переходу и не показывает ошибку', async () => {
  mockApi({ 'GET /api/products/p1': buyerPage({ siteUrl: SITE }), 'POST /api/events': { __status: 500, error: 'сбой' } });
  open();
  const btn = await screen.findByRole('button', { name: 'Подробнее на сайте' });
  fireEvent.click(btn);
  expect(tg.openLink).toHaveBeenCalledWith(SITE);
  await waitFor(() => expect(btn).toBeEnabled());
  expect(screen.queryByText('сбой')).not.toBeInTheDocument();
});

test('siteUrl null: кнопки нет, ни «Купить», ни «Подробнее»', async () => {
  mockApi({ 'GET /api/products/p1': buyerPage() });
  open();
  await screen.findByText('Сон за 14 вечеров');
  expect(screen.queryByRole('button', { name: /Подробнее на сайте|Купить/ })).not.toBeInTheDocument();
});

test('куплено: «Получить файлы» вызывает resend, кнопки сайта нет', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': buyerPage({ purchased: true }), 'POST /api/purchases/p1/resend': { delivered: true } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Получить файлы' }));
  await screen.findByText(/Файлы отправлены/);
  expect(calls.some((c) => c.path === '/api/purchases/p1/resend')).toBe(true);
  expect(screen.queryByRole('button', { name: /Купить|Подробнее на сайте/ })).not.toBeInTheDocument();
});

test('куплено: недоставленные файлы после resend → подсказка про «Запустить»', async () => {
  mockApi({ 'GET /api/products/p1': buyerPage({ purchased: true }), 'POST /api/purchases/p1/resend': { delivered: false } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Получить файлы' }));
  await screen.findByText(/нажмите «Запустить»/);
});

test('на экране товара нет цен и «Купить», ни у своего, ни у товара автора', async () => {
  mockApi({ 'GET /api/products/p1': ext() });
  const { container } = open();
  await screen.findByText('Илья');
  expect(container.textContent).not.toMatch(/₽|Купить/);
});

test('товар автора: дисклеймер без слов об оплате, «Пожаловаться» на месте, кнопка сайта', async () => {
  mockApi({ 'GET /api/products/p1': ext() });
  open();
  expect(await screen.findByText(LIABILITY)).toBeInTheDocument();
  expect(screen.queryByText(/оплат|Покупк/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Пожаловаться' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Подробнее на сайте' })).toBeInTheDocument();
});

test('«Поделиться» шлёт share и открывает t.me/share/url со ссылкой startapp=p_<id>', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': buyerPage(), 'POST /api/events': null });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Поделиться' }));
  await waitFor(() => expect(tg.openTelegramLink).toHaveBeenCalled());
  const url = new URL(tg.openTelegramLink.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe('https://t.me/share/url');
  expect(url.searchParams.get('url')).toBe('https://t.me/b/a?startapp=p_p1');
  expect(calls.find((c) => c.path === '/api/events')?.body).toEqual({ productId: 'p1', type: 'share' });
});

test('избранное: переключатель шлёт PUT, затем DELETE', async () => {
  const { calls } = mockApi({ 'GET /api/products/p1': buyerPage(), 'PUT /api/favorites/p1': null, 'DELETE /api/favorites/p1': null });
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

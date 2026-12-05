import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Purchases } from '../../src/screens/Purchases';
import { Profile } from '../../src/screens/Profile';
import { cleanup, ME, card, mockApi, mockTelegram } from './helpers';

beforeEach(() => void mockTelegram());
afterEach(cleanup);

const HINT = 'Если файлы не пришли — откройте чат с ботом и нажмите «Запустить»';

test('недоставленная покупка: «Получить файлы» и подсказка; клик вызывает resend', async () => {
  const { calls } = mockApi({
    'GET /api/purchases': [
      { product: card({ id: 'a', title: 'Недоставленный' }), paidAt: 1_700_000_000, delivered: false },
      { product: card({ id: 'b', title: 'Доставленный' }), paidAt: 1_700_000_100, delivered: true },
    ],
    'POST /api/purchases/a/resend': { delivered: true },
  });
  render(<Purchases onOpen={() => {}} />);
  await screen.findByText('Недоставленный');
  expect(screen.getAllByText(HINT)).toHaveLength(1); // только у недоставленной
  fireEvent.click(screen.getByRole('button', { name: 'Получить файлы' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/api/purchases/a/resend')).toBe(true));
  await screen.findByText('Файлы отправлены в чат с ботом');
});

test('недоставленная покупка: кнопка «Открыть чат с ботом» ведёт на t.me/<бот>?start=', async () => {
  const tgApp = mockTelegram();
  mockApi({
    'GET /api/me': ME,
    'GET /api/purchases': [{ product: card({ id: 'a', title: 'Недоставленный' }), paidAt: 1_700_000_000, delivered: false }],
  });
  render(<Purchases onOpen={() => {}} />);
  await screen.findByText('Недоставленный');
  expect(screen.getByText(HINT)).toBeInTheDocument(); // текст подсказки прежний
  fireEvent.click(await screen.findByRole('button', { name: 'Открыть чат с ботом' }));
  expect(tgApp.openTelegramLink).toHaveBeenCalledWith('https://t.me/b?start=');
});

test('пустые покупки и ошибка загрузки', async () => {
  mockApi({ 'GET /api/purchases': [] });
  const { unmount } = render(<Purchases onOpen={() => {}} />);
  await screen.findByText(/Пока нет покупок/);
  unmount();
  mockApi({ 'GET /api/purchases': { __status: 500, error: 'Сбой' } });
  render(<Purchases onOpen={() => {}} />);
  await screen.findByText('Сбой');
});

test('Профиль: правила с отказом от ответственности, «Стать автором»; «Админка» только админу', async () => {
  const go = vi.fn();
  mockApi({ 'GET /api/me': { ...ME, isAdmin: false } });
  const { unmount } = render(<Profile go={go} />);
  expect(await screen.findByText(/не несёт ответственности/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Админка/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Стать автором/ }));
  expect(go).toHaveBeenCalledWith({ tab: 'profile', screen: { name: 'author' } });
  unmount();

  mockTelegram();
  mockApi({ 'GET /api/me': { ...ME, isAdmin: true } });
  render(<Profile go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: /Админка/ }));
  expect(go).toHaveBeenLastCalledWith({ tab: 'profile', screen: { name: 'admin' } });
});

test('Профиль: правила без слов об оплате и ценах, кроме «Купленные файлы приходят в чат с ботом»', async () => {
  mockApi({ 'GET /api/me': { ...ME, isAdmin: false } });
  const { container } = render(<Profile go={() => {}} />);
  await screen.findByText('Купленные файлы приходят в чат с ботом.');
  expect(screen.getByText('Площадка не несёт ответственности за товары авторов.')).toBeInTheDocument();
  const rest = (container.textContent ?? '').replace('Купленные файлы приходят в чат с ботом.', '');
  expect(rest).not.toMatch(/оплат|покуп|₽/i);
});

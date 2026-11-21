import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useRoute } from '../../src/lib/router';
import { AdminHome } from '../../src/screens/admin/AdminHome';
import { Broadcast } from '../../src/screens/admin/Broadcast';
import { CatalogAdmin } from '../../src/screens/admin/CatalogAdmin';
import { Orders } from '../../src/screens/admin/Orders';
import { PromoLinks } from '../../src/screens/admin/PromoLinks';
import { Reports } from '../../src/screens/admin/Reports';
import { cleanup, ME, mockApi, mockTelegram } from './helpers';

beforeEach(() => void mockTelegram());
afterEach(cleanup);

const LINK = 'https://t.me/b/a?startapp=r_ig1';
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const stats = { users: 0, authors: 0, purchases: 0, revenue: 0 };

test('промо-ссылка: после создания показывается готовая ссылка и «Скопировать» кладёт её в буфер', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const { calls } = mockApi({
    'GET /api/admin/promo-links': [],
    'POST /api/admin/promo-links': { code: 'ig1', label: 'Инстаграм', trialDays: 14, createdAt: 1, link: LINK, ...stats },
  });
  render(<PromoLinks />);
  fill('Код', 'ig1');
  fill('Подпись', 'Инстаграм');
  fill('Пробных дней', '14');
  fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
  expect(await screen.findByText(LINK)).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ code: 'ig1', label: 'Инстаграм', trialDays: 14 });
  fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
  expect(await screen.findByText('Скопировано')).toBeInTheDocument();
});

test('промо-ссылка: без clipboard показывается выделяемое поле со ссылкой', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  mockApi({ 'GET /api/admin/promo-links': [{ code: 'ig1', label: '', trialDays: 7, createdAt: 1, link: LINK, ...stats }] });
  render(<PromoLinks />);
  fireEvent.click(await screen.findByRole('button', { name: 'Скопировать' }));
  expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
});

test('промо-ссылка: неверный код не уходит на сервер', async () => {
  const { calls } = mockApi({ 'GET /api/admin/promo-links': [] });
  render(<PromoLinks />);
  fill('Код', 'Bad Code');
  fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
  expect(await screen.findByText(/Код: a-z, 0-9/)).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('жалобы: «Скрыть» убирает жалобу из открытых', async () => {
  let open = [{ id: 'r1', productId: 'p1', userId: 5, reason: 'Обман', status: 'open', createdAt: 1, productTitle: 'Плохой товар' }];
  const { calls } = mockApi({
    'GET /api/admin/reports': () => open,
    'POST /api/admin/reports/r1': () => { open = []; return { ...open, id: 'r1', status: 'hidden' }; },
  });
  render(<Reports />);
  expect(await screen.findByText('Плохой товар')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Скрыть товар' }));
  await waitFor(() => expect(screen.queryByText('Плохой товар')).not.toBeInTheDocument());
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ action: 'hide' });
});

const order = (over: Record<string, unknown> = {}) => ({ id: 'o1', authorId: 7, serviceId: 's1', comment: 'Сделайте', status: 'in_work', result: null, createdAt: 1, serviceTitle: 'Обложка', ...over });

test('заказы: «Выполнен» неактивна, пока нет результата; потом отправляет done + result', async () => {
  const { calls } = mockApi({
    'GET /api/admin/orders': [order()],
    'GET /api/admin/services': [],
    'PATCH /api/admin/orders/o1': order({ status: 'done', result: 'Готово' }),
  });
  render(<Orders />);
  const done = await screen.findByRole('button', { name: 'Выполнен' });
  expect(done).toBeDisabled();
  fill('Результат', 'Готово');
  expect(done).toBeEnabled();
  fireEvent.click(done);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ status: 'done', result: 'Готово' }));
});

test('заказы: выполненный заказ не меняется — кнопок нет', async () => {
  mockApi({ 'GET /api/admin/orders': [order({ status: 'done', result: 'Ок' })], 'GET /api/admin/services': [] });
  render(<Orders />);
  expect(await screen.findByText(/Готово · /)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Выполнен' })).not.toBeInTheDocument();
});

test('рассылка: перед отправкой спрашивает подтверждение с числом получателей; двойной клик — один POST', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { calls } = mockApi({
    'GET /api/admin/broadcasts/count': () => ({ count: 42 }),
    'POST /api/admin/broadcasts': async () => { await gate; return { id: 'b1', text: 'Привет', segment: 'authors', cursor: 0, status: 'running' }; },
  });
  render(<Broadcast />);
  fill('Текст рассылки', 'Привет');
  fill('Получатели', 'authors');
  fireEvent.click(screen.getByRole('button', { name: 'Отправить…' }));
  expect(await screen.findByText(/Отправить рассылку 42 получателям\?/)).toBeInTheDocument();
  expect(calls.find((c) => c.path.startsWith('/api/admin/broadcasts/count'))!.path).toBe('/api/admin/broadcasts/count?segment=authors');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  const yes = screen.getByRole('button', { name: 'Да, отправить' });
  fireEvent.click(yes);
  fireEvent.click(yes);
  release();
  expect(await screen.findByText(/Рассылка запущена/)).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ text: 'Привет', segment: 'authors' });
});

test('рассылка: 0 получателей — отправить нельзя', async () => {
  mockApi({ 'GET /api/admin/broadcasts/count': { count: 0 } });
  render(<Broadcast />);
  fill('Текст рассылки', 'Привет');
  fireEvent.click(screen.getByRole('button', { name: 'Отправить…' }));
  expect(await screen.findByText('Получателей нет — отправлять некому')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Да, отправить' })).not.toBeInTheDocument();
});

test('свой товар: публикация без файлов не уходит на сервер, с файлами — уходит с fileIds', async () => {
  const { calls } = mockApi({
    'GET /api/admin/sections': [],
    'GET /api/admin/collections': [],
    'GET /api/products': { items: [], next: null },
    'POST /api/admin/products': { id: 'p1' },
  });
  render(<CatalogAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '+ Свой товар' }));
  fill('Название', 'Шпаргалка');
  fill('Краткое описание', 'Короткое описание товара');
  fill('Цена, ₽', '300');
  fireEvent.click(screen.getByLabelText('Опубликовать'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Для публикации нужен хотя бы один файл')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  fill('Файлы (по одному file_id в строке)', 'AAA\n BBB \n');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ title: 'Шпаргалка', price: 300, status: 'published', fileIds: ['AAA', 'BBB'] });
});

test('админка: пункты меню открывают подэкраны через роутер', async () => {
  mockApi({ 'GET /api/me': { ...ME, isAdmin: true } });
  const onView = vi.fn();
  render(<AdminHome onView={onView} />);
  fireEvent.click(await screen.findByRole('button', { name: /Жалобы/ }));
  expect(onView).toHaveBeenCalledWith('reports');
});

test('«Назад»: из подэкрана админки — в админку, из админки — на вкладку Профиль', async () => {
  mockApi({});
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.go({ tab: 'profile', screen: { name: 'admin', view: 'orders' } }));
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile', screen: { name: 'admin' } });
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile' });
});

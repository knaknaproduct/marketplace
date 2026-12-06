import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthorHome } from '../../src/screens/author/AuthorHome';
import { ProductForm } from '../../src/screens/author/ProductForm';
import { Promotions } from '../../src/screens/author/Promotions';
import { Stats } from '../../src/screens/author/Stats';
import { Subscription } from '../../src/screens/author/Subscription';
import { cleanup, ME, mockApi, mockTelegram, page } from './helpers';

beforeEach(() => void mockTelegram());
afterEach(cleanup);

const now = () => Math.floor(Date.now() / 1000);
const author = (over: Record<string, unknown> = {}) => ({ userId: 1, displayName: 'Илья', avatarUrl: null, contactUrl: 'https://t.me/ilya', trialUntil: null, paidUntil: null, ...over });
const sections = [{ id: '11111111-1111-4111-8111-111111111111', title: 'Сон', emoji: '😴', sort: 1 }];
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('форма: пустое название и buyUrl не на https:// — ошибки у полей, запрос не уходит', async () => {
  const { calls } = mockApi({ 'POST /api/author/products': page() });
  render(<ProductForm sections={sections} onSaved={() => {}} onCancel={() => {}} />);
  fill('Краткое описание', 'Короткое описание товара');
  fill('Цена, ₽', '500');
  fill('Ссылка на покупку', 'http://shop.example/x');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Введите название от 3 символов')).toBeInTheDocument();
  expect(screen.getByText('Ссылка должна начинаться с https://')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('форма: валидные данные уходят без kind/authorId/fileIds', async () => {
  const onSaved = vi.fn();
  const { calls } = mockApi({ 'POST /api/author/products': page() });
  render(<ProductForm sections={sections} onSaved={onSaved} onCancel={() => {}} />);
  fill('Название', 'Сон за 14 вечеров');
  fill('Краткое описание', 'Короткое описание товара');
  fill('Цена, ₽', '500');
  fill('Ссылка на покупку', 'https://t.me/shop');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const body = calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>;
  expect(body).toMatchObject({ title: 'Сон за 14 вечеров', price: 500, buyUrl: 'https://t.me/shop', status: 'draft' });
  expect(body).not.toHaveProperty('kind');
  expect(body).not.toHaveProperty('authorId');
  expect(body).not.toHaveProperty('fileIds');
});

test('обложка уходит в /api/author/images?type=cover, показывается превью; большой файл не загружается', async () => {
  const { calls } = mockApi({ 'POST /api/author/images': { url: '/api/img/1/abc.png' } });
  render(<ProductForm sections={sections} onSaved={() => {}} onCancel={() => {}} />);
  const input = screen.getByLabelText('Обложка');
  fireEvent.change(input, { target: { files: [new File(['x'.repeat(3 * 1024 * 1024)], 'big.png', { type: 'image/png' })] } });
  expect(await screen.findByText('Файл больше 2 МБ')).toBeInTheDocument();
  expect(calls).toHaveLength(0);
  fireEvent.change(input, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
  const img = await screen.findByAltText('Обложка товара');
  expect(img).toHaveAttribute('src', '/api/img/1/abc.png');
  expect(calls[0].path).toBe('/api/author/images?type=cover');
});

test('админский режим: обложка грузится с &for=admin', async () => {
  const { calls } = mockApi({ 'POST /api/author/images': { url: '/api/img/admin/abc.png' } });
  render(<ProductForm admin sections={sections} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Обложка'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
  await screen.findByAltText('Обложка товара');
  expect(calls[0].path).toBe('/api/author/images?type=cover&for=admin');
});

test('подписка: срок и «Продление оформляет администратор площадки», без кнопок и цен', async () => {
  const day = 86_400;
  const { unmount } = render(<Subscription author={author({ trialUntil: now() + 5 * day })} />);
  expect(screen.getByText(/Пробный период до \d{2}\.\d{2}\.\d{4}/)).toBeInTheDocument();
  unmount();
  const u2 = render(<Subscription author={author({ paidUntil: now() + 5 * day })} />);
  expect(screen.getByText(/Активна до \d{2}\.\d{2}\.\d{4}/)).toBeInTheDocument();
  u2.unmount();

  const { calls } = mockApi({});
  const { container } = render(<Subscription author={author({ paidUntil: now() - day })} />);
  expect(screen.getByText('Закончилась — товары скрыты из каталога')).toBeInTheDocument();
  expect(screen.getByText('Продление оформляет администратор площадки')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(container.textContent).not.toMatch(/₽|Оплат|Продлить/);
  expect(calls).toEqual([]);
});

test('продвижение: только уже купленное, с датами и статусом; без цен, предложений и кнопок покупки', async () => {
  const pid = '22222222-2222-4222-8222-222222222222';
  const { calls } = mockApi({
    'GET /api/author/promotions': [
      { id: 'a', productId: pid, type: 'top', startsAt: 1_700_000_000, endsAt: 1_700_600_000, paymentId: null },
      { id: 'b', productId: pid, type: 'banner', startsAt: null, endsAt: null, paymentId: null },
    ],
  });
  const { container } = render(<Promotions products={[page({ id: pid, title: 'Мой гайд', status: 'published' }) as never]} />);
  expect(await screen.findByText('Топ раздела')).toBeInTheDocument();
  expect(screen.getByText(/Мой гайд · \d{2}\.\d{2}\.\d{4} — \d{2}\.\d{2}\.\d{4}/)).toBeInTheDocument();
  expect(screen.getAllByText(/ — /)).toHaveLength(1); // неоплаченная строка (без окна) не показывается
  expect(screen.getByText(/Завершено/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(container.textContent).not.toMatch(/₽|Оплат|Свободно/);
  expect(calls.map((c) => c.path)).toEqual(['/api/author/promotions']);
});

test('продвижение: пока ничего нет — пустое состояние без предложений', async () => {
  mockApi({ 'GET /api/author/promotions': [] });
  render(<Promotions products={[page({ status: 'published' }) as never]} />);
  expect(await screen.findByText('Продвижений пока нет')).toBeInTheDocument();
});

test('меню кабинета: нет «Услуги площадки», остались «Статистика» и «Продвижение»', async () => {
  mockApi({
    'GET /api/me': { ...ME, author: author({ paidUntil: now() + 86_400 }) },
    'GET /api/author/products': [],
    'GET /api/home': { banners: [], sections, collections: [], fresh: [] },
  });
  render(<AuthorHome />);
  expect(await screen.findByText('Статистика')).toBeInTheDocument();
  expect(screen.getByText('Продвижение')).toBeInTheDocument();
  expect(screen.queryByText(/Услуги/)).not.toBeInTheDocument();
  expect(screen.getByText('Продление оформляет администратор площадки')).toBeInTheDocument();
});

test('кабинет: не автор — форма «Стать автором»; ссылка не https — ошибка; автор — список товаров и статус подписки', async () => {
  const { calls } = mockApi({ 'GET /api/me': ME, 'POST /api/author': author() });
  const { unmount } = render(<AuthorHome />);
  await screen.findByText('Стать автором', { selector: 'h1' });
  fill('Имя автора', 'Илья');
  fill('Ссылка для связи', 'ftp://x');
  fireEvent.click(screen.getByRole('button', { name: 'Стать автором' }));
  expect(await screen.findByText('Ссылка должна начинаться с https://')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  unmount();

  mockTelegram();
  mockApi({
    'GET /api/me': { ...ME, author: author({ paidUntil: now() + 86_400 }) },
    'GET /api/author/products': [page({ title: 'Мой товар' })],
    'GET /api/home': { banners: [], sections, collections: [], fresh: [] },
  });
  render(<AuthorHome />);
  expect(await screen.findByText('Мой товар')).toBeInTheDocument();
  expect(screen.getByText(/Активна до/)).toBeInTheDocument();
});

test('кабинет: в списке товаров нет цены (только статус), в форме товара цена есть', async () => {
  mockApi({
    'GET /api/me': { ...ME, author: author({ paidUntil: now() + 86_400 }) },
    'GET /api/author/products': [page({ title: 'Мой товар', price: 1234 })],
    'GET /api/home': { banners: [], sections, collections: [], fresh: [] },
  });
  const { container } = render(<AuthorHome />);
  await screen.findByText('Мой товар');
  expect(container.textContent).not.toMatch(/1\s?234|₽/);
  fireEvent.click(screen.getByText('Мой товар'));
  expect(await screen.findByLabelText('Цена, ₽')).toHaveValue('1234');
});

test('двойная отправка формы во время сохранения — один POST', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init: RequestInit = {}) => {
    calls.push(init.method ?? 'GET');
    await gate;
    return new Response(JSON.stringify(page()));
  }));
  const onSaved = vi.fn();
  render(<ProductForm sections={sections} onSaved={onSaved} onCancel={() => {}} />);
  fill('Название', 'Сон за 14 вечеров');
  fill('Краткое описание', 'Короткое описание товара');
  fill('Цена, ₽', '500');
  const form = screen.getByRole('button', { name: 'Сохранить' }).closest('form')!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  release();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(calls.filter((m) => m === 'POST')).toHaveLength(1);
});

test('«Назад»: из подэкрана кабинета — в кабинет, из кабинета — на вкладку Профиль', async () => {
  const { act, renderHook } = await import('@testing-library/react');
  const { useRoute } = await import('../../src/lib/router');
  mockApi({});
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.go({ tab: 'profile', screen: { name: 'author', view: 'stats' } }));
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile', screen: { name: 'author' } });
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile' });
});

test('статистика: клики подписаны «Переходы на сайт»', async () => {
  mockApi({ 'GET /api/author/stats': [{ productId: 'p1', views: 5, buyClicks: 3, favorites: 1, shares: 2 }] });
  render(<Stats products={[page() as never]} />);
  expect(await screen.findByText(/Переходы на сайт 3/)).toBeInTheDocument();
  expect(screen.queryByText(/Переходы к покупке/)).not.toBeInTheDocument();
});

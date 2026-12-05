import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Catalog } from '../../src/screens/Catalog';
import { Home } from '../../src/screens/Home';
import { Favorites } from '../../src/screens/Favorites';
import { cleanup, card, mockApi, mockTelegram } from './helpers';

beforeEach(() => void mockTelegram());
afterEach(cleanup);

const SECTIONS = [{ id: 's1', title: 'Дети', emoji: '🧸', sort: 1 }];

test('Каталог: фильтры уходят в запрос, «Показать ещё» подгружает по next', async () => {
  const { calls } = mockApi({
    'GET /api/home': { banners: [], sections: SECTIONS, collections: [], fresh: [] },
    'GET /api/products': (_i: RequestInit, url: URL) =>
      url.searchParams.get('offset') === '20'
        ? { items: [card({ id: 'b', title: 'Вторая страница' })], next: null }
        : { items: [card({ id: 'a', title: 'Первая страница', author: 'Илья' })], next: 20 },
  });
  render(<Catalog onOpen={() => {}} />);
  await screen.findByText('Первая страница');
  fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
  await screen.findByText('Вторая страница');
  expect(screen.getByText('Первая страница')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Показать ещё' })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Формат'), { target: { value: 'course' } });
  fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'new' } });
  await waitFor(() => {
    const last = calls.filter((c) => c.path.startsWith('/api/products')).at(-1)!;
    const sp = new URL(last.path, 'http://x').searchParams;
    expect(sp.get('format')).toBe('course');
    expect(sp.get('sort')).toBe('new');
    expect(sp.has('offset')).toBe(false);
  });
});

test('Каталог: ни фильтра, ни сортировки по цене, на карточках нет ₽', async () => {
  mockApi({
    'GET /api/home': { banners: [], sections: SECTIONS, collections: [], fresh: [] },
    'GET /api/products': { items: [card({ id: 'a', title: 'Первая страница' })], next: null },
  });
  const { container } = render(<Catalog onOpen={() => {}} />);
  await screen.findByText('Первая страница');
  expect(screen.queryByLabelText(/Цена/)).not.toBeInTheDocument();
  const sorts = [...screen.getByLabelText('Сортировка').querySelectorAll('option')].map((o) => o.getAttribute('value'));
  expect(sorts).toEqual(['default', 'new']);
  expect(container.textContent).not.toMatch(/₽|Купить/);
});

test('Каталог раздела: sectionId в запросе, заголовок — название раздела', async () => {
  const { calls } = mockApi({
    'GET /api/home': { banners: [], sections: SECTIONS, collections: [], fresh: [] },
    'GET /api/products': { items: [], next: null },
  });
  render(<Catalog sectionId="s1" onOpen={() => {}} />);
  expect(await screen.findByRole('heading', { name: 'Дети' })).toBeInTheDocument();
  await screen.findByText('Ничего не найдено');
  expect(calls.find((c) => c.path.startsWith('/api/products'))!.path).toContain('section=s1');
});

test('Главная: баннер, раздел, подборка, новинки; поиск ведёт в каталог', async () => {
  mockApi({
    'GET /api/home': {
      banners: [card({ id: 'b1', title: 'Баннерный' })],
      sections: SECTIONS,
      collections: [{ id: 'c1', title: 'Для начинающих', description: '', sort: 1, productIds: ['x'], products: [card({ id: 'x', title: 'В подборке' })] }],
      fresh: [card({ id: 'n1', title: 'Свежий', author: 'Илья' })],
    },
  });
  const onOpen = vi.fn();
  const onSection = vi.fn();
  const onSearch = vi.fn();
  render(<Home onOpen={onOpen} onSection={onSection} onSearch={onSearch} />);
  await screen.findByText('Свежий');
  expect(screen.getByText('Для начинающих')).toBeInTheDocument();
  expect(screen.getByText('В подборке')).toBeInTheDocument();
  expect(screen.getByText('Реклама')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/₽|Купить/);
  fireEvent.click(screen.getByRole('button', { name: /Дети/ }));
  expect(onSection).toHaveBeenCalledWith('s1');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'сон' } });
  fireEvent.submit(screen.getByRole('searchbox').closest('form')!);
  expect(onSearch).toHaveBeenCalledWith('сон');
  fireEvent.click(screen.getByText('Свежий'));
  expect(onOpen).toHaveBeenCalledWith('n1');
});

test('Избранное: список и пустое состояние', async () => {
  mockApi({ 'GET /api/favorites': [card({ id: 'f1', title: 'Любимый', author: 'Илья' })] });
  const onOpen = vi.fn();
  const { unmount } = render(<Favorites onOpen={onOpen} />);
  fireEvent.click(await screen.findByText('Любимый'));
  expect(onOpen).toHaveBeenCalledWith('f1');
  unmount();
  mockApi({ 'GET /api/favorites': [] });
  render(<Favorites onOpen={onOpen} />);
  await screen.findByText(/Пока пусто/);
});

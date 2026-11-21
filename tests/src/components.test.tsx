import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/App';
import { ProductCard } from '../../src/components/ProductCard';
import { TabBar } from '../../src/components/TabBar';
import { cleanup, mockApi, mockTelegram, page } from './helpers';

const product = { id: 'p1', title: 'Сон за 14 вечеров', coverUrl: null, price: 1290, oldPrice: 1790, format: 'pdf', kind: 'own', badge: 'top', author: 'Илья С.' } as const;

test('ProductCard: название, цена, скидка, бейдж, клик', () => {
  const onOpen = vi.fn();
  render(<ProductCard product={product} onOpen={onOpen} />);
  expect(screen.getByText('Сон за 14 вечеров')).toBeInTheDocument();
  expect(screen.getByText('−28%')).toBeInTheDocument();
  expect(screen.getByText('Топ')).toBeInTheDocument();
  expect(screen.getByText(/1\s290 ₽/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button'));
  expect(onOpen).toHaveBeenCalledWith('p1');
});

test('TabBar: 5 вкладок, активная помечена, выбор вызывает onSelect', () => {
  const onSelect = vi.fn();
  render(<TabBar active="catalog" onSelect={onSelect} />);
  expect(screen.getAllByRole('button')).toHaveLength(5);
  expect(screen.getByRole('button', { name: 'Каталог' })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('button', { name: 'Покупки' }));
  expect(onSelect).toHaveBeenCalledWith('purchases');
});

test('ProductCard: автор в подписи; товар владельца — «Полка»', () => {
  const { rerender } = render(<ProductCard product={product} onOpen={() => {}} />);
  expect(screen.getByText('PDF · Илья С.')).toBeInTheDocument();
  rerender(<ProductCard product={{ ...product, author: null }} onOpen={() => {}} />);
  expect(screen.getByText('PDF · Полка')).toBeInTheDocument();
});

test('ProductCard: external без автора — только формат', () => {
  render(<ProductCard product={{ ...product, kind: 'external', author: null }} onOpen={() => {}} />);
  expect(screen.getByText('PDF')).toBeInTheDocument();
});

test('ProductCard row: бейдж и скидка не теряются, внутри button нет div', () => {
  const { container } = render(<ProductCard product={product} layout="row" onOpen={() => {}} />);
  expect(screen.getByText('Топ')).toBeInTheDocument();
  expect(screen.getByText('−28%')).toBeInTheDocument();
  expect(screen.getByText('PDF · Илья С.')).toBeInTheDocument();
  expect(container.querySelector('button div')).toBeNull();
});

test('ProductCard card: внутри button нет div', () => {
  const { container } = render(<ProductCard product={product} onOpen={() => {}} />);
  expect(container.querySelector('button div')).toBeNull();
});

describe('App', () => {
  beforeEach(() => void mockTelegram());
  afterEach(cleanup);

  test('переключает вкладки и открывает товар из startProduct', async () => {
    mockApi({
      'GET /api/me': { id: 1, name: 'T', isAdmin: false, author: null, startProduct: 'x', appLink: 'https://t.me/b/a' },
      'GET /api/products/x': page({ id: 'x', title: 'Стартовый товар' }),
      'GET /api/favorites': [],
    });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Стартовый товар' })).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: 'Избранное' })[0]);
    expect(screen.getByRole('heading', { name: 'Избранное' })).toBeInTheDocument();
  });

  test('сбой /api/me: 401 → просьба открыть приложение из Telegram', async () => {
    mockApi({ 'GET /api/me': { __status: 401, error: 'Нет авторизации' } });
    render(<App />);
    expect(await screen.findByText('Не удалось загрузить. Откройте приложение заново из Telegram.')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  test('сбой /api/me: другая ошибка → «Повторить» перезапрашивает', async () => {
    let fail = true;
    mockApi({
      'GET /api/me': () => (fail ? { __status: 500, error: 'x' } : { id: 1, name: 'T', isAdmin: false, author: null, startProduct: null, appLink: '' }),
      'GET /api/home': { banners: [], sections: [], collections: [], fresh: [] },
    });
    render(<App />);
    expect(await screen.findByText(/Не удалось загрузить\. Проверьте соединение/)).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
  });
});

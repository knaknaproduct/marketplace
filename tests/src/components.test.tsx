import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/App';
import { ProductCard } from '../../src/components/ProductCard';
import { TabBar } from '../../src/components/TabBar';
import { resetMe } from '../../src/lib/me';
import { resetRouter } from '../../src/lib/router';

const product = { id: 'p1', title: 'Сон за 14 вечеров', coverUrl: null, price: 1290, oldPrice: 1790, format: 'pdf', kind: 'own', badge: 'top' } as const;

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

test('App: переключает вкладки и открывает товар из startProduct', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 1, name: 'T', isAdmin: false, author: null, startProduct: 'x' }))),
  );
  resetMe();
  resetRouter();
  render(<App />);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Товар' })).toBeInTheDocument());
  fireEvent.click(screen.getAllByRole('button', { name: 'Избранное' })[0]);
  expect(screen.getByRole('heading', { name: 'Избранное' })).toBeInTheDocument();
  vi.unstubAllGlobals();
});

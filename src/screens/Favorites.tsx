import type { ProductCard as Card } from '../../server/routes/catalog';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';

export function Favorites({ onOpen }: { onOpen(id: string): void }) {
  const { data, error, reload } = useLoad(() => api<Card[]>('/api/favorites'));
  return (
    <>
      <h1 className="page-title">Избранное</h1>
      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && data.length === 0 && <Empty>Пока пусто. Нажмите ♡ на странице товара, чтобы сохранить его.</Empty>}
      {data && data.length > 0 && (
        <div className="list">
          {data.map((p) => (
            <ProductCard key={p.id} product={p} layout="row" onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  );
}

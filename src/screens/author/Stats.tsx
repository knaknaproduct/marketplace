import { useState } from 'react';
import type { Product } from '../../../shared/types';
import type { ProductStats } from '../../../server/repo';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';

function Table({ days, titles }: { days: 7 | 30; titles: Map<string, string> }) {
  const { data, error, reload } = useLoad(() => api<ProductStats[]>(`/api/author/stats?days=${days}`));
  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>Пока нет товаров</Empty>;
  return (
    <div className="list">
      {data.map((s) => (
        <div key={s.productId} className="li stat">
          <span className="x">
            <b>{titles.get(s.productId) ?? 'Товар'}</b>
            <span className="sub">
              Просмотры {s.views} · Переходы к покупке {s.buyClicks} · В избранном {s.favorites} · Поделились {s.shares}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Stats({ products }: { products: Product[] }) {
  const [days, setDays] = useState<7 | 30>(7);
  const titles = new Map(products.map((p) => [p.id, p.title]));
  return (
    <>
      <div className="chips">
        {([7, 30] as const).map((d) => (
          <button key={d} className={`chip${days === d ? ' on' : ''}`} aria-pressed={days === d} onClick={() => setDays(d)}>
            {d} дней
          </button>
        ))}
      </div>
      <Table key={days} days={days} titles={titles} />
    </>
  );
}

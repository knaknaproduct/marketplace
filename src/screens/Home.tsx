import { useState } from 'react';
import type { HomePage } from '../../server/routes/catalog';
import { ProductCard, formatPrice } from '../components/ProductCard';
import { ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';

type Props = { onOpen(id: string): void; onSection(id: string): void; onSearch(q: string): void };

export function Home({ onOpen, onSection, onSearch }: Props) {
  const { data, error, reload } = useLoad(() => api<HomePage>('/api/home'));
  const [q, setQ] = useState('');

  return (
    <>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(q.trim());
        }}
      >
        <input type="search" aria-label="Поиск" placeholder="Гайды, курсы, аудио…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>

      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          {data.sections.length > 0 && (
            <div className="chips">
              {data.sections.map((s) => (
                <button key={s.id} className="chip" onClick={() => onSection(s.id)}>
                  {s.emoji} {s.title}
                </button>
              ))}
            </div>
          )}

          {data.banners.length > 0 && (
            <div className="banners">
              {data.banners.map((b) => (
                <button key={b.id} className="banner" onClick={() => onOpen(b.id)}>
                  {b.coverUrl && <img src={b.coverUrl} alt="" />}
                  <span className="ad">Реклама</span>
                  <b>{b.title}</b>
                  <span className="bp">{formatPrice(b.price)}</span>
                </button>
              ))}
            </div>
          )}

          {data.collections
            .filter((c) => c.products.length > 0)
            .map((c) => (
              <section key={c.id}>
                <div className="h">
                  <h3>{c.title}</h3>
                </div>
                {c.description && <p className="foot">{c.description}</p>}
                <div className="row">
                  {c.products.map((p) => (
                    <ProductCard key={p.id} product={p} onOpen={onOpen} />
                  ))}
                </div>
              </section>
            ))}

          {data.fresh.length > 0 && (
            <section>
              <div className="h">
                <h3>Новинки</h3>
              </div>
              <div className="grid">
                {data.fresh.map((p) => (
                  <ProductCard key={p.id} product={p} onOpen={onOpen} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

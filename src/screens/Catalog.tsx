import { useEffect, useRef, useState } from 'react';
import type { HomePage, ProductCard as Card } from '../../server/routes/catalog';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { errorText } from '../lib/useLoad';

type Props = { sectionId?: string; initialQuery?: string; onOpen(id: string): void };
type Page = { items: Card[]; next: number | null };

const FORMATS = [
  ['', 'Любой формат'],
  ['pdf', 'PDF'],
  ['table', 'Таблица'],
  ['course', 'Мини-курс'],
  ['audio', 'Аудио'],
  ['bundle', 'Набор'],
];
const SORTS = [
  ['default', 'По умолчанию'],
  ['new', 'Сначала новые'],
  ['price_asc', 'Сначала дешёвые'],
  ['price_desc', 'Сначала дорогие'],
];

/** Каталог: вкладка (sectionId не задан, раздел выбирается чипами) или экран раздела. */
export function Catalog({ sectionId, initialQuery = '', onOpen }: Props) {
  const [sections, setSections] = useState<HomePage['sections']>([]);
  const [section, setSection] = useState(sectionId ?? '');
  const [q, setQ] = useState(initialQuery);
  const [debouncedQ, setDebouncedQ] = useState(initialQuery);
  const [format, setFormat] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState('default');

  const [items, setItems] = useState<Card[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    api<HomePage>('/api/home').then((h) => setSections(h.sections), () => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const query = (offset?: number) => {
    const sp = new URLSearchParams();
    if (section) sp.set('section', section);
    if (debouncedQ) sp.set('q', debouncedQ);
    if (format) sp.set('format', format);
    if (minPrice) sp.set('minPrice', minPrice);
    if (maxPrice) sp.set('maxPrice', maxPrice);
    if (sort !== 'default') sp.set('sort', sort);
    if (offset) sp.set('offset', String(offset));
    return `/api/products?${sp}`;
  };

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const my = ++seq.current;
    setState('loading');
    setError(null);
    api<Page>(query()).then(
      (r) => {
        if (my !== seq.current) return;
        setItems(r.items);
        setNext(r.next);
        setState('ready');
      },
      (e) => {
        if (my !== seq.current) return;
        setError(errorText(e));
        setState('ready');
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- query() собирается из перечисленных полей
  }, [section, debouncedQ, format, minPrice, maxPrice, sort, tick]);

  async function loadMore() {
    if (next === null) return;
    const my = seq.current;
    setMore(true);
    try {
      const r = await api<Page>(query(next));
      if (my !== seq.current) return;
      setItems((cur) => [...cur, ...r.items]);
      setNext(r.next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setMore(false);
    }
  }

  const title = sectionId ? (sections.find((s) => s.id === sectionId)?.title ?? 'Раздел') : 'Каталог';
  const price = (v: string) => v.replace(/\D/g, '').slice(0, 9);

  return (
    <>
      <h1 className="page-title">{title}</h1>
      <div className="search">
        <input type="search" aria-label="Поиск" placeholder="Гайды, курсы, аудио…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {!sectionId && sections.length > 0 && (
        <div className="chips">
          <button className={`chip${section === '' ? ' on' : ''}`} onClick={() => setSection('')}>
            Все
          </button>
          {sections.map((s) => (
            <button key={s.id} className={`chip${section === s.id ? ' on' : ''}`} onClick={() => setSection(s.id)}>
              {s.emoji} {s.title}
            </button>
          ))}
        </div>
      )}

      <div className="filters">
        <select aria-label="Формат" value={format} onChange={(e) => setFormat(e.target.value)}>
          {FORMATS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select aria-label="Сортировка" value={sort} onChange={(e) => setSort(e.target.value)}>
          {SORTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input aria-label="Цена от" inputMode="numeric" placeholder="Цена от" value={minPrice} onChange={(e) => setMinPrice(price(e.target.value))} />
        <input aria-label="Цена до" inputMode="numeric" placeholder="Цена до" value={maxPrice} onChange={(e) => setMaxPrice(price(e.target.value))} />
      </div>

      {state === 'loading' && <Loading />}
      {state === 'ready' && error && items.length === 0 && <ErrorBox text={error} onRetry={() => setTick((t) => t + 1)} />}
      {state === 'ready' && !error && items.length === 0 && <Empty>Ничего не найдено</Empty>}
      {state === 'ready' && items.length > 0 && (
        <>
          <div className="grid">
            {items.map((p) => (
              <ProductCard key={p.id} product={p} onOpen={onOpen} />
            ))}
          </div>
          {error && <p className="note err">{error}</p>}
          {next !== null && (
            <button className="more" disabled={more} onClick={loadMore}>
              Показать ещё
            </button>
          )}
        </>
      )}
    </>
  );
}

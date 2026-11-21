import type { ProductCard as Card } from '../../server/routes/catalog';

const FORMAT: Record<Card['format'], string> = {
  pdf: 'PDF',
  table: 'Таблица',
  course: 'Мини-курс',
  audio: 'Аудио',
  bundle: 'Набор',
};

const BADGE = { top: 'Топ', own: 'Полка' } as const;

export const formatPrice = (rub: number) => `${rub.toLocaleString('ru-RU').replace(/ /g, ' ')} ₽`;

type Props = { product: Card; layout?: 'card' | 'row'; onOpen(id: string): void };

/** Элемент каталога. card — для сетки/карусели, row — строка списка. Дисклеймер внешнего товара — на экране товара. */
export function ProductCard({ product: p, layout = 'card', onOpen }: Props) {
  const discount = p.oldPrice && p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
  const price = (
    <>
      {formatPrice(p.price)}
      {discount > 0 && <s>{formatPrice(p.oldPrice!)}</s>}
    </>
  );
  const cover = p.coverUrl && <img src={p.coverUrl} alt="" loading="lazy" />;

  if (layout === 'row') {
    return (
      <button className="li" onClick={() => onOpen(p.id)}>
        <div className="th">{cover}</div>
        <div className="x">
          <b>{p.title}</b>
          <span>{FORMAT[p.format]}</span>
        </div>
        <span className="p">{formatPrice(p.price)}</span>
      </button>
    );
  }
  return (
    <button className="card" onClick={() => onOpen(p.id)}>
      <div className="cv">
        {cover}
        {p.badge && <span className={`badge ${p.badge}`}>{BADGE[p.badge]}</span>}
        {discount > 0 && <span className="disc">−{discount}%</span>}
      </div>
      <div className="n">{p.title}</div>
      <div className="m">{FORMAT[p.format]}</div>
      <div className="pr">{price}</div>
    </button>
  );
}

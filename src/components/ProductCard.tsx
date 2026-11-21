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

export const discountOf = (p: { price: number; oldPrice: number | null }) =>
  p.oldPrice && p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;

export const formatLabel = (f: Card['format']) => FORMAT[f];

type Props = { product: Card; layout?: 'card' | 'row'; onOpen(id: string): void };

/**
 * Элемент каталога. card — для сетки/карусели, row — строка списка.
 * Внутри button только phrasing-элементы (span), раскладку задаёт CSS. Дисклеймер внешнего товара — на экране товара.
 */
export function ProductCard({ product: p, layout = 'card', onOpen }: Props) {
  const discount = discountOf(p);
  const who = p.author ?? (p.kind === 'own' ? 'Полка' : null);
  const meta = who ? `${FORMAT[p.format]} · ${who}` : FORMAT[p.format];
  const cover = p.coverUrl && <img src={p.coverUrl} alt="" loading="lazy" />;
  const badge = p.badge && <span className={`badge ${p.badge}`}>{BADGE[p.badge]}</span>;
  const disc = discount > 0 && <span className="disc">−{discount}%</span>;

  if (layout === 'row') {
    return (
      <button className="li" onClick={() => onOpen(p.id)}>
        <span className="th">
          {cover}
          {badge}
        </span>
        <span className="x">
          <b>{p.title}</b>
          <span className="sub">{meta}</span>
        </span>
        <span className="p">
          {formatPrice(p.price)}
          {disc}
        </span>
      </button>
    );
  }
  return (
    <button className="card" onClick={() => onOpen(p.id)}>
      <span className="cv">
        {cover}
        {badge}
        {disc}
      </span>
      <span className="n">{p.title}</span>
      <span className="m">{meta}</span>
      <span className="pr">
        {formatPrice(p.price)}
        {discount > 0 && <s>{formatPrice(p.oldPrice!)}</s>}
      </span>
    </button>
  );
}

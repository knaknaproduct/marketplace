import type { Product, Promotion } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';

const TYPE_NAME: Record<Promotion['type'], string> = { top: 'Топ раздела', banner: 'Баннер на главной', mailing: 'Рассылка' };
const nowSec = () => Math.floor(Date.now() / 1000);

/** Статус окна продвижения: окна нет — ждёт запуска. */
function statusOf(p: Promotion, now: number): string {
  if (p.startsAt === null || p.endsAt === null) return 'Ожидает запуска';
  if (p.startsAt > now) return 'Запланировано';
  return p.endsAt > now ? 'Идёт сейчас' : 'Завершено';
}

/** Только уже оформленные продвижения автора: даты и статус; купить из Telegram нельзя. */
export function Promotions({ products }: { products: Product[] }) {
  const { data, error, reload } = useLoad(() => api<Promotion[]>('/api/author/promotions'));
  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>Продвижений пока нет</Empty>;
  const titles = new Map(products.map((p) => [p.id, p.title]));
  const now = nowSec();
  return (
    <div className="list">
      {data.map((p) => (
        <div key={p.id} className="li">
          <span className="x">
            <b>{TYPE_NAME[p.type]}</b>
            <span className="sub">
              {titles.get(p.productId) ?? 'Товар'} ·{' '}
              {p.startsAt === null || p.endsAt === null ? statusOf(p, now) : `${formatDateMsk(p.startsAt)} — ${formatDateMsk(p.endsAt)} · ${statusOf(p, now)}`}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

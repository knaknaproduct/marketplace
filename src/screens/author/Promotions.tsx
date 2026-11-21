import { useState } from 'react';
import type { Product, Promotion } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { tg } from '../../lib/telegram';
import { errorText, useLoad } from '../../lib/useLoad';

type Offer = { type: Promotion['type']; title: string; price: number; days: number; freeFrom: number };
const TYPE_NAME: Record<Promotion['type'], string> = { top: 'Топ раздела', banner: 'Баннер на главной', mailing: 'Рассылка' };
const nowSec = () => Math.floor(Date.now() / 1000);
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

function Offers({ productId }: { productId: string }) {
  const { data, error, reload } = useLoad(() => api<Offer[]>(`/api/author/promotions/offer?productId=${productId}`));
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  async function pay(type: Promotion['type']) {
    setBusy(type);
    setFail(null);
    try {
      const { url } = await api<{ url: string }>('/api/author/promotions', { method: 'POST', body: JSON.stringify({ productId, type }) });
      tg.openLink(url);
    } catch (e) {
      setFail(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>Сейчас нет доступных продвижений</Empty>;
  const now = nowSec();
  return (
    <>
      <div className="list">
        {data.map((o) => (
          <div key={o.type} className="li">
            <span className="x">
              <b>{o.title}</b>
              <span className="sub">
                {money(o.price)}
                {o.days > 0 ? ` · ${o.days} дн.` : ''} · {o.freeFrom > now ? `Свободно с ${formatDateMsk(o.freeFrom)}` : 'Свободно сейчас'}
              </span>
            </span>
            <button className="pill" disabled={busy !== null} onClick={() => pay(o.type)}>
              Оплатить
            </button>
          </div>
        ))}
      </div>
      {fail && (
        <p className="note err" role="alert">
          {fail}
        </p>
      )}
    </>
  );
}

function History({ titles }: { titles: Map<string, string> }) {
  const { data } = useLoad(() => api<Promotion[]>('/api/author/promotions'));
  if (!data || data.length === 0) return null;
  return (
    <>
      <div className="lbl">Ваши продвижения</div>
      <div className="list">
        {data.map((p) => (
          <div key={p.id} className="li">
            <span className="x">
              <b>{TYPE_NAME[p.type]}</b>
              <span className="sub">
                {titles.get(p.productId) ?? 'Товар'} ·{' '}
                {p.startsAt === null || p.endsAt === null ? 'ожидает оплаты' : `${formatDateMsk(p.startsAt)} — ${formatDateMsk(p.endsAt)}`}
              </span>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function Promotions({ products }: { products: Product[] }) {
  const published = products.filter((p) => p.status === 'published');
  const [productId, setProductId] = useState(published[0]?.id ?? '');
  const titles = new Map(products.map((p) => [p.id, p.title]));
  if (published.length === 0) return <Empty>Продвигать можно опубликованные товары — сначала опубликуйте товар</Empty>;
  return (
    <>
      <div className="block">
        <label className="field">
          <span>Товар</span>
          <select aria-label="Товар" value={productId} onChange={(e) => setProductId(e.target.value)}>
            {published.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="lbl">Варианты</div>
      <Offers key={productId} productId={productId} />
      <History titles={titles} />
    </>
  );
}

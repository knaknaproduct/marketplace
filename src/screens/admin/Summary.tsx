import { useState } from 'react';
import type { Payment } from '../../../shared/types';
import { ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

type SummaryData = {
  revenue: Record<Payment['kind'], number>;
  ownSales: { productId: string; title: string; count: number; sum: number }[];
  newUsers: number;
  newAuthors: number;
};
const KIND: Record<Payment['kind'], string> = { purchase: 'Покупки «Полки»', subscription: 'Подписки авторов', promotion: 'Продвижение', service: 'Услуги' };
const PERIODS = [7, 30, 90];
type SiteLinks = { on: boolean; siteUrl: string | null };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

function Data({ days }: { days: number }) {
  const s = useLoad(() => api<SummaryData>(`/api/admin/summary?days=${days}`));
  if (s.error) return <ErrorBox text={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  const d = s.data;
  const total = Object.values(d.revenue).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="block"><b>Выручка: {money(total)}</b></div>
      <div className="list">
        {(Object.keys(KIND) as Payment['kind'][]).map((k) => (
          <div key={k} className="li stat"><span className="x"><b>{KIND[k]}</b></span><span className="pill">{money(d.revenue[k])}</span></div>
        ))}
      </div>
      <div className="list">
        <div className="li stat"><span className="x"><b>Новые пользователи</b></span><span className="pill">{d.newUsers}</span></div>
        <div className="li stat"><span className="x"><b>Новые авторы</b></span><span className="pill">{d.newAuthors}</span></div>
      </div>
      <div className="lbl">Продажи своих товаров</div>
      {d.ownSales.length === 0 && <p className="status">Продаж за период нет</p>}
      <div className="list">
        {d.ownSales.map((x) => (
          <div key={x.productId} className="li stat"><span className="x"><b>{x.title}</b><span className="sub">{x.count} шт.</span></span><span className="pill">{money(x.sum)}</span></div>
        ))}
      </div>
    </>
  );
}

/** Выключатель «Подробнее на сайте» у всех покупателей: на случай предупреждения от Telegram. */
function SiteLinksSwitch() {
  const { data, error, reload, setData } = useLoad(() => api<SiteLinks>('/api/admin/site-links'));
  const save = useAction();
  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const toggle = () =>
    save.run(async () => {
      const next = await api<SiteLinks>('/api/admin/site-links', { method: 'PUT', body: JSON.stringify({ on: !data.on }) });
      setData(() => next);
    });
  return (
    <div className="block">
      <label className="sw">
        <span className="x">
          <b>Ссылки на сайт</b>
          <span className="sub">Выключите, если Telegram прислал предупреждение</span>
          <span className="sub">{data.siteUrl ?? 'Сайт не настроен'}</span>
        </span>
        <input type="checkbox" role="switch" aria-label="Ссылки на сайт" checked={data.on} disabled={!data.siteUrl || save.busy} onChange={toggle} />
      </label>
      {save.error && <p className="note err" role="status">{save.error}</p>}
    </div>
  );
}

export function Summary() {
  const [days, setDays] = useState(30);
  return (
    <>
      <SiteLinksSwitch />
      <div className="chips">
        {PERIODS.map((p) => (
          <button key={p} className={`chip${days === p ? ' on' : ''}`} aria-pressed={days === p} onClick={() => setDays(p)}>{p} дн.</button>
        ))}
      </div>
      <Data key={days} days={days} />
    </>
  );
}

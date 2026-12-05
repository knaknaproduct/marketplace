// Экран не подключён с этапа 1: заказ услуг и оплата ушли с площадки в Telegram, маршрутов API для него больше нет.
// Файл оставлен, пока владелец не разрешит удаление.
import { useState } from 'react';
import type { Order, Service } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { tg } from '../../lib/telegram';
import { errorText, useLoad } from '../../lib/useLoad';

const STATUS: Record<Order['status'], string> = { pending_payment: 'Ждёт оплаты', paid: 'Оплачен', in_work: 'В работе', done: 'Готово' };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

export function Services() {
  const services = useLoad(() => api<Service[]>('/api/services'));
  const orders = useLoad(() => api<Order[]>('/api/author/orders'));
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function order(serviceId: string) {
    setBusy(true);
    setFail(null);
    try {
      const { url } = await api<{ url: string }>('/api/author/orders', { method: 'POST', body: JSON.stringify({ serviceId, comment: comment.trim() }) });
      setOpen(null);
      setComment('');
      tg.openLink(url);
      orders.reload();
    } catch (e) {
      setFail(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (services.error) return <ErrorBox text={services.error} onRetry={services.reload} />;
  if (!services.data) return <Loading />;
  const titles = new Map(services.data.map((s) => [s.id, s.title]));
  return (
    <>
      {services.data.length === 0 && <Empty>Услуг пока нет</Empty>}
      {services.data.map((s) => (
        <div key={s.id} className="block">
          <b>{s.title}</b>
          <p className="desc">{s.description}</p>
          {open === s.id ? (
            <>
              <textarea aria-label="Комментарий к заказу" className="ta" rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Что нужно сделать?" />
              {fail && (
                <p className="note err" role="alert">
                  {fail}
                </p>
              )}
              <div className="btns">
                <button className="ghost" onClick={() => setOpen(null)}>
                  Отмена
                </button>
                <button className="mb sm" disabled={busy} onClick={() => order(s.id)}>
                  Заказать за {money(s.price)}
                </button>
              </div>
            </>
          ) : (
            <button className="mb sm" onClick={() => { setOpen(s.id); setFail(null); }}>
              Заказать · {money(s.price)}
            </button>
          )}
        </div>
      ))}
      {orders.data && orders.data.length > 0 && (
        <>
          <div className="lbl">Ваши заказы</div>
          <div className="list">
            {orders.data.map((o) => (
              <div key={o.id} className="li">
                <span className="x">
                  <b>{titles.get(o.serviceId) ?? 'Услуга'}</b>
                  <span className="sub">
                    {STATUS[o.status]} · {formatDateMsk(o.createdAt)}
                    {o.result ? ` · ${o.result}` : ''}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

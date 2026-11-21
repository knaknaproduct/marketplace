import { useState } from 'react';
import type { Order, Service } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

type OrderRow = Order & { serviceTitle: string | null };
const STATUS: Record<Order['status'], string> = { pending_payment: 'Ждёт оплаты', paid: 'Оплачен', in_work: 'В работе', done: 'Готово' };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

function OrderCard({ o, onChanged }: { o: OrderRow; onChanged(): void }) {
  const [result, setResult] = useState(o.result ?? '');
  const act = useAction();
  const patch = async (status: 'in_work' | 'done') => {
    const body: Record<string, unknown> = { status };
    if (status === 'done') body.result = result.trim();
    if (await act.run(() => api(`/api/admin/orders/${o.id}`, { method: 'PATCH', body: JSON.stringify(body) }))) onChanged();
  };
  const actionable = o.status === 'paid' || o.status === 'in_work';
  return (
    <div className="block">
      <b>{o.serviceTitle ?? 'Услуга'}</b>
      <p className="sub">{STATUS[o.status]} · {formatDateMsk(o.createdAt)} · автор {o.authorId}</p>
      {o.comment && <p className="desc">{o.comment}</p>}
      {o.status === 'done' && o.result && <p className="desc">Результат: {o.result}</p>}
      {actionable && (
        <>
          <label className="field"><span>Результат</span><textarea rows={3} maxLength={4000} value={result} onChange={(e) => setResult(e.target.value)} placeholder="Ссылка или текст для автора" /></label>
          {act.error && <p className="note err" role="alert">{act.error}</p>}
          <div className="btns">
            {o.status === 'paid' && <button className="ghost" disabled={act.busy} onClick={() => patch('in_work')}>В работу</button>}
            <button className="mb sm" disabled={act.busy || !result.trim()} onClick={() => patch('done')}>Выполнен</button>
          </div>
        </>
      )}
    </div>
  );
}

/** Услуги площадки: список, создание, включение/выключение. Цена — целые рубли, не меньше 1. */
function ServicesAdmin() {
  const list = useLoad(() => api<Service[]>('/api/admin/services'));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();

  async function create() {
    setFormErr(null);
    if (!title.trim()) return setFormErr('Введите название');
    if (!/^\d+$/.test(price.trim()) || Number(price) < 1) return setFormErr('Цена — целое число от 1 ₽');
    const ok = await act.run(() => api('/api/admin/services', { method: 'POST', body: JSON.stringify({ title: title.trim(), description: description.trim(), price: Number(price) }) }));
    if (!ok) return;
    setTitle(''); setDescription(''); setPrice('');
    list.reload();
  }
  const toggle = async (s: Service) => {
    if (await act.run(() => api(`/api/admin/services/${s.id}`, { method: 'PATCH', body: JSON.stringify({ active: !s.active }) }))) list.reload();
  };

  return (
    <>
      <div className="lbl">Услуги</div>
      {list.error && <ErrorBox text={list.error} onRetry={list.reload} />}
      {list.data?.map((s) => (
        <div key={s.id} className="block">
          <b>{s.title}</b> <span className="sub">· {money(s.price)} · {s.active ? 'включена' : 'выключена'}</span>
          <button className="link" disabled={act.busy} onClick={() => toggle(s)}>{s.active ? 'Выключить' : 'Включить'}</button>
        </div>
      ))}
      <form className="pform" noValidate onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <div className="block">
          <label className="field"><span>Название услуги</span><input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="field"><span>Описание услуги</span><textarea rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <label className="field"><span>Цена услуги, ₽</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
          {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
          <button type="submit" className="mb sm" disabled={act.busy}>Добавить услугу</button>
        </div>
      </form>
    </>
  );
}

export function Orders() {
  const orders = useLoad(() => api<OrderRow[]>('/api/admin/orders'));
  return (
    <>
      {orders.error && <ErrorBox text={orders.error} onRetry={orders.reload} />}
      {!orders.data && !orders.error && <Loading />}
      {orders.data?.length === 0 && <Empty>Заказов пока нет</Empty>}
      {orders.data?.map((o) => <OrderCard key={o.id + o.status} o={o} onChanged={orders.reload} />)}
      <ServicesAdmin />
    </>
  );
}

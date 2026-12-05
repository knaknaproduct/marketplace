import { useState } from 'react';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

type UnclaimedRow = { id: string; title: string; amount: number; paidAt: number };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const SENT = 'Файлы отправлены';
const NOT_SENT = 'Привязано, но файлы не ушли: человек не запускал бота или файлов нет';

/** Оплаты с сайта, которые никто не привязал за сутки, и форма ручной (пере)привязки к Telegram-аккаунту. */
export function Unclaimed() {
  const list = useLoad(() => api<UnclaimedRow[]>('/api/admin/unclaimed'));
  const [payId, setPayId] = useState('');
  const [userId, setUserId] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const act = useAction();

  async function assign() {
    setFormErr(null);
    setResult(null);
    const id = payId.trim();
    const uid = userId.trim();
    if (!id) return setFormErr('Укажите id платежа');
    if (!/^\d{1,15}$/.test(uid) || Number(uid) < 1) return setFormErr('Telegram id — положительное число');
    if (!window.confirm(`Привязать оплату ${id} к Telegram id ${uid}? Файлы уйдут этому человеку.`)) return;
    const r = await act.run(() => api<{ delivered: boolean }>(`/api/admin/payments/${encodeURIComponent(id)}/assign`, { method: 'POST', body: JSON.stringify({ userId: Number(uid) }) }));
    if (!r) return;
    setResult(r.delivered ? SENT : NOT_SENT);
    list.reload();
  }

  if (list.error) return <ErrorBox text={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  return (
    <>
      {list.data.length === 0 && <Empty>Все оплаты привязаны</Empty>}
      {list.data.map((p) => (
        <div key={p.id} className="block">
          <b>{p.title}</b>
          <p className="sub">{money(p.amount)} · {formatDateMsk(p.paidAt)}</p>
          <p className="sub mono">{p.id}</p>
          <div className="btns">
            <button className="mb sm" onClick={() => { setPayId(p.id); setResult(null); setFormErr(null); }}>Привязать</button>
          </div>
        </div>
      ))}
      <form className="pform" noValidate onSubmit={(e) => { e.preventDefault(); void assign(); }}>
        <div className="block">
          <b>Перепривязать</b>
          <label className="field"><span>ID платежа</span><input value={payId} onChange={(e) => setPayId(e.target.value)} /></label>
          <label className="field"><span>Telegram id</span><input inputMode="numeric" value={userId} onChange={(e) => setUserId(e.target.value)} /></label>
          {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
          {result && <p className={`note ${result === SENT ? 'ok' : ''}`} role="status">{result}</p>}
          <button type="submit" className="mb sm" disabled={act.busy}>Привязать к Telegram id</button>
        </div>
      </form>
    </>
  );
}

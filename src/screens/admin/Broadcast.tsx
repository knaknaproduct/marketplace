import { useState } from 'react';
import type { Broadcast as BroadcastRow } from '../../../shared/types';
import { api } from '../../lib/api';
import { useAction } from '../../lib/useLoad';

const SEGMENTS: [BroadcastRow['segment'], string][] = [['all', 'Все пользователи'], ['authors', 'Только авторы'], ['buyers', 'Только покупатели']];

export function Broadcast() {
  const [text, setText] = useState('');
  const [segment, setSegment] = useState<BroadcastRow['segment']>('all');
  const [count, setCount] = useState<number | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const act = useAction();

  async function ask() {
    setFormErr(null);
    setSent(false);
    if (!text.trim()) return setFormErr('Введите текст рассылки');
    const r = await act.run(() => api<{ count: number }>(`/api/admin/broadcasts/count?segment=${segment}`));
    if (r) setCount(r.count);
  }

  async function send() {
    const r = await act.run(() => api<BroadcastRow>('/api/admin/broadcasts', { method: 'POST', body: JSON.stringify({ text: text.trim(), segment }) }));
    if (!r) return;
    setCount(null);
    setText('');
    setSent(true);
  }

  return (
    <form className="pform" noValidate onSubmit={(e) => { e.preventDefault(); void ask(); }}>
      <div className="block">
        <p className="note">Не пишите цены и ссылки на сайт или оплату: за это Telegram может отключить бота</p>
        <label className="field"><span>Текст рассылки</span><textarea rows={5} maxLength={4000} value={text} onChange={(e) => { setText(e.target.value); setCount(null); }} /></label>
        <label className="field">
          <span>Получатели</span>
          <select value={segment} onChange={(e) => { setSegment(e.target.value as BroadcastRow['segment']); setCount(null); }}>
            {SEGMENTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
        {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
        {sent && <p className="note ok" role="status">Рассылка запущена — сообщения уходят в фоне</p>}
        {count === null && <button type="submit" className="mb sm" disabled={act.busy}>Отправить…</button>}
      </div>
      {count === 0 && <p className="note err" role="alert">Получателей нет — отправлять некому</p>}
      {count !== null && count > 0 && (
        <div className="block">
          <p>Отправить рассылку {count.toLocaleString('ru-RU')} получателям? Отменить её после запуска нельзя.</p>
          <div className="btns">
            <button type="button" className="ghost" disabled={act.busy} onClick={() => setCount(null)}>Отмена</button>
            <button type="button" className="mb sm" disabled={act.busy} onClick={send}>Да, отправить</button>
          </div>
        </div>
      )}
    </form>
  );
}

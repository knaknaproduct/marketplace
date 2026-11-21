import { useState } from 'react';
import type { ProductCard as Card } from '../../server/routes/catalog';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { errorText, useLoad } from '../lib/useLoad';

type Purchase = { product: Card; paidAt: number; delivered: boolean };

const HINT = 'Если файлы не пришли — откройте чат с ботом и нажмите «Запустить»';
const date = (sec: number) => new Date(sec * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export function Purchases({ onOpen }: { onOpen(id: string): void }) {
  const { data, error, reload, setData } = useLoad(() => api<Purchase[]>('/api/purchases'));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string; bad?: boolean } | null>(null);

  async function resend(id: string) {
    setBusy(id);
    setNote(null);
    try {
      const { delivered } = await api<{ delivered: boolean }>(`/api/purchases/${id}/resend`, { method: 'POST' });
      setNote(delivered ? { id, text: 'Файлы отправлены в чат с ботом' } : { id, text: HINT, bad: true });
      if (delivered) setData((list) => list.map((p) => (p.product.id === id ? { ...p, delivered: true } : p)));
    } catch (e) {
      setNote({ id, text: errorText(e), bad: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <h1 className="page-title">Покупки</h1>
      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && data.length === 0 && <Empty>Пока нет покупок. Купленные файлы приходят в чат с ботом.</Empty>}
      {data?.map(({ product, paidAt, delivered }) => (
        <div key={product.id} className="purchase">
          <div className="list">
            <ProductCard product={product} layout="row" onOpen={onOpen} />
          </div>
          <div className="pinfo">
            <span>Куплено {date(paidAt)}</span>
            <button className="link" disabled={busy === product.id} onClick={() => resend(product.id)}>
              {delivered ? 'Отправить ещё раз' : 'Получить файлы'}
            </button>
          </div>
          {!delivered && <p className="note">{HINT}</p>}
          {note?.id === product.id && (
            <p className={`note${note.bad ? ' err' : ''}`} role="status">
              {note.text}
            </p>
          )}
        </div>
      ))}
    </>
  );
}

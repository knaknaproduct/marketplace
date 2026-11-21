import { useEffect, useState } from 'react';
import type { ProductCard as Card } from '../../server/routes/catalog';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { loadMe } from '../lib/me';
import { tg } from '../lib/telegram';
import { errorText, useLoad } from '../lib/useLoad';

type Purchase = { product: Card; paidAt: number; delivered: boolean };

const HINT = 'Если файлы не пришли — откройте чат с ботом и нажмите «Запустить»';
const date = (sec: number) => new Date(sec * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

/** Имя бота из appLink вида https://t.me/<бот>/<app>; иначе null. */
const botLink = (appLink: string): string | null => {
  const m = /^https:\/\/t\.me\/([A-Za-z0-9_]+)/.exec(appLink);
  return m ? `https://t.me/${m[1]}?start=` : null;
};

export function Purchases({ onOpen }: { onOpen(id: string): void }) {
  const { data, error, reload, setData } = useLoad(() => api<Purchase[]>('/api/purchases'));
  const [botUrl, setBotUrl] = useState<string | null>(null);
  useEffect(() => {
    loadMe().then((me) => setBotUrl(botLink(me.appLink)), () => {});
  }, []);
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
          {!delivered && (
            <p className="note">
              {HINT}
              {botUrl && (
                <>
                  {' '}
                  <button className="link" onClick={() => tg.openTelegramLink(botUrl)}>
                    Открыть чат с ботом
                  </button>
                </>
              )}
            </p>
          )}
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

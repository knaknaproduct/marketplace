import { useEffect, useState } from 'react';
import type { ProductPage } from '../../server/routes/catalog';
import { ProductCard, discountOf, formatLabel, formatPrice } from '../components/ProductCard';
import { ReportDialog } from '../components/ReportDialog';
import { ErrorBox, Loading } from '../components/Status';
import { api } from '../lib/api';
import { loadMe, useMe } from '../lib/me';
import { tg } from '../lib/telegram';
import { errorText, useLoad } from '../lib/useLoad';

const HINT = 'Если файлы не пришли — откройте чат с ботом и нажмите «Запустить»';

/** Экран товара. Для own — оплата внутри приложения, для external — только переход к автору. */
export function Product({ id, onOpen }: { id: string; onOpen(id: string): void }) {
  const { data: p, error, reload, setData } = useLoad(() => api<ProductPage>(`/api/products/${id}`));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [report, setReport] = useState(false);
  const [shot, setShot] = useState(0);
  const { me } = useMe();
  const [blocked, setBlocked] = useState(false);

  // Вернулись из оплаты — подтягиваем «куплено».
  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [reload]);

  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!p) return <Loading />;

  const fail = (e: unknown) => setNote({ text: errorText(e), bad: true });

  async function block() {
    if (!window.confirm('Заблокировать товар? Он пропадёт из каталога.')) return;
    await run(async () => {
      await api(`/api/admin/products/${id}/block`, { method: 'POST' });
      setBlocked(true);
      setNote({ text: 'Товар заблокирован' });
    });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNote(null);
    try {
      await action();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const buy = () =>
    run(async () => {
      const { url } = await api<{ url: string }>(`/api/products/${id}/buy`, { method: 'POST' });
      tg.openLink(url);
    });

  const resend = () =>
    run(async () => {
      const { delivered } = await api<{ delivered: boolean }>(`/api/purchases/${id}/resend`, { method: 'POST' });
      setNote(delivered ? { text: 'Файлы отправлены в чат с ботом' } : { text: HINT, bad: true });
    });

  function buyExternal() {
    // Ссылку открываем сразу, в том же жесте; событие — фоном, статистика не должна мешать покупке.
    api('/api/events', { method: 'POST', body: JSON.stringify({ productId: id, type: 'buy_click' }) }).catch(() => {});
    if (p!.buyUrl) tg.openUrl(p!.buyUrl);
  }

  async function share() {
    api('/api/events', { method: 'POST', body: JSON.stringify({ productId: id, type: 'share' }) }).catch(() => {});
    try {
      const { appLink } = await loadMe();
      tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(`${appLink}?startapp=p_${id}`)}`);
    } catch (e) {
      fail(e);
    }
  }

  async function toggleFavorite() {
    const on = !p!.isFavorite;
    setData((d) => ({ ...d, isFavorite: on }));
    try {
      await api(`/api/favorites/${id}`, { method: on ? 'PUT' : 'DELETE' });
    } catch (e) {
      setData((d) => ({ ...d, isFavorite: !on }));
      fail(e);
    }
  }

  const discount = discountOf(p);
  const shots = [p.coverUrl, ...p.previewUrls].filter((u): u is string => !!u);
  const external = p.kind === 'external';

  return (
    <>
      <div className="hero">
        {shots[shot] && <img src={shots[shot]} alt="" />}
        <h1 className="t">{p.title}</h1>
        {p.summary && <span className="s">{p.summary}</span>}
      </div>
      {shots.length > 1 && (
        <div className="thumbs">
          {shots.map((u, i) => (
            <button key={u} className={i === shot ? 'on' : ''} aria-label={`Изображение ${i + 1}`} onClick={() => setShot(i)}>
              <img src={u} alt="" />
            </button>
          ))}
        </div>
      )}

      <div className="block">
        <div className="meta">
          <span className="tag">{formatLabel(p.format)}</span>
          {external ? <span className="tag">Товар автора</span> : <span className="tag">Полка</span>}
        </div>
        <div className="price">
          <b>{formatPrice(p.price)}</b>
          {discount > 0 && (
            <>
              <s>{formatPrice(p.oldPrice!)}</s>
              <em>−{discount}%</em>
            </>
          )}
        </div>
      </div>

      {p.author && (
        <div className="block author">
          <span className="ava" aria-hidden="true">
            {p.author.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="x">
            <b>{p.author.name}</b>
            <span>Автор</span>
          </span>
          {p.author.contactUrl && (
            <button className="link" onClick={() => tg.openUrl(p.author!.contactUrl)}>
              Написать
            </button>
          )}
        </div>
      )}

      {p.description && (
        <>
          <div className="lbl">Описание</div>
          <div className="block desc">{p.description}</div>
        </>
      )}

      {p.similar.length > 0 && (
        <>
          <div className="h">
            <h3>Похожие</h3>
          </div>
          <div className="row">
            {p.similar.map((s) => (
              <ProductCard key={s.id} product={s} onOpen={onOpen} />
            ))}
          </div>
        </>
      )}

      {p.disclaimer && (
        <div className="warn">
          <p>{p.disclaimer}</p>
          <button className="link" onClick={() => setReport(true)}>
            Пожаловаться
          </button>
        </div>
      )}

      {me?.isAdmin && p.status !== 'blocked' && !blocked && (
        <button className="link del" disabled={busy} onClick={block}>
          Заблокировать
        </button>
      )}

      {note && (
        <p className={`note${note.bad ? ' err' : ''}`} role="status">
          {note.text}
        </p>
      )}

      <div className="cta">
        <button
          className={`ib fav${p.isFavorite ? ' on' : ''}`}
          aria-label={p.isFavorite ? 'Убрать из избранного' : 'В избранное'}
          onClick={toggleFavorite}
        >
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
          </svg>
        </button>
        <button className="ib share" aria-label="Поделиться" onClick={share}>
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v12M7 8l5-5 5 5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5" />
          </svg>
        </button>
        {external ? (
          <button className="mb" onClick={buyExternal}>
            Купить у автора
          </button>
        ) : p.purchased ? (
          <button className="mb" disabled={busy} onClick={resend}>
            Получить файлы
          </button>
        ) : (
          <button className="mb" disabled={busy} onClick={buy}>
            Купить за {formatPrice(p.price)}
          </button>
        )}
      </div>

      {report && <ReportDialog productId={id} onClose={() => setReport(false)} />}
    </>
  );
}


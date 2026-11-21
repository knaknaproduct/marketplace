import { useState } from 'react';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

/** Ответ /api/admin/promo-links: ссылка уже собрана сервером (link) + статистика. */
type PromoLinkRow = {
  code: string; label: string; trialDays: number; createdAt: number; link: string;
  users: number; authors: number; purchases: number; revenuePurchases: number; revenueAuthors: number;
};
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const CODE = /^[a-z0-9_]{2,32}$/;

/** «Скопировать»: clipboard API, а если его нет или он отказал — показываем выделяемое поле. */
function CopyLink({ link }: { link: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'manual'>('idle');
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(link);
      setState('ok');
    } catch {
      setState('manual');
    }
  }
  return (
    <>
      <button className="mb sm" onClick={copy}>Скопировать</button>
      {state === 'ok' && <span className="note ok" role="status">Скопировано</span>}
      {state === 'manual' && (
        <input className="ta" readOnly aria-label="Ссылка" value={link} autoFocus onFocus={(e) => e.currentTarget.select()} />
      )}
    </>
  );
}

export function PromoLinks() {
  const list = useLoad(() => api<PromoLinkRow[]>('/api/admin/promo-links'));
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('0');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [created, setCreated] = useState<PromoLinkRow | null>(null);
  const act = useAction();

  async function create() {
    setFormErr(null);
    if (!CODE.test(code)) return setFormErr('Код: a-z, 0-9 и _, от 2 до 32 символов');
    if (!/^\d{1,3}$/.test(days.trim()) || Number(days) > 365) return setFormErr('Пробных дней — число от 0 до 365');
    const row = await act.run(() => api<PromoLinkRow>('/api/admin/promo-links', { method: 'POST', body: JSON.stringify({ code, label: label.trim(), trialDays: Number(days) }) }));
    if (!row) return;
    setCreated(row);
    setCode('');
    setLabel('');
    list.reload();
  }

  return (
    <>
      <form className="pform" noValidate onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <div className="block">
          <label className="field"><span>Код</span><input value={code} maxLength={32} placeholder="например, ig_reels" onChange={(e) => setCode(e.target.value)} /></label>
          <label className="field"><span>Подпись</span><input value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} /></label>
          <label className="field"><span>Пробных дней</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
          {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
          <button type="submit" className="mb sm" disabled={act.busy}>Создать ссылку</button>
        </div>
      </form>
      {created && (
        <div className="block">
          <div className="lbl">Готовая ссылка</div>
          <p className="desc linkbox">{created.link}</p>
          <CopyLink key={created.code} link={created.link} />
        </div>
      )}
      <div className="lbl">Все ссылки</div>
      {list.error && <ErrorBox text={list.error} onRetry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data?.length === 0 && <Empty>Ссылок пока нет</Empty>}
      {list.data?.map((l) => (
        <div key={l.code} className="block">
          <b>{l.label || l.code}</b>
          <p className="sub">{l.code} · пробный период {l.trialDays} дн.</p>
          <p className="sub">Пришло {l.users} · авторов {l.authors} · покупок {l.purchases}</p>
          <p className="sub">Выручка: покупки {money(l.revenuePurchases)}</p>
          <p className="sub">Выручка: от авторов {money(l.revenueAuthors)}</p>
          <p className="desc linkbox">{l.link}</p>
          <CopyLink link={l.link} />
        </div>
      ))}
    </>
  );
}

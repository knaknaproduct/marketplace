import { useState } from 'react';
import type { Tariff } from '../../../shared/types';
import { api } from '../../lib/api';
import { ErrorBox, Loading } from '../../components/Status';
import { useAction, useLoad } from '../../lib/useLoad';

const CODES: [Tariff['code'], string][] = [['sub', 'Подписка автора'], ['top', 'Топ раздела'], ['banner', 'Баннер'], ['mailing', 'Рассылка']];
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const isInt = (s: string) => /^\d{1,7}$/.test(s.trim());

/** Поля заполнены текущими значениями; на сервер уходит только изменённое. */
function TariffCard({ cur, name }: { cur: Tariff; name: string }) {
  const code = cur.code;
  const [saved, setSaved] = useState<Tariff>(cur);
  const [price, setPrice] = useState(String(cur.price));
  const [days, setDays] = useState(String(cur.days));
  const [slots, setSlots] = useState(cur.slots === null ? '' : String(cur.slots));
  const [unlimited, setUnlimited] = useState(cur.slots === null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();
  const hasSlots = code === 'top' || code === 'banner';

  async function save() {
    setFormErr(null);
    const body: Record<string, number | null> = {};
    for (const [k, v, max] of [['price', price, 1_000_000], ['days', days, 3650], ['slots', slots, 1000]] as const) {
      if (k === 'slots' && (!hasSlots || unlimited)) continue;
      if (k === 'days' && code === 'mailing') continue;
      if (!isInt(v) || Number(v) > max) return setFormErr(`${k === 'price' ? 'Цена' : k === 'days' ? 'Дни' : 'Места'}: целое число от 0 до ${max.toLocaleString('ru-RU')}`);
      if (Number(v) !== saved[k]) body[k] = Number(v);
    }
    if (hasSlots && unlimited && saved.slots !== null) body.slots = null;
    if (Object.keys(body).length === 0) return setFormErr('Ничего не изменено');
    const t = await act.run(() => api<Tariff>(`/api/admin/tariffs/${code}`, { method: 'PATCH', body: JSON.stringify(body) }));
    if (!t) return;
    setSaved(t);
    setPrice(String(t.price)); setDays(String(t.days)); setSlots(t.slots === null ? '' : String(t.slots)); setUnlimited(t.slots === null);
  }

  return (
    <form className="block" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <b>{name}</b>
      <p className="sub">Сейчас: {money(saved.price)}{saved.days ? ` · ${saved.days} дн.` : ''}{hasSlots ? ` · мест: ${saved.slots ?? 'без лимита'}` : ''}</p>
      <label className="field"><span>Цена, ₽ ({name})</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      {code !== 'mailing' && <label className="field"><span>Срок, дней ({name})</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>}
      {hasSlots && (
        <>
          <label className="field"><span>Мест ({name})</span><input inputMode="numeric" value={slots} disabled={unlimited} onChange={(e) => setSlots(e.target.value)} /></label>
          <label className="chk"><input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} /><span>Без лимита мест</span></label>
        </>
      )}
      {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
      <button type="submit" className="mb sm" disabled={act.busy}>Сохранить тариф</button>
    </form>
  );
}

export function Tariffs() {
  const list = useLoad(() => api<Tariff[]>('/api/admin/tariffs'));
  if (list.error) return <ErrorBox text={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const data = list.data;
  return <>{CODES.flatMap(([c, n]) => data.filter((t) => t.code === c).map((t) => <TariffCard key={c} cur={t} name={n} />))}</>;
}

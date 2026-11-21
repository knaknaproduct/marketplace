import { useState } from 'react';
import type { Tariff } from '../../../shared/types';
import { api } from '../../lib/api';
import { useAction } from '../../lib/useLoad';

const CODES: [Tariff['code'], string][] = [['sub', 'Подписка автора'], ['top', 'Топ раздела'], ['banner', 'Баннер'], ['mailing', 'Рассылка']];
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const isInt = (s: string) => /^\d{1,7}$/.test(s.trim());

/**
 * У сервера нет чтения тарифов в админке, поэтому поля пустые: меняется только заполненное,
 * а после сохранения показываются значения, которые вернул сервер.
 */
function TariffCard({ code, name }: { code: Tariff['code']; name: string }) {
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('');
  const [slots, setSlots] = useState('');
  const [unlimited, setUnlimited] = useState(false);
  const [saved, setSaved] = useState<Tariff | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();
  const hasSlots = code === 'top' || code === 'banner';

  async function save() {
    setFormErr(null);
    const body: Record<string, number | null> = {};
    for (const [k, v, max] of [['price', price, 1_000_000], ['days', days, 3650], ['slots', unlimited ? '' : slots, 1000]] as const) {
      if (!v.trim()) continue;
      if (!isInt(v) || Number(v) > max) return setFormErr(`${k === 'price' ? 'Цена' : k === 'days' ? 'Дни' : 'Места'}: целое число от 0 до ${max.toLocaleString('ru-RU')}`);
      body[k] = Number(v);
    }
    if (hasSlots && unlimited) body.slots = null;
    if (Object.keys(body).length === 0) return setFormErr('Заполните хотя бы одно поле');
    const t = await act.run(() => api<Tariff>(`/api/admin/tariffs/${code}`, { method: 'PATCH', body: JSON.stringify(body) }));
    if (!t) return;
    setSaved(t);
    setPrice(''); setDays(''); setSlots(''); setUnlimited(false);
  }

  return (
    <form className="block" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <b>{name}</b>
      {saved && (
        <p className="note ok" role="status">
          Сохранено: {money(saved.price)}{saved.days ? ` · ${saved.days} дн.` : ''}{hasSlots ? ` · мест: ${saved.slots ?? 'без лимита'}` : ''}
        </p>
      )}
      <label className="field"><span>Цена, ₽ ({name})</span><input inputMode="numeric" value={price} placeholder="не менять" onChange={(e) => setPrice(e.target.value)} /></label>
      {code !== 'mailing' && <label className="field"><span>Срок, дней ({name})</span><input inputMode="numeric" value={days} placeholder="не менять" onChange={(e) => setDays(e.target.value)} /></label>}
      {hasSlots && (
        <>
          <label className="field"><span>Мест ({name})</span><input inputMode="numeric" value={slots} disabled={unlimited} placeholder="не менять" onChange={(e) => setSlots(e.target.value)} /></label>
          <label className="chk"><input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} /><span>Без лимита мест</span></label>
        </>
      )}
      {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
      <button type="submit" className="mb sm" disabled={act.busy}>Сохранить тариф</button>
    </form>
  );
}

export function Tariffs() {
  return <>{CODES.map(([c, n]) => <TariffCard key={c} code={c} name={n} />)}</>;
}

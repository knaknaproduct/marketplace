import { useState } from 'react';
import type { AuthorProfile } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { api } from '../../lib/api';
import { tg } from '../../lib/telegram';
import { errorText } from '../../lib/useLoad';

const nowSec = () => Math.floor(Date.now() / 1000);

/** Статус подписки автора: оплаченный срок важнее пробного. */
export function subscriptionText(a: Pick<AuthorProfile, 'trialUntil' | 'paidUntil'>, now = nowSec()): { text: string; active: boolean } {
  if (a.paidUntil !== null && a.paidUntil > now) return { text: `Активна до ${formatDateMsk(a.paidUntil)}`, active: true };
  if (a.trialUntil !== null && a.trialUntil > now) return { text: `Пробный период до ${formatDateMsk(a.trialUntil)}`, active: true };
  return { text: 'Закончилась — товары скрыты из каталога', active: false };
}

export function Subscription({ author }: { author: AuthorProfile }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { text, active } = subscriptionText(author);

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/api/author/subscription', { method: 'POST' });
      tg.openLink(url);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="block">
      <b>Подписка</b>
      <p className={active ? 'note ok' : 'note err'} style={{ margin: '4px 0 0' }}>
        {text}
      </p>
      <button className="mb sm" disabled={busy} onClick={pay}>
        {active ? 'Продлить подписку' : 'Оплатить подписку'}
      </button>
      {error && (
        <p className="note err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

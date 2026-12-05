import type { AuthorProfile } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';

const nowSec = () => Math.floor(Date.now() / 1000);

/** Статус подписки автора: оплаченный срок важнее пробного. */
export function subscriptionText(a: Pick<AuthorProfile, 'trialUntil' | 'paidUntil'>, now = nowSec()): { text: string; active: boolean } {
  if (a.paidUntil !== null && a.paidUntil > now) return { text: `Активна до ${formatDateMsk(a.paidUntil)}`, active: true };
  if (a.trialUntil !== null && a.trialUntil > now) return { text: `Пробный период до ${formatDateMsk(a.trialUntil)}`, active: true };
  return { text: 'Закончилась — товары скрыты из каталога', active: false };
}

/** Только статус: в Telegram подписку не продаём, продление оформляет администратор. */
export function Subscription({ author }: { author: AuthorProfile }) {
  const { text, active } = subscriptionText(author);
  return (
    <div className="block">
      <b>Подписка</b>
      <p className={active ? 'note ok' : 'note err'} style={{ margin: '4px 0 0' }}>
        {text}
      </p>
      <p className="note">Продление оформляет администратор площадки</p>
    </div>
  );
}

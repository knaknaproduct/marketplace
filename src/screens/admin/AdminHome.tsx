import { ErrorBox, Loading } from '../../components/Status';
import { meErrorText, useMe } from '../../lib/me';
import type { AdminView } from '../../lib/router';
import { Broadcast } from './Broadcast';
import { CatalogAdmin } from './CatalogAdmin';
import { Orders } from './Orders';
import { PromoLinks } from './PromoLinks';
import { Reports } from './Reports';
import { Summary } from './Summary';
import { Tariffs } from './Tariffs';
import { Unclaimed } from './Unclaimed';

const MENU: [AdminView, string, string][] = [
  ['summary', 'Сводка', 'Выручка и новые пользователи'],
  ['catalog', 'Каталог', 'Разделы, подборки, свои товары'],
  ['reports', 'Жалобы', 'Модерация товаров'],
  ['orders', 'Заказы услуг', 'Выполнение и услуги'],
  ['unclaimed', 'Непривязанные оплаты', 'Оплаты с сайта без Telegram, ручная привязка'],
  ['promo', 'Промо-ссылки', 'Реферальные ссылки и статистика'],
  ['tariffs', 'Тарифы', 'Цены и места продвижения'],
  ['broadcast', 'Рассылка', 'Сообщение пользователям бота'],
];

const TITLES = Object.fromEntries(MENU.map(([v, t]) => [v, t])) as Record<AdminView, string>;

function Body({ view }: { view: AdminView }) {
  switch (view) {
    case 'summary': return <Summary />;
    case 'catalog': return <CatalogAdmin />;
    case 'reports': return <Reports />;
    case 'orders': return <Orders />;
    case 'unclaimed': return <Unclaimed />;
    case 'promo': return <PromoLinks />;
    case 'tariffs': return <Tariffs />;
    case 'broadcast': return <Broadcast />;
  }
}

/** Админка; подэкран хранится в роутере (view), чтобы «Назад» Telegram вёл в меню, а оттуда в Профиль. */
export function AdminHome({ view, onView }: { view?: AdminView; onView(v?: AdminView): void }) {
  const { me, error, retry } = useMe();
  if (error) return <ErrorBox text={meErrorText(error)} onRetry={retry} />;
  if (!me) return <Loading />;
  if (!me.isAdmin) return <ErrorBox text="Только для администратора" />;

  if (view) {
    return (
      <>
        <button className="back-link" onClick={() => onView()}>‹ Админка</button>
        <h1 className="page-title">{TITLES[view]}</h1>
        <Body view={view} />
      </>
    );
  }
  return (
    <>
      <h1 className="page-title">Админка</h1>
      <div className="list menu">
        {MENU.map(([v, t, s]) => (
          <button key={v} className="li" onClick={() => onView(v)}>
            <span className="x"><b>{t}</b><span className="sub">{s}</span></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
    </>
  );
}

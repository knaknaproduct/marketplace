import { ErrorBox, Loading } from '../components/Status';
import { meErrorText, useMe } from '../lib/me';
import type { Route } from '../lib/router';

const RULES = [
  'Площадка не несёт ответственности за товары авторов. Покупка и оплата — напрямую у автора.',
  'Товары с пометкой «Полка» продаёт сама площадка: оплата внутри приложения, файлы приходят в чат с ботом.',
  'Если товар нарушает правила или обманывает — нажмите «Пожаловаться» на странице товара.',
];

export function Profile({ go }: { go(r: Route): void }) {
  const { me, error, retry } = useMe();
  if (error) return <ErrorBox text={meErrorText(error)} onRetry={retry} />;
  if (!me) return <Loading />;

  return (
    <>
      <h1 className="page-title">Профиль</h1>
      <div className="block">
        <b>{me.name}</b>
      </div>

      <div className="list menu">
        <button className="li" onClick={() => go({ tab: 'profile', screen: { name: 'author' } })}>
          <span className="x">
            <b>{me.author ? 'Кабинет автора' : 'Стать автором'}</b>
            <span className="sub">{me.author ? 'Ваши товары и продвижение' : 'Продавайте свои товары на площадке'}</span>
          </span>
          <span className="chev" aria-hidden="true">›</span>
        </button>
        {me.isAdmin && (
          <button className="li" onClick={() => go({ tab: 'profile', screen: { name: 'admin' } })}>
            <span className="x">
              <b>Админка</b>
            </span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        )}
      </div>

      <div className="lbl">Правила площадки</div>
      <div className="block rules">
        {RULES.map((r) => (
          <p key={r}>{r}</p>
        ))}
      </div>
    </>
  );
}

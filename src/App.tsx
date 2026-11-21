import { useEffect } from 'react';
import { TabBar } from './components/TabBar';
import { Catalog } from './screens/Catalog';
import { Favorites } from './screens/Favorites';
import { Home } from './screens/Home';
import { Product } from './screens/Product';
import { AuthorHome } from './screens/author/AuthorHome';
import { Profile } from './screens/Profile';
import { Purchases } from './screens/Purchases';
import { ApiError } from './lib/api';
import { meErrorText, useMe } from './lib/me';
import { useRoute } from './lib/router';
import { tg } from './lib/telegram';

/** Заглушка админки: её делает задача 16. */
function Placeholder({ title }: { title: string }) {
  return (
    <section className="placeholder">
      <h1>{title}</h1>
      <p>Скоро здесь появится содержимое</p>
    </section>
  );
}

export function App() {
  const { route, go, back } = useRoute();
  const { error, retry } = useMe();
  useEffect(() => tg.ready(), []);

  // Без /api/me приложение работать не может (401 — initData не принят): показываем причину, а не пустой экран.
  if (error) {
    return (
      <section className="placeholder">
        <h1>Не удалось загрузить</h1>
        <p role="alert">{meErrorText(error)}</p>
        {!(error instanceof ApiError && error.status === 401) && (
          <button className="mb" onClick={retry}>
            Повторить
          </button>
        )}
      </section>
    );
  }

  const { screen, tab } = route;
  const open = (id: string) => go({ tab, screen: { name: 'product', id } });

  let content;
  if (screen?.name === 'product') content = <Product key={screen.id} id={screen.id} onOpen={open} />;
  else if (screen?.name === 'section') content = <Catalog key={screen.id} sectionId={screen.id} onOpen={open} />;
  else if (screen?.name === 'author') content = <AuthorHome view={screen.view} onView={(view) => go({ tab, screen: { name: 'author', view } })} />;
  else if (screen?.name === 'admin') content = <Placeholder title="Админка" />;
  else if (tab === 'home')
    content = <Home onOpen={open} onSection={(id) => go({ tab, screen: { name: 'section', id } })} onSearch={(q) => go({ tab: 'catalog', q })} />;
  else if (tab === 'catalog') content = <Catalog key={route.q ?? ''} initialQuery={route.q} onOpen={open} />;
  else if (tab === 'favorites') content = <Favorites onOpen={open} />;
  else if (tab === 'purchases') content = <Purchases onOpen={open} />;
  else content = <Profile go={go} />;

  return (
    <div className="screen">
      {screen && !tg.inTelegram && (
        <button className="back" onClick={back}>
          ‹ Назад
        </button>
      )}
      {content}
      <TabBar active={tab} onSelect={(t) => go({ tab: t })} />
    </div>
  );
}

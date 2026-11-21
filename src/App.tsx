import { useEffect } from 'react';
import { TabBar, TABS } from './components/TabBar';
import { useRoute } from './lib/router';
import { tg } from './lib/telegram';

/** Заглушки экранов: 14–16 заменят их покупательскими, авторскими и админскими. */
function Placeholder({ title, hint }: { title: string; hint?: string }) {
  return (
    <section className="placeholder">
      <h1>{title}</h1>
      <p>{hint ?? 'Скоро здесь появится содержимое'}</p>
    </section>
  );
}

export function App() {
  const { route, go } = useRoute();
  useEffect(() => tg.ready(), []);

  const { screen } = route;
  const title = TABS.find((t) => t.tab === route.tab)!.label;

  return (
    <div className="screen">
      {screen ? (
        <Placeholder title={screen.name === 'product' ? 'Товар' : screen.name === 'section' ? 'Раздел' : screen.name === 'author' ? 'Кабинет автора' : 'Админка'} />
      ) : (
        <Placeholder title={title} />
      )}
      <TabBar active={route.tab} onSelect={(tab) => go({ tab })} />
    </div>
  );
}

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { loadMe } from './me';
import { tg } from './telegram';

export type Tab = 'home' | 'catalog' | 'favorites' | 'purchases' | 'profile';
/** Подэкран кабинета автора; edit — id товара. */
export type AuthorView = 'new' | 'stats' | 'promo' | { edit: string };
/** Подэкран админки. */
export type AdminView = 'catalog' | 'reports' | 'tariffs' | 'promo' | 'orders' | 'broadcast' | 'summary' | 'unclaimed';
export type Screen =
  | { name: 'product'; id: string }
  | { name: 'section'; id: string }
  | { name: 'author'; view?: AuthorView }
  | { name: 'admin'; view?: AdminView };
/** q — поисковый запрос, с которым открывается каталог. */
export type Route = { tab: Tab; screen?: Screen; q?: string };

const HOME: Route = { tab: 'home' };
let current: Route = HOME;
const listeners = new Set<() => void>();

function set(next: Route) {
  current = next;
  // «Назад» Telegram нужна только на экране поверх вкладки.
  tg.backButton(next.screen ? back : null);
  listeners.forEach((l) => l());
}

function back() {
  const s = current.screen;
  // Из подэкрана кабинета/админки — в сам кабинет, оттуда — на вкладку.
  if ((s?.name === 'author' || s?.name === 'admin') && s.view) set({ tab: current.tab, screen: { name: s.name } });
  else if (s) set({ tab: current.tab });
}

function go(r: Route) {
  set(r);
}

let startHandled = false;

/** Для тестов. */
export function resetRouter() {
  current = HOME;
  startHandled = false;
  tg.backButton(null);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useRoute(): { route: Route; go(r: Route): void; back(): void } {
  const route = useSyncExternalStore(subscribe, () => current);

  // Старт из бота: p_<id> открывает карточку поверх текущей вкладки (один раз за запуск).
  useEffect(() => {
    if (startHandled) return;
    startHandled = true;
    loadMe()
      .then((me) => {
        if (me.startProduct) set({ tab: current.tab, screen: { name: 'product', id: me.startProduct } });
      })
      .catch(() => {
        /* сбой /api/me показывает App (useMe); здесь остаёмся на главной */
      });
  }, []);

  return { route, go: useCallback(go, []), back: useCallback(back, []) };
}

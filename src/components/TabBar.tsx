import type { ReactElement } from 'react';
import type { Tab } from '../lib/router';

const ICONS: Record<Tab, ReactElement> = {
  home: <path d="M4 10.5 12 4l8 6.5V20h-5v-6h-6v6H4z" />,
  catalog: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="2" />
      <rect x="13" y="4" width="7" height="7" rx="2" />
      <rect x="4" y="13" width="7" height="7" rx="2" />
      <rect x="13" y="13" width="7" height="7" rx="2" />
    </>
  ),
  favorites: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  purchases: (
    <>
      <path d="M5 8h14l-1 12H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" />
    </>
  ),
};

export const TABS: { tab: Tab; label: string }[] = [
  { tab: 'home', label: 'Главная' },
  { tab: 'catalog', label: 'Каталог' },
  { tab: 'favorites', label: 'Избранное' },
  { tab: 'purchases', label: 'Покупки' },
  { tab: 'profile', label: 'Профиль' },
];

export function TabBar({ active, onSelect }: { active: Tab; onSelect(tab: Tab): void }) {
  return (
    <nav className="tabs" aria-label="Разделы">
      {TABS.map(({ tab, label }) => (
        <button key={tab} className="tab" aria-current={tab === active ? 'page' : undefined} onClick={() => onSelect(tab)}>
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[tab]}
          </svg>
          {label}
        </button>
      ))}
    </nav>
  );
}

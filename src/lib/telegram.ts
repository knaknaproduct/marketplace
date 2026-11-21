// Тонкая обёртка над Telegram.WebApp. Вне Telegram (обычный браузер) всё безопасно
// превращается в no-op, а в `npm run dev` initData подставляет плагин dev/devApi.ts.
// Цвета темы Telegram сам кладёт в --tg-theme-* (см. styles.css), перекрашивать их не нужно.

interface WebApp {
  initData: string;
  ready(): void;
  expand(): void;
  HapticFeedback?: { impactOccurred(style: 'light' | 'medium'): void };
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  isVersionAtLeast?(version: string): boolean;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  openTelegramLink?(url: string): void;
  openLink?(url: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

const webApp = (): WebApp | undefined => window.Telegram?.WebApp;

let backHandler: (() => void) | null = null;

export const tg = {
  /** Открыто внутри Telegram. */
  get inTelegram(): boolean {
    return Boolean(webApp()?.initData);
  },
  get initData(): string {
    // DEV — константа Vite: в production-сборке ветка вырезается вместе с тестовой подписью.
    return webApp()?.initData || (import.meta.env.DEV ? import.meta.env.VITE_DEV_INIT_DATA ?? '' : '');
  },
  ready() {
    const w = webApp();
    w?.ready();
    w?.expand();
    // Шапка и фон — цвета темы Telegram (Telegram 6.1+).
    if (w?.isVersionAtLeast?.('6.1')) {
      w.setHeaderColor?.('secondary_bg_color');
      w.setBackgroundColor?.('secondary_bg_color');
    }
  },
  /** Ссылка t.me внутри Telegram; вне Telegram — в новой вкладке. */
  openTelegramLink(url: string) {
    const w = webApp();
    if (w?.openTelegramLink) w.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
  },
  /** Внешняя ссылка: во встроенном браузере Telegram; вне Telegram — в новой вкладке. */
  openLink(url: string) {
    const w = webApp();
    if (w?.openLink) w.openLink(url);
    else window.open(url, '_blank', 'noopener');
  },
  /** Ссылка из данных автора: только http(s); t.me открывается средствами Telegram. */
  openUrl(url: string) {
    if (!/^https?:\/\//i.test(url)) return;
    if (/^https:\/\/t\.me\//i.test(url)) tg.openTelegramLink(url);
    else tg.openLink(url);
  },
  haptic() {
    webApp()?.HapticFeedback?.impactOccurred('light');
  },
  /** Показать «назад» Telegram с обработчиком или спрятать (null). */
  backButton(onClick: (() => void) | null) {
    const bb = webApp()?.BackButton;
    if (!bb) return;
    if (backHandler) bb.offClick(backHandler);
    backHandler = onClick;
    if (onClick) {
      bb.onClick(onClick);
      bb.show();
    } else {
      bb.hide();
    }
  },
};

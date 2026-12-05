import type { Bot } from './bot';
import type { Mailer } from './mailer';
import type { Repo } from './repo';

export type Deps = {
  repo: Repo;
  bot: Bot;
  botToken: string;
  now: () => number;
  adminIds: number[];
  /** allowDemo: принимать платежи при demo_mode (только для тестовой покупки). */
  prodamus: { shopUrl: string; secret: string; allowDemo?: boolean };
  /** https://t.me/<бот>/<app> */
  appLink: string;
  botWebhookSecret: string;
  cronSecret?: string;
  /** Какая база подключена — для /api/health (по умолчанию memory). */
  repoKind?: 'supabase' | 'memory';
  /** Адрес сайта без «/» на конце (env SITE_URL); null — сайта нет. */
  siteUrl: string | null;
  /** Секрет подписи ссылок привязки и меток (env LINK_SECRET). */
  linkSecret: string;
  /** Продажи на сайте открыты (env SITE_SALES === '1'). */
  salesOpen: boolean;
  /** Отправка писем; без настроек — noMailer (сбой уходит админам). */
  mailer: Mailer;
  /** Данные продавца для оферты и политики, простой текст (env SELLER_INFO); '' — ещё не указаны. */
  sellerInfo: string;
};

/** "1, 2" -> [1, 2]; пустые, нечисловые и неположительные/нецелые значения отбрасываются. */
export function parseAdminIds(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

/** SITE_URL -> адрес без «/» на конце; пустое значение — сайта нет, непонятное, не http(s) или с путём — сайт выключен с ошибкой в лог. */
export function parseSiteUrl(raw: string | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    console.error('SITE_URL не разобран, сайт выключен');
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    console.error('SITE_URL должен быть http(s), сайт выключен');
    return null;
  }
  // Ссылки сайта идут от корня домена, поэтому сайт в подпапке не работал бы.
  if (u.pathname !== '/') {
    console.error('SITE_URL должен быть без пути, сайт выключен');
    return null;
  }
  return u.origin;
}

/** Запрос пришёл на домен сайта? Порт входит в сравнение; все остальные хосты отдают приложение. */
export function isSiteHost(url: URL, siteUrl: string | null): boolean {
  return siteUrl !== null && url.host === new URL(siteUrl).host;
}

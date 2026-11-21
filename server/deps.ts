import type { Bot } from './bot';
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

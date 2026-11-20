import type { Bot } from './bot';
import type { Repo } from './repo';

export type Deps = {
  repo: Repo;
  bot: Bot;
  botToken: string;
  now: () => number;
  adminIds: number[];
  prodamus: { shopUrl: string; secret: string };
  /** https://t.me/<бот>/<app> */
  appLink: string;
  botWebhookSecret: string;
  cronSecret?: string;
};

import type { AuthorProfile, Product, User } from '../shared/types';

/** Серверная строка автора: добавляет служебные курсоры напоминаний. */
export type AuthorRow = AuthorProfile & { remindedFor: number | null; expiredNotifiedFor: number | null };

/** Серверная строка товара: поля, которые клиенту не отдаются. */
export type ProductRow = Product & { fileIds: string[]; discountPending: boolean };

export interface Repo {
  /** Создаёт пользователя или обновляет name/username; существующему `source` не меняет. */
  ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User>;
  getUser(id: number): Promise<User | null>;
  setBotBlocked(id: number, blocked: boolean): Promise<void>;
  getAuthor(userId: number): Promise<AuthorRow | null>;
  upsertAuthor(a: AuthorRow): Promise<void>;
}

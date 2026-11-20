import type { User } from '../shared/types';
import type { AuthorRow, Repo } from './repo';

/** Репозиторий в памяти для `npm run dev` и тестов. */
export class MemoryRepo implements Repo {
  private users = new Map<number, User>();
  private authors = new Map<number, AuthorRow>();

  constructor(private now: () => number = () => Math.floor(Date.now() / 1000)) {}

  async ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User> {
    const cur = this.users.get(u.id);
    const next: User = cur
      ? { ...cur, name: u.name, username: u.username }
      : { id: u.id, name: u.name, username: u.username, source: u.source, botBlocked: false, createdAt: this.now() };
    this.users.set(u.id, next);
    return { ...next };
  }

  async getUser(id: number): Promise<User | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async setBotBlocked(id: number, blocked: boolean): Promise<void> {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, botBlocked: blocked });
  }

  async getAuthor(userId: number): Promise<AuthorRow | null> {
    const a = this.authors.get(userId);
    return a ? { ...a } : null;
  }

  async upsertAuthor(a: AuthorRow): Promise<void> {
    this.authors.set(a.userId, { ...a });
  }
}

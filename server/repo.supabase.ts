import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { User } from '../shared/types';
import type { AuthorRow, Repo } from './repo';

type UserDbRow = {
  id: number;
  name: string;
  username: string | null;
  source: string | null;
  bot_blocked: boolean;
  created_at: number;
};

type AuthorDbRow = {
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  contact_url: string;
  trial_until: number | null;
  paid_until: number | null;
  reminded_for: number | null;
  expired_notified_for: number | null;
};

const USER_COLS = 'id, name, username, source, bot_blocked, created_at';
const AUTHOR_COLS =
  'user_id, display_name, avatar_url, contact_url, trial_until, paid_until, reminded_for, expired_notified_for';

const toUser = (r: UserDbRow): User => ({
  id: r.id,
  name: r.name,
  username: r.username,
  source: r.source,
  botBlocked: r.bot_blocked,
  createdAt: r.created_at,
});

const toAuthor = (r: AuthorDbRow): AuthorRow => ({
  userId: r.user_id,
  displayName: r.display_name,
  avatarUrl: r.avatar_url,
  contactUrl: r.contact_url,
  trialUntil: r.trial_until,
  paidUntil: r.paid_until,
  remindedFor: r.reminded_for,
  expiredNotifiedFor: r.expired_notified_for,
});

const fromAuthor = (a: AuthorRow): AuthorDbRow => ({
  user_id: a.userId,
  display_name: a.displayName,
  avatar_url: a.avatarUrl,
  contact_url: a.contactUrl,
  trial_until: a.trialUntil,
  paid_until: a.paidUntil,
  reminded_for: a.remindedFor,
  expired_notified_for: a.expiredNotifiedFor,
});

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    // cause сохраняет исходную ошибку PostgREST (code '23505' = нарушение уникальности).
    throw Object.assign(new Error(res.error.message, { cause: res.error }), {
      code: (res.error as { code?: string }).code,
    });
  }
  return res.data;
}

// Предикат видимости товара для SQL-фильтров следующих задач (то же правило, что isVisible):
// `status='published' and (author_id is null or greatest(coalesce(trial_until,0), coalesce(paid_until,0)) > :now)`.

export class SupabaseRepo implements Repo {
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  }

  async ensureUser(u: { id: number; name: string; username: string | null; source: string | null }): Promise<User> {
    // Вставка без перезаписи: существующий source и created_at остаются.
    check(
      await this.db
        .from('users')
        .upsert(
          { id: u.id, name: u.name, username: u.username, source: u.source, created_at: Math.floor(Date.now() / 1000) },
          { onConflict: 'id', ignoreDuplicates: true },
        ),
    );
    // Имя и username обновляем всегда, source не трогаем.
    const res = await this.db
      .from('users')
      .update({ name: u.name, username: u.username })
      .eq('id', u.id)
      .select(USER_COLS)
      .single();
    return toUser(check(res) as UserDbRow);
  }

  async getUser(id: number): Promise<User | null> {
    const r = check(await this.db.from('users').select(USER_COLS).eq('id', id).maybeSingle()) as UserDbRow | null;
    return r ? toUser(r) : null;
  }

  async setBotBlocked(id: number, blocked: boolean): Promise<void> {
    check(await this.db.from('users').update({ bot_blocked: blocked }).eq('id', id));
  }

  async getAuthor(userId: number): Promise<AuthorRow | null> {
    const r = check(
      await this.db.from('authors').select(AUTHOR_COLS).eq('user_id', userId).maybeSingle(),
    ) as AuthorDbRow | null;
    return r ? toAuthor(r) : null;
  }

  async upsertAuthor(a: AuthorRow): Promise<void> {
    check(await this.db.from('authors').upsert(fromAuthor(a), { onConflict: 'user_id' }));
  }
}

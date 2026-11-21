import type { Repo } from '../server/repo';
import { MemoryRepo } from '../server/repo.memory';
import { SupabaseRepo } from '../server/repo.supabase';

/** Голый адрес проекта: без пробелов, без `/rest/v1/` и хвостовых слэшей. */
export function normalizeSupabaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '').replace(/\/+$/, '');
}

/** SupabaseRepo, если заданы SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY; иначе MemoryRepo (локальная разработка). */
export function pickRepo(env: { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string }): Repo {
  const url = normalizeSupabaseUrl(env.SUPABASE_URL ?? '');
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  return url && key ? new SupabaseRepo(url, key) : new MemoryRepo();
}

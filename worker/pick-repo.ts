import type { Repo } from '../server/repo';
import { MemoryRepo } from '../server/repo.memory';
import { SupabaseRepo } from '../server/repo.supabase';

/** Голый адрес проекта: без пробелов, без `/rest/v1/` и хвостовых слэшей. */
export function normalizeSupabaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '').replace(/\/+$/, '');
}

export type RepoPick = { kind: 'supabase' | 'memory'; repo: Repo } | { kind: 'none'; repo: null };

/**
 * SupabaseRepo, если заданы SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY.
 * Иначе MemoryRepo — только при явном ALLOW_MEMORY_REPO=1 (локальная разработка); в проде без секретов
 * база «не настроена»: молча жить в памяти нельзя — оплата и вебхук попали бы в разные изоляты.
 */
export function pickRepo(env: { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string; ALLOW_MEMORY_REPO?: string }): RepoPick {
  const url = normalizeSupabaseUrl(env.SUPABASE_URL ?? '');
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (url && key) return { kind: 'supabase', repo: new SupabaseRepo(url, key) };
  if (env.ALLOW_MEMORY_REPO === '1') return { kind: 'memory', repo: new MemoryRepo() };
  return { kind: 'none', repo: null };
}

/** Обработчик на случай «база не настроена»: health отвечает repo:'none', остальные /api/* — 500. */
export function noDbHandler(): (req: Request) => Promise<Response> {
  const reply = (status: number, b: unknown) =>
    new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  return async (req) =>
    req.method === 'GET' && new URL(req.url).pathname === '/api/health'
      ? reply(200, { ok: true, repo: 'none' })
      : reply(500, { error: 'База не настроена' });
}

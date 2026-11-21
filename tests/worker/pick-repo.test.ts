import { pickRepo, normalizeSupabaseUrl, noDbHandler } from '../../worker/pick-repo';
import { MemoryRepo } from '../../server/repo.memory';
import { SupabaseRepo } from '../../server/repo.supabase';

test('нет ключей Supabase и нет ALLOW_MEMORY_REPO → база не настроена (repo: null)', () => {
  for (const env of [{}, { SUPABASE_URL: 'https://x.supabase.co' }, { SUPABASE_SERVICE_ROLE_KEY: 'k' }, { SUPABASE_URL: '  ', SUPABASE_SERVICE_ROLE_KEY: 'k' }, { ALLOW_MEMORY_REPO: '0' }]) {
    expect(pickRepo(env)).toEqual({ kind: 'none', repo: null });
  }
});

test('ALLOW_MEMORY_REPO=1 без ключей → MemoryRepo (локальная разработка)', () => {
  const p = pickRepo({ ALLOW_MEMORY_REPO: '1' });
  expect(p.kind).toBe('memory');
  expect(p.repo).toBeInstanceOf(MemoryRepo);
});

test('оба значения заданы → SupabaseRepo, даже при ALLOW_MEMORY_REPO=1', () => {
  const p = pickRepo({ SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', ALLOW_MEMORY_REPO: '1' });
  expect(p.kind).toBe('supabase');
  expect(p.repo).toBeInstanceOf(SupabaseRepo);
});

test('без базы: /api/health → repo none, остальные /api/* → 500 «База не настроена»', async () => {
  const h = noDbHandler();
  const health = await h(new Request('http://x/api/health'));
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({ ok: true, repo: 'none' });
  for (const [m, p] of [['GET', '/api/me'], ['POST', '/api/pay/webhook'], ['POST', '/api/bot/webhook'], ['GET', '/api/cron']]) {
    const r = await h(new Request('http://x' + p, { method: m }));
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: 'База не настроена' });
  }
});

test('нормализация URL: убирает /rest/v1/ и хвостовые слэши', () => {
  expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1/')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl(' https://abc.supabase.co/ ')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co');
});

import { pickRepo, normalizeSupabaseUrl } from '../../worker/pick-repo';
import { MemoryRepo } from '../../server/repo.memory';
import { SupabaseRepo } from '../../server/repo.supabase';

test('нет ключей Supabase → MemoryRepo (локальная разработка)', () => {
  expect(pickRepo({})).toBeInstanceOf(MemoryRepo);
  expect(pickRepo({ SUPABASE_URL: 'https://x.supabase.co' })).toBeInstanceOf(MemoryRepo);
  expect(pickRepo({ SUPABASE_SERVICE_ROLE_KEY: 'k' })).toBeInstanceOf(MemoryRepo);
  expect(pickRepo({ SUPABASE_URL: '  ', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toBeInstanceOf(MemoryRepo);
});

test('оба значения заданы → SupabaseRepo', () => {
  expect(pickRepo({ SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toBeInstanceOf(SupabaseRepo);
});

test('нормализация URL: убирает /rest/v1/ и хвостовые слэши', () => {
  expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1/')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl(' https://abc.supabase.co/ ')).toBe('https://abc.supabase.co');
  expect(normalizeSupabaseUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co');
});

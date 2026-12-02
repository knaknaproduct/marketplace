-- Supabase по умолчанию может выдавать ролям anon и authenticated права на всё новое в схеме public.
-- Клиент в базу не ходит, поэтому отзываем их явно: RLS без политик остаётся вторым барьером, а не единственным.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- То же для таблиц и последовательностей из следующих миграций.
-- Функции каждая миграция закрывает сама: revoke ... from public, anon, authenticated.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

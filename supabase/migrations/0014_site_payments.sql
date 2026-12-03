-- Оплата на сайте: платёж может существовать без пользователя и привязывается к нему позже.
-- Почта в базе не хранится, только отпечаток (email_hash). Новые таблицы — с RLS и явным GRANT для service_role.

alter table payments alter column user_id drop not null;
alter table payments add column if not exists email_hash text;

-- Оплаченные покупки по отпечатку почты.
create index if not exists payments_email_hash_idx on payments (email_hash) where email_hash is not null;
-- Непривязанные оплаченные платежи (напоминания и разбор админом).
create index if not exists payments_unclaimed_idx on payments (paid_at) where user_id is null and status = 'paid';

-- Настройки в виде «ключ — значение»; ссылки с сайта включены по умолчанию.
create table if not exists settings (
  key text primary key,
  value jsonb not null
);
insert into settings (key, value) values ('site_links', 'true') on conflict do nothing;
alter table settings enable row level security;
grant select, insert, update, delete on table settings to service_role;

-- Счётчики попыток для ограничения частоты запросов: окно фиксированное, начинается с первой попытки.
create table if not exists rate_limits (
  key text primary key,
  window_start bigint not null,
  count integer not null
);
alter table rate_limits enable row level security;
grant select, insert, update, delete on table rate_limits to service_role;

-- true — попытка допустима (и засчитана). Один insert … on conflict do update; заодно удаляет строки старше суток.
-- Data-modifying CTE — на верхнем уровне запроса. Строку самого p_key удаление не трогает: ею занимается upsert; занятые строки пропускаются (skip locked), чтобы параллельные вызовы не блокировали друг друга.
create or replace function hit_rate(p_key text, p_window integer, p_max integer, p_now bigint)
returns boolean
language sql
volatile
as $$
  with cleanup as (
    delete from rate_limits where key in (
      select key from rate_limits where window_start < p_now - 86400 and key <> p_key for update skip locked)
  ),
  hit as (
    insert into rate_limits as r (key, window_start, count) values (p_key, p_now, 1)
    on conflict (key) do update set
      window_start = case when r.window_start + p_window <= p_now then p_now else r.window_start end,
      count = case when r.window_start + p_window <= p_now then 1 else r.count + 1 end
    returning r.count
  )
  select count <= p_max from hit;
$$;

revoke all on function hit_rate(text, integer, integer, bigint) from public, anon, authenticated;
grant execute on function hit_rate(text, integer, integer, bigint) to service_role;

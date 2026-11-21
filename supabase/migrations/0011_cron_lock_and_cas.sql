-- Аренда крона и CAS для прогресса скидок. Явные GRANT для service_role.

-- Одна строка: до какого момента (unix-секунды) крон занят одним запуском.
create table if not exists cron_lock (
  id integer primary key check (id = 1),
  locked_until bigint not null default 0
);
insert into cron_lock (id, locked_until) values (1, 0) on conflict do nothing;
alter table cron_lock enable row level security;
grant select, insert, update, delete on table cron_lock to service_role;

-- Аренда на p_ttl секунд: возвращает выданный locked_until (токен владельца) или null, если другой запуск ещё держит.
-- Data-modifying CTE — на верхнем уровне запроса (внутри подзапроса Postgres её не принимает).
create or replace function try_cron_lock(p_now bigint, p_ttl integer)
returns bigint
language sql
volatile
as $$
  with u as (
    update cron_lock set locked_until = p_now + p_ttl
    where id = 1 and locked_until < p_now
    returning locked_until
  )
  select locked_until from u;
$$;

-- CAS: запись применяется, только если курсор и цена такие же, как запуск прочитал
-- (expected_cursor, expected_price). Повторное снижение цены посреди запуска меняет цену и
-- сбрасывает курсор — устаревшая запись пропускается, флаг не теряется.
create or replace function set_discount_progress(p_updates jsonb)
returns void
language sql
volatile
as $$
  update products p set
    discount_pending = case when (u->>'done')::boolean then false else p.discount_pending end,
    discount_cursor = case when (u->>'done')::boolean then 0 else (u->>'cursor')::bigint end
  from jsonb_array_elements(p_updates) u
  where p.id = (u->>'product_id')::uuid
    and p.discount_cursor = (u->>'expected_cursor')::bigint
    and p.price = (u->>'expected_price')::integer;
$$;

revoke all on function try_cron_lock(bigint, integer) from public, anon, authenticated;
grant execute on function try_cron_lock(bigint, integer) to service_role;
revoke all on function set_discount_progress(jsonb) from public, anon, authenticated;
grant execute on function set_discount_progress(jsonb) to service_role;

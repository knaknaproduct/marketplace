-- Крон, рассылки, админ-сводка. Все функции — только для service_role (явные GRANT: новые проекты прав не выдают).

-- Курсор рассылки о скидке: последний user_id избранного, которому уже ушло сообщение.
alter table products add column if not exists discount_cursor bigint not null default 0;
-- Когда автор появился (для «новых авторов» в сводке); у существующих — момент миграции.
alter table authors add column if not exists created_at bigint not null default (extract(epoch from now()))::bigint;

-- Авторы, которым пора напомнить: срок в (now, until], отметка не равна сроку.
create or replace function authors_to_remind(p_now bigint, p_until bigint, p_limit integer)
returns setof authors
language sql
stable
as $$
  select a.* from authors a
  where greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0)) > p_now
    and greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0)) <= p_until
    and a.reminded_for is distinct from greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0))
  order by a.user_id
  limit p_limit;
$$;

-- Авторы с истёкшим сроком, которым ещё не сообщили.
create or replace function authors_to_expire(p_now bigint, p_limit integer)
returns setof authors
language sql
stable
as $$
  select a.* from authors a
  where greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0)) > 0
    and greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0)) <= p_now
    and a.expired_notified_for is distinct from greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0))
  order by a.user_id
  limit p_limit;
$$;

-- Пакетная запись отметок: [{user_id, reminded_for?, expired_notified_for?}] одним вызовом.
create or replace function mark_author_notices(p_marks jsonb)
returns void
language sql
volatile
as $$
  update authors a set
    reminded_for = coalesce((m->>'reminded_for')::bigint, a.reminded_for),
    expired_notified_for = coalesce((m->>'expired_notified_for')::bigint, a.expired_notified_for)
  from jsonb_array_elements(p_marks) m
  where a.user_id = (m->>'user_id')::bigint;
$$;

-- Пакетная запись прогресса скидок: [{product_id, cursor, done}]; done сбрасывает флаг и курсор.
create or replace function set_discount_progress(p_updates jsonb)
returns void
language sql
volatile
as $$
  update products p set
    discount_pending = case when (u->>'done')::boolean then false else p.discount_pending end,
    discount_cursor = case when (u->>'done')::boolean then 0 else (u->>'cursor')::bigint end
  from jsonb_array_elements(p_updates) u
  where p.id = (u->>'product_id')::uuid;
$$;

-- Получатели рассылки: без заблокировавших бота; сегменты all | authors | buyers.
create or replace function broadcast_recipients(p_segment text, p_after bigint, p_limit integer)
returns table (user_id bigint)
language sql
stable
as $$
  select u.id from users u
  where u.id > p_after and not u.bot_blocked
    and (
      p_segment = 'all'
      or (p_segment = 'authors' and exists (select 1 from authors a where a.user_id = u.id))
      or (p_segment = 'buyers' and exists (
        select 1 from payments p where p.user_id = u.id and p.kind = 'purchase' and p.status = 'paid'))
    )
  order by u.id
  limit p_limit;
$$;

create or replace function broadcast_count(p_segment text)
returns bigint
language sql
stable
as $$
  select count(*) from users u
  where not u.bot_blocked
    and (
      p_segment = 'all'
      or (p_segment = 'authors' and exists (select 1 from authors a where a.user_id = u.id))
      or (p_segment = 'buyers' and exists (
        select 1 from payments p where p.user_id = u.id and p.kind = 'purchase' and p.status = 'paid'))
    );
$$;

-- Статистика промо-ссылок по users.source: пользователи, авторы, оплаченные покупки (kind='purchase') и их сумма.
create or replace function promo_link_stats()
returns table (code text, users bigint, authors bigint, purchases bigint, revenue bigint)
language sql
stable
as $$
  select l.code,
    (select count(*) from users u where u.source = l.code),
    (select count(*) from authors a join users u on u.id = a.user_id where u.source = l.code),
    (select count(*) from payments p join users u on u.id = p.user_id
       where u.source = l.code and p.kind = 'purchase' and p.status = 'paid'),
    (select coalesce(sum(p.amount), 0) from payments p join users u on u.id = p.user_id
       where u.source = l.code and p.kind = 'purchase' and p.status = 'paid')
  from promo_links l;
$$;

-- Сводка за период одним вызовом: выручка по видам, продажи по товарам (топ-50), новые пользователи и авторы.
create or replace function admin_summary(p_since bigint)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'revenue', coalesce((
      select jsonb_object_agg(kind, total) from (
        select kind, sum(amount)::bigint as total from payments
        where status = 'paid' and paid_at >= p_since group by kind) r), '{}'::jsonb),
    'sales', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', ref_id, 'count', cnt, 'sum', total)) from (
        select ref_id, count(*) as cnt, sum(amount)::bigint as total from payments
        where status = 'paid' and kind = 'purchase' and paid_at >= p_since
        group by ref_id order by total desc limit 50) s), '[]'::jsonb),
    'new_users', (select count(*) from users where created_at >= p_since),
    'new_authors', (select count(*) from authors where created_at >= p_since)
  );
$$;

revoke all on function authors_to_remind(bigint, bigint, integer) from public, anon, authenticated;
revoke all on function authors_to_expire(bigint, integer) from public, anon, authenticated;
revoke all on function mark_author_notices(jsonb) from public, anon, authenticated;
revoke all on function set_discount_progress(jsonb) from public, anon, authenticated;
revoke all on function broadcast_recipients(text, bigint, integer) from public, anon, authenticated;
revoke all on function broadcast_count(text) from public, anon, authenticated;
revoke all on function promo_link_stats() from public, anon, authenticated;
revoke all on function admin_summary(bigint) from public, anon, authenticated;

grant execute on function authors_to_remind(bigint, bigint, integer) to service_role;
grant execute on function authors_to_expire(bigint, integer) to service_role;
grant execute on function mark_author_notices(jsonb) to service_role;
grant execute on function set_discount_progress(jsonb) to service_role;
grant execute on function broadcast_recipients(text, bigint, integer) to service_role;
grant execute on function broadcast_count(text) to service_role;
grant execute on function promo_link_stats() to service_role;
grant execute on function admin_summary(bigint) to service_role;

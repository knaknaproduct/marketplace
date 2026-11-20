-- Атомарное продление подписки автора: новый срок отсчитывается от max(сейчас, оплачено до, триал до).
-- Возвращает новое paid_until; null, если автора нет. Не через upsert: целиковая запись теряет параллельные правки.
create or replace function extend_author_paid(p_user bigint, p_days integer, p_now bigint)
returns bigint
language sql
volatile
as $$
  update authors
  set paid_until = greatest(p_now, coalesce(paid_until, 0), coalesce(trial_until, 0)) + p_days::bigint * 86400
  where user_id = p_user
  returning paid_until;
$$;

revoke all on function extend_author_paid(bigint, integer, bigint) from public, anon, authenticated;
grant execute on function extend_author_paid(bigint, integer, bigint) to service_role;

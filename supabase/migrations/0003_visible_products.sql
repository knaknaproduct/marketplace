-- Единственное место SQL-правила видимости товара (синхронно с server/visibility.ts):
-- опубликован и (товар владельца или срок автора — триал/оплата — строго позже now).
-- Функция принимает now параметром: тестируемо и без зависимости от часов базы.
create or replace function visible_products(p_now bigint)
returns setof products
language sql
stable
as $$
  select p.*
  from products p
  left join authors a on a.user_id = p.author_id
  where p.status = 'published'
    and (
      p.author_id is null
      or greatest(coalesce(a.trial_until, 0), coalesce(a.paid_until, 0)) > p_now
    );
$$;

revoke all on function visible_products(bigint) from public, anon, authenticated;
grant execute on function visible_products(bigint) to service_role;

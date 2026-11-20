-- Видимые товары из избранного пользователя, новые добавления первыми.
-- Построена поверх visible_products: правило видимости остаётся в одном месте.
-- Лимит 1000 намеренный (как MAX_CATALOG_ROWS в server/repo.ts).
create or replace function visible_favorites(p_user bigint, p_now bigint)
returns setof products
language sql
stable
as $$
  select p.*
  from favorites f
  join visible_products(p_now) p on p.id = f.product_id
  where f.user_id = p_user
  order by f.created_at desc
  limit 1000;
$$;

revoke all on function visible_favorites(bigint, bigint) from public, anon, authenticated;
grant execute on function visible_favorites(bigint, bigint) to service_role;

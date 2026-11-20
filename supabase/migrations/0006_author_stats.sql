-- Статистика товаров автора за период: по строке на каждый его товар (нули включены).
-- Условие at >= p_since стоит в join, а не в where, чтобы товары без событий не пропадали.
create or replace function author_stats(p_author bigint, p_since bigint)
returns table (product_id uuid, views bigint, buy_clicks bigint, favorites bigint, shares bigint)
language sql
stable
as $$
  select
    p.id,
    count(e.id) filter (where e.type = 'view'),
    count(e.id) filter (where e.type = 'buy_click'),
    count(e.id) filter (where e.type = 'favorite'),
    count(e.id) filter (where e.type = 'share')
  from products p
  left join events e on e.product_id = p.id and e.at >= p_since
  where p.author_id = p_author
  group by p.id;
$$;

revoke all on function author_stats(bigint, bigint) from public, anon, authenticated;
grant execute on function author_stats(bigint, bigint) to service_role;

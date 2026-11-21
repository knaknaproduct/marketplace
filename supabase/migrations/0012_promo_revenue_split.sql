-- Статистика промо-ссылок: выручка делится на две колонки (по users.source ссылки).
--   revenue_purchases — оплаченные платежи kind='purchase';
--   revenue_authors   — оплаченные платежи kind in ('subscription','promotion','service').
-- Меняется тип результата — функцию нужно пересоздать (drop + create). Права снова только у service_role.
drop function if exists promo_link_stats();

create function promo_link_stats()
returns table (code text, users bigint, authors bigint, purchases bigint, revenue_purchases bigint, revenue_authors bigint)
language sql
stable
as $$
  select l.code,
    (select count(*) from users u where u.source = l.code),
    (select count(*) from authors a join users u on u.id = a.user_id where u.source = l.code),
    (select count(*) from payments p join users u on u.id = p.user_id
       where u.source = l.code and p.kind = 'purchase' and p.status = 'paid'),
    (select coalesce(sum(p.amount), 0)::bigint from payments p join users u on u.id = p.user_id
       where u.source = l.code and p.kind = 'purchase' and p.status = 'paid'),
    (select coalesce(sum(p.amount), 0)::bigint from payments p join users u on u.id = p.user_id
       where u.source = l.code and p.kind in ('subscription', 'promotion', 'service') and p.status = 'paid')
  from promo_links l;
$$;

revoke all on function promo_link_stats() from public, anon, authenticated;
grant execute on function promo_link_stats() to service_role;

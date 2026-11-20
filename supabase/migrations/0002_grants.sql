-- Новые проекты Supabase не выдают права на таблицы автоматически.
-- Доступ к данным есть только у сервера (ключ service_role); anon и authenticated прав не получают,
-- RLS без политик остаётся включённым.
grant usage on schema public to service_role;

grant select, insert, update, delete on table
  users, authors, sections, collections, products, favorites, events, tariffs,
  payments, promotions, services, orders, promo_links, reports, broadcasts
to service_role;

-- events.id — identity: для insert нужны права на последовательность.
grant usage, select on all sequences in schema public to service_role;

-- Таблицы, созданные следующими миграциями, получают права автоматически.
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

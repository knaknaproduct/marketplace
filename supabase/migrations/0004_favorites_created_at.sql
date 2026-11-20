-- Порядок «новые добавления сверху» в избранном. Существующие строки получают текущее время.
alter table favorites
  add column created_at bigint not null default extract(epoch from now())::bigint;
create index favorites_user_created_idx on favorites (user_id, created_at desc);

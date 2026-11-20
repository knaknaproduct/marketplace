-- Маркетплейс цифровых товаров: начальная схема.
-- Доступ к данным — только с сервера через service role. RLS включён без политик.
-- Денежные/аудит-таблицы (payments, orders, promotions) и authors/products не каскадятся: удаление — явное решение админа.
-- Время — bigint (unix-секунды), деньги — integer (рубли).

create table users (
  id bigint primary key,               -- telegram user id
  name text not null default '',
  username text,
  source text,
  bot_blocked boolean not null default false,
  created_at bigint not null
);

create table authors (
  user_id bigint primary key references users (id) on delete restrict,
  display_name text not null,
  avatar_url text,
  contact_url text not null,
  trial_until bigint,
  paid_until bigint,
  reminded_for bigint,
  expired_notified_for bigint
);

create table sections (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  emoji text not null default '',
  sort int not null default 0
);

create table collections (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  sort int not null default 0,
  product_ids uuid[] not null default '{}'
);

create table products (
  id uuid primary key default gen_random_uuid(),
  author_id bigint references authors (user_id) on delete restrict, -- null = товар владельца
  section_id uuid references sections (id) on delete set null,
  title text not null,
  summary text not null default '',
  description text not null default '',
  cover_url text,
  preview_urls text[] not null default '{}',
  price integer not null check (price >= 0),
  old_price integer check (old_price is null or old_price >= 0),
  format text not null check (format in ('pdf', 'table', 'course', 'audio', 'bundle')),
  kind text not null check (kind in ('own', 'external')),
  buy_url text,
  status text not null default 'draft' check (status in ('draft', 'published', 'blocked')),
  file_ids text[] not null default '{}',
  discount_pending boolean not null default false,
  created_at bigint not null
);
create index products_section_status_idx on products (section_id, status);
create index products_author_id_idx on products (author_id);

create table favorites (
  user_id bigint not null references users (id) on delete cascade,
  product_id uuid not null references products (id) on delete cascade,
  primary key (user_id, product_id)
);

create table events (
  id bigint generated always as identity primary key,
  product_id uuid not null references products (id) on delete cascade,
  user_id bigint,
  type text not null check (type in ('view', 'buy_click', 'share', 'favorite')),
  at bigint not null
);
create index events_product_type_at_idx on events (product_id, type, at);

create table tariffs (
  code text primary key check (code in ('sub', 'top', 'banner', 'mailing')),
  title text not null,
  price integer not null check (price >= 0),
  days integer not null default 0,
  slots integer
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete restrict,
  kind text not null check (kind in ('purchase', 'subscription', 'promotion', 'service')),
  ref_id text not null,
  amount integer not null check (amount >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid')),
  prodamus_id text unique,
  paid_at bigint,
  delivered_at bigint
);
create index payments_user_kind_idx on payments (user_id, kind);

create table promotions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id) on delete restrict,
  type text not null check (type in ('top', 'banner', 'mailing')),
  starts_at bigint,
  ends_at bigint,
  payment_id uuid references payments (id) on delete set null
);

create table services (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  price integer not null check (price >= 0),
  active boolean not null default true
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  author_id bigint not null references authors (user_id) on delete restrict,
  service_id uuid not null references services (id),
  comment text not null default '',
  status text not null default 'pending_payment' check (status in ('pending_payment', 'paid', 'in_work', 'done')),
  result text,
  created_at bigint not null
);

create table promo_links (
  code text primary key,
  label text not null default '',
  trial_days integer not null check (trial_days >= 0),
  created_at bigint not null
);

create table reports (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id) on delete cascade,
  user_id bigint not null,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'hidden', 'rejected')),
  created_at bigint not null
);

create table broadcasts (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  segment text not null check (segment in ('all', 'buyers', 'authors')),
  cursor bigint not null default 0,
  status text not null default 'running' check (status in ('running', 'done'))
);

alter table users enable row level security;
alter table authors enable row level security;
alter table sections enable row level security;
alter table collections enable row level security;
alter table products enable row level security;
alter table favorites enable row level security;
alter table events enable row level security;
alter table tariffs enable row level security;
alter table payments enable row level security;
alter table promotions enable row level security;
alter table services enable row level security;
alter table orders enable row level security;
alter table promo_links enable row level security;
alter table reports enable row level security;
alter table broadcasts enable row level security;

-- Заглушки цен: владелец меняет в админке.
insert into tariffs (code, title, price, days, slots) values
  ('sub', 'Подписка автора', 500, 30, null),
  ('top', 'Топ раздела', 700, 7, 3),
  ('banner', 'Баннер', 1500, 7, 3),
  ('mailing', 'Рассылка', 1000, 0, null);

insert into storage.buckets (id, name, public) values ('images', 'images', false) on conflict do nothing;

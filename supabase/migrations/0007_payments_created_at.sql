-- Время создания платежа: нужно, чтобы переиспользовать свежий pending-платёж вместо новой строки на каждое нажатие «Купить».
alter table payments add column created_at bigint not null default (extract(epoch from now()))::bigint;
create index payments_pending_purchase_idx on payments (user_id, ref_id, created_at) where status = 'pending';

-- Атомарная выдача окна продвижения. Advisory-lock на (тип, раздел) сериализует параллельные оплаты,
-- иначе два вебхука видят одну занятость и получают одно окно (занято slots+1).
-- Алгоритм как в server/slots.ts: кандидаты t = {now} ∪ {ends_at ≥ now}; берём первый t,
-- где максимум одновременно занятых в [t, t+days) < slots. Занимают только промо с окном.
-- Возвращает окно или пустой набор, если окно у промо уже есть (идемпотентность).
create or replace function assign_promotion_window(
  p_id uuid, p_type text, p_section uuid, p_days integer, p_slots integer, p_now bigint
)
returns table (out_starts bigint, out_ends bigint)
language plpgsql
volatile
as $$
declare
  v_span bigint := greatest(p_days, 1)::bigint * 86400;
  v_t bigint;
  v_peak integer;
  v_start bigint := null;
begin
  perform pg_advisory_xact_lock(hashtext(p_type || ':' || coalesce(p_section::text, '')));

  if not exists (select 1 from promotions where id = p_id) then
    raise exception 'promotion % not found', p_id;
  end if;
  if exists (select 1 from promotions where id = p_id and starts_at is not null and ends_at is not null) then
    return;
  end if;

  if p_slots is null then
    v_start := p_now;
  elsif p_slots < 1 then
    raise exception 'no slots for %', p_type;
  else
    for v_t in
      select distinct c from (
        select p_now as c
        union
        select pr.ends_at
        from promotions pr join products p on p.id = pr.product_id
        where pr.type = p_type and pr.starts_at is not null and pr.ends_at >= p_now
          and (p_type <> 'top' or p.section_id is not distinct from p_section)
      ) cand
      order by c
    loop
      with occ as (
        select pr.starts_at as s, pr.ends_at as e
        from promotions pr join products p on p.id = pr.product_id
        where pr.type = p_type and pr.starts_at is not null
          and pr.ends_at > v_t and pr.starts_at < v_t + v_span
          and (p_type <> 'top' or p.section_id is not distinct from p_section)
      ),
      pts as (
        select v_t as pt
        union
        select s from occ where s > v_t
      )
      select coalesce(max((select count(*) from occ where occ.s <= pts.pt and occ.e > pts.pt)), 0)
        into v_peak from pts;
      if v_peak < p_slots then
        v_start := v_t;
        exit;
      end if;
    end loop;
  end if;

  if v_start is null then
    raise exception 'no free window for %', p_type;
  end if;

  update promotions set starts_at = v_start, ends_at = v_start + p_days::bigint * 86400 where id = p_id;
  return query select v_start, v_start + p_days::bigint * 86400;
end;
$$;

revoke all on function assign_promotion_window(uuid, text, uuid, integer, integer, bigint) from public, anon, authenticated;
grant execute on function assign_promotion_window(uuid, text, uuid, integer, integer, bigint) to service_role;

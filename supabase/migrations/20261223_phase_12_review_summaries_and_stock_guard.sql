-- Phase 12 follow-up: protect reserved inventory and expose only public review aggregates.

create or replace function private.guard_product_reserved_stock()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  if new.stock_quantity is null and coalesce(new.reserved_quantity, 0) > 0 then
    raise exception 'Stock tracking cannot be disabled while customer orders have reserved inventory. Resolve those orders first.'
      using errcode = '23514';
  end if;
  if new.stock_quantity is not null
     and new.stock_quantity < coalesce(new.reserved_quantity, 0) then
    raise exception 'Available stock cannot be lower than quantities already reserved for customer orders.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace view public.product_review_summaries
with (security_invoker = true)
as
select
  product_id,
  count(*)::bigint as review_count,
  round(avg(rating)::numeric, 1) as average_rating
from public.product_reviews
where is_visible = true and product_id is not null
group by product_id;

create or replace view public.seller_review_summaries
with (security_invoker = true)
as
select
  seller_id,
  count(*)::bigint as review_count,
  round(avg(rating)::numeric, 1) as average_rating
from public.seller_reviews
where is_visible = true
group by seller_id;

grant select on public.product_review_summaries to anon, authenticated;
grant select on public.seller_review_summaries to anon, authenticated;

comment on view public.product_review_summaries is 'Public aggregate ratings sourced exclusively from visible verified product reviews.';
comment on view public.seller_review_summaries is 'Public aggregate seller ratings sourced exclusively from visible verified seller reviews.';

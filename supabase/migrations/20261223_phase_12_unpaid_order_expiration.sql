-- Expire abandoned direct-payment orders and release stock reservations.
-- Orders that have a buyer-reported payment are never auto-expired.

alter table public.orders
  add column if not exists payment_expires_at timestamptz not null default (now() + interval '2 hours');

create or replace function private.refresh_rejected_order_payment_window()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  if old.status = 'payment_reported'
     and new.status = 'pending_payment'
     and new.payment_status = 'rejected' then
    new.payment_expires_at := now() + interval '2 hours';
  end if;
  return new;
end;
$$;

drop trigger if exists refresh_rejected_order_payment_window on public.orders;
create trigger refresh_rejected_order_payment_window
before update of status, payment_status on public.orders
for each row execute function private.refresh_rejected_order_payment_window();

create or replace function public.expire_unpaid_marketplace_orders()
returns integer
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_order record;
  v_item record;
  v_expired_count integer := 0;
begin
  for v_order in
    select o.id, o.status, o.payment_status
    from public.orders o
    where o.status = 'pending_payment'
      and o.payment_status in ('unpaid','rejected')
      and o.payment_expires_at <= now()
    order by o.payment_expires_at asc
    for update of o skip locked
  loop
    for v_item in
      select oi.id, oi.product_id, oi.quantity, oi.inventory_reserved
      from public.order_items oi
      where oi.order_id = v_order.id
      for update
    loop
      if v_item.inventory_reserved and v_item.product_id is not null then
        update public.products
        set reserved_quantity = greatest(reserved_quantity - v_item.quantity, 0)
        where id = v_item.product_id;
        update public.order_items
        set inventory_reserved = false
        where id = v_item.id;
      end if;
    end loop;

    update public.orders
    set status = 'cancelled',
        cancelled_at = now(),
        cancellation_reason = 'Payment window expired before the buyer reported payment.'
    where id = v_order.id;

    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
    values(v_order.id,null,'unpaid_order_expired',v_order.status,'cancelled',
      'Mercova automatically expired this unpaid order and released its reserved stock.');

    v_expired_count := v_expired_count + 1;
  end loop;

  return v_expired_count;
end;
$$;

revoke all on function public.expire_unpaid_marketplace_orders() from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'mercova-expire-unpaid-orders',
  '*/10 * * * *',
  'select public.expire_unpaid_marketplace_orders();'
);

comment on column public.orders.payment_expires_at is 'Two-hour direct-payment window. Expired unpaid orders release inventory; payment-reported orders are excluded.';
comment on function public.expire_unpaid_marketplace_orders() is 'Scheduled cleanup of unpaid orders, releasing stock reservations and writing audit events.';

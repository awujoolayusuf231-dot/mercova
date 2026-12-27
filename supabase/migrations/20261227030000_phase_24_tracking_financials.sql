-- Mercova Phase 24: CJ tracking synchronization and seller financial visibility.
-- Supplier payments remain seller-controlled; this migration only records costs and shipment state.

alter table public.order_items
  add column if not exists supplier_unit_cost_snapshot numeric(14,4),
  add column if not exists supplier_currency_snapshot character(3),
  add column if not exists supplier_exchange_rate_snapshot numeric(14,6);

alter table public.order_items
  add constraint order_items_supplier_cost_nonnegative
  check (supplier_unit_cost_snapshot is null or supplier_unit_cost_snapshot >= 0);

alter table public.order_items
  add constraint order_items_supplier_exchange_rate_positive
  check (supplier_exchange_rate_snapshot is null or supplier_exchange_rate_snapshot > 0);

create or replace function private.snapshot_order_item_supplier_cost()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
declare
  v_owner_id uuid;
  v_source record;
begin
  if new.product_id is null then return new; end if;
  select p.owner_id into v_owner_id from public.products p where p.id = new.product_id;
  if v_owner_id is null then return new; end if;

  select s.source_price, s.source_currency, s.exchange_rate
    into v_source
  from public.vendor_product_sources s
  where s.product_id = new.product_id
    and s.owner_id = v_owner_id
  limit 1;

  if found then
    new.supplier_unit_cost_snapshot := v_source.source_price;
    new.supplier_currency_snapshot := upper(v_source.source_currency);
    new.supplier_exchange_rate_snapshot := v_source.exchange_rate;
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_snapshot_supplier_cost on public.order_items;
create trigger order_items_snapshot_supplier_cost
before insert on public.order_items
for each row execute function private.snapshot_order_item_supplier_cost();

alter table public.supplier_order_fulfillments
  add column if not exists shipping_quote_ngn numeric(14,2),
  add column if not exists exchange_rate_snapshot numeric(14,6),
  add column if not exists tracking_number text,
  add column if not exists tracking_provider text,
  add column if not exists tracking_url text,
  add column if not exists last_tracking_sync_at timestamptz,
  add column if not exists delivered_at timestamptz;

alter table public.supplier_order_fulfillments
  add constraint supplier_fulfillment_shipping_ngn_nonnegative
  check (shipping_quote_ngn is null or shipping_quote_ngn >= 0);

alter table public.supplier_order_fulfillments
  add constraint supplier_fulfillment_exchange_rate_positive
  check (exchange_rate_snapshot is null or exchange_rate_snapshot > 0);

alter table public.supplier_order_fulfillments
  add constraint supplier_fulfillment_tracking_url_valid
  check (tracking_url is null or tracking_url ~* '^https?://');

create index if not exists supplier_order_fulfillments_tracking_idx
  on public.supplier_order_fulfillments(order_id, last_tracking_sync_at desc);

create or replace view public.seller_financial_summary
with (security_invoker = true)
as
with paid_orders as (
  select o.id, o.seller_id, o.subtotal, o.shipping_total, o.currency, o.created_at
  from public.orders o
  where o.seller_id = (select auth.uid())
    and o.payment_status = 'confirmed'
    and o.status <> 'cancelled'
),
item_costs as (
  select oi.order_id,
    sum(
      case
        when oi.supplier_unit_cost_snapshot is null then 0
        when oi.supplier_currency_snapshot = 'NGN' then oi.supplier_unit_cost_snapshot * oi.quantity
        when oi.supplier_currency_snapshot = 'USD' then oi.supplier_unit_cost_snapshot * oi.quantity * coalesce(oi.supplier_exchange_rate_snapshot, 0)
        else 0
      end
    )::numeric(14,2) as known_supplier_product_cost_ngn,
    count(*) filter (where oi.supplier_unit_cost_snapshot is not null)::integer as costed_lines,
    count(*) filter (where oi.supplier_unit_cost_snapshot is null)::integer as uncosted_lines
  from public.order_items oi
  join paid_orders po on po.id = oi.order_id
  group by oi.order_id
),
freight_costs as (
  select f.order_id, sum(coalesce(f.shipping_quote_ngn, 0))::numeric(14,2) as supplier_shipping_quote_ngn
  from public.supplier_order_fulfillments f
  join paid_orders po on po.id = f.order_id
  group by f.order_id
)
select
  po.seller_id,
  'NGN'::character(3) as currency,
  count(distinct po.id)::integer as paid_orders,
  coalesce(sum(po.subtotal), 0)::numeric(14,2) as gross_sales_ngn,
  coalesce(sum(po.shipping_total), 0)::numeric(14,2) as buyer_shipping_collected_ngn,
  coalesce(sum(ic.known_supplier_product_cost_ngn), 0)::numeric(14,2) as known_supplier_product_cost_ngn,
  coalesce(sum(fc.supplier_shipping_quote_ngn), 0)::numeric(14,2) as supplier_shipping_quote_ngn,
  coalesce(sum(ic.costed_lines), 0)::integer as costed_item_lines,
  coalesce(sum(ic.uncosted_lines), 0)::integer as uncosted_item_lines,
  max(po.created_at) as last_paid_order_at
from paid_orders po
left join item_costs ic on ic.order_id = po.id
left join freight_costs fc on fc.order_id = po.id
group by po.seller_id;

grant select on public.seller_financial_summary to authenticated;

create or replace function public.get_customer_order_shipments(p_order_ids uuid[])
returns table (
  order_id uuid,
  from_country_code character(2),
  cj_order_status text,
  logistic_name text,
  shipping_eta text,
  tracking_number text,
  tracking_provider text,
  tracking_url text,
  last_tracking_sync_at timestamptz,
  delivered_at timestamptz
)
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to view shipment tracking.' using errcode = '28000';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) < 1 or cardinality(p_order_ids) > 50 then
    raise exception 'A valid list of customer orders is required.' using errcode = '22023';
  end if;

  return query
  select f.order_id, f.from_country_code, f.cj_order_status, f.logistic_name,
         f.shipping_eta, f.tracking_number, f.tracking_provider, f.tracking_url,
         f.last_tracking_sync_at, f.delivered_at
  from public.supplier_order_fulfillments f
  join public.orders o on o.id = f.order_id
  where o.buyer_id = auth.uid()
    and f.order_id = any(p_order_ids)
    and f.provider = 'cjdropshipping'
  order by f.created_at asc;
end;
$$;

revoke all on function public.get_customer_order_shipments(uuid[]) from public, anon;
grant execute on function public.get_customer_order_shipments(uuid[]) to authenticated;

-- The service-role-only transition keeps the order update and activity event atomic.
create or replace function public.sync_cj_order_status(
  p_order_id uuid,
  p_owner_id uuid,
  p_next_status text,
  p_tracking_carrier text,
  p_tracking_number text,
  p_tracking_url text,
  p_tracking_numbers jsonb default '[]'::jsonb
)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $phase24$
declare
  v_order public.orders%rowtype;
  v_to_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Mercova fulfilment service can synchronize CJ order status.' using errcode = '42501';
  end if;
  if p_next_status not in ('shipped','delivered') then
    raise exception 'Unsupported CJ order status transition.' using errcode = '22023';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and seller_id = p_owner_id
  for update;
  if not found then raise exception 'Mercova order not found.' using errcode = 'P0002'; end if;
  if v_order.status in ('cancelled','disputed','completed') then return v_order.status; end if;

  v_to_status := v_order.status;
  if p_next_status = 'shipped' and v_order.status in ('paid','processing') then
    v_to_status := 'shipped';
  elsif p_next_status = 'delivered' and v_order.status in ('paid','processing','shipped') then
    v_to_status := 'delivered';
  end if;

  update public.orders
  set tracking_carrier = nullif(left(coalesce(p_tracking_carrier,''),100),''),
      tracking_number = nullif(left(coalesce(p_tracking_number,''),500),''),
      tracking_url = case when p_tracking_url ~* '^https?://' then left(p_tracking_url,500) else null end,
      status = v_to_status,
      shipped_at = case when v_to_status = 'shipped' and shipped_at is null then now() else shipped_at end,
      delivered_at = case when v_to_status = 'delivered' and delivered_at is null then now() else delivered_at end
  where id = p_order_id;

  if v_to_status is distinct from v_order.status then
    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note,metadata)
    values (
      p_order_id, p_owner_id,
      case when v_to_status = 'shipped' then 'cj_shipment_synced' else 'cj_delivery_synced' end,
      v_order.status, v_to_status,
      case when v_to_status = 'shipped'
        then 'Shipment status and tracking were synchronized from CJ Dropshipping.'
        else 'CJ Dropshipping confirmed delivery.'
      end,
      jsonb_build_object('tracking_numbers',coalesce(p_tracking_numbers,'[]'::jsonb))
    );
  end if;
  return v_to_status;
end;
$phase24$;

revoke all on function public.sync_cj_order_status(uuid,uuid,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.sync_cj_order_status(uuid,uuid,text,text,text,text,jsonb) to service_role;

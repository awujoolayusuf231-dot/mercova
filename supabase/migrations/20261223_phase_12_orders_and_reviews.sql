-- Mercova Phase 12: customer ordering, direct-to-seller payment reporting,
-- seller fulfilment, inventory reservations, disputes and verified reviews.

alter table public.products
  add column if not exists reserved_quantity integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.products'::regclass
      and conname = 'products_reserved_quantity_nonnegative'
  ) then
    alter table public.products
      add constraint products_reserved_quantity_nonnegative check (reserved_quantity >= 0);
  end if;
end;
$$;

create or replace function private.guard_product_reserved_stock()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  if new.stock_quantity is not null
     and new.stock_quantity < coalesce(new.reserved_quantity, 0) then
    raise exception 'Available stock cannot be lower than quantities already reserved for customer orders.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_product_reserved_stock on public.products;
create trigger guard_product_reserved_stock
before insert or update of stock_quantity, reserved_quantity on public.products
for each row execute function private.guard_product_reserved_stock();

create table if not exists public.seller_payment_settings (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  payment_instructions text not null,
  payment_contact text,
  preferred_methods text[] not null default array['bank_transfer']::text[],
  is_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seller_payment_instructions_length check (length(trim(payment_instructions)) between 20 and 2000),
  constraint seller_payment_contact_length check (payment_contact is null or length(payment_contact) <= 80),
  constraint seller_payment_methods_valid check (
    cardinality(preferred_methods) > 0
    and preferred_methods <@ array['bank_transfer','cash_on_delivery','cash_pickup','other']::text[]
  )
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('MCV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  checkout_id uuid not null,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  seller_store_id uuid references public.seller_stores(id) on delete set null,
  seller_store_name_snapshot text not null,
  currency character(3) not null default 'NGN',
  status text not null default 'pending_payment'
    check (status in ('pending_payment','payment_reported','paid','processing','shipped','delivered','completed','cancelled','disputed')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid','reported','confirmed','rejected','refund_pending','refunded')),
  subtotal numeric(14,2) not null default 0 check (subtotal >= 0),
  total_amount numeric(14,2) not null default 0 check (total_amount >= 0),
  shipping_address jsonb not null,
  buyer_note text,
  seller_note text,
  payment_instructions_snapshot text not null,
  payment_contact_snapshot text,
  payment_methods_snapshot text[] not null default array['bank_transfer']::text[],
  payment_method text,
  payment_reference text,
  payment_reported_at timestamptz,
  payment_confirmed_at timestamptz,
  tracking_carrier text,
  tracking_number text,
  tracking_url text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  dispute_reason text,
  disputed_at timestamptz,
  refund_reference text,
  refund_note text,
  refund_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint orders_buyer_seller_different check (buyer_id <> seller_id),
  constraint orders_buyer_checkout_group_unique unique (buyer_id, checkout_id, seller_id, currency),
  constraint orders_buyer_note_length check (buyer_note is null or length(buyer_note) <= 1000),
  constraint orders_seller_note_length check (seller_note is null or length(seller_note) <= 1000),
  constraint orders_tracking_url_valid check (tracking_url is null or tracking_url ~ '^https?://'),
  constraint orders_payment_method_valid check (payment_method is null or payment_method in ('bank_transfer','cash_on_delivery','cash_pickup','other'))
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name_snapshot text not null,
  product_slug_snapshot text not null,
  product_sku_snapshot text,
  product_image_path_snapshot text,
  quantity integer not null check (quantity between 1 and 99),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  inventory_reserved boolean not null default false,
  inventory_committed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  from_status text,
  to_status text,
  note text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint order_events_type_length check (length(event_type) between 2 and 80),
  constraint order_events_note_length check (note is null or length(note) <= 1000)
);

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  product_name_snapshot text not null,
  buyer_display_name text not null,
  rating integer not null check (rating between 1 and 5),
  title text,
  comment text,
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  constraint product_review_title_length check (title is null or length(title) <= 120),
  constraint product_review_comment_length check (comment is null or length(comment) <= 1200)
);

create table if not exists public.seller_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  buyer_display_name text not null,
  rating integer not null check (rating between 1 and 5),
  comment text,
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  constraint seller_review_comment_length check (comment is null or length(comment) <= 1200)
);

create index if not exists orders_buyer_created_idx on public.orders(buyer_id, created_at desc);
create index if not exists orders_seller_created_idx on public.orders(seller_id, created_at desc);
create index if not exists orders_status_created_idx on public.orders(status, created_at desc);
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists order_events_order_created_idx on public.order_events(order_id, created_at desc);
create index if not exists product_reviews_product_created_idx on public.product_reviews(product_id, created_at desc) where is_visible = true;
create index if not exists seller_reviews_seller_created_idx on public.seller_reviews(seller_id, created_at desc) where is_visible = true;

create or replace function private.set_marketplace_order_updated_at()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at before update on public.orders
for each row execute function private.set_marketplace_order_updated_at();

drop trigger if exists seller_payment_settings_set_updated_at on public.seller_payment_settings;
create trigger seller_payment_settings_set_updated_at before update on public.seller_payment_settings
for each row execute function private.set_marketplace_order_updated_at();

alter table public.seller_payment_settings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_events enable row level security;
alter table public.product_reviews enable row level security;
alter table public.seller_reviews enable row level security;

drop policy if exists "Sellers manage their payment settings" on public.seller_payment_settings;
create policy "Sellers manage their payment settings"
on public.seller_payment_settings for all to authenticated
using (
  owner_id = (select auth.uid())
  and (
    (select private.has_active_role('vendor'))
    or (select private.has_active_role('supplier'))
  )
  or (select private.is_admin())
)
with check (
  owner_id = (select auth.uid())
  and (
    (select private.has_active_role('vendor'))
    or (select private.has_active_role('supplier'))
  )
  or (select private.is_admin())
);

drop policy if exists "Order participants and admins can read orders" on public.orders;
create policy "Order participants and admins can read orders"
on public.orders for select to authenticated
using (buyer_id = (select auth.uid()) or seller_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "Order participants and admins can read order items" on public.order_items;
create policy "Order participants and admins can read order items"
on public.order_items for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_items.order_id
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or (select private.is_admin()))
  )
);

drop policy if exists "Order participants and admins can read order events" on public.order_events;
create policy "Order participants and admins can read order events"
on public.order_events for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_events.order_id
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or (select private.is_admin()))
  )
);

drop policy if exists "Visible product reviews are public" on public.product_reviews;
create policy "Visible product reviews are public"
on public.product_reviews for select
using (is_visible = true or (select private.is_admin()));

drop policy if exists "Visible seller reviews are public" on public.seller_reviews;
create policy "Visible seller reviews are public"
on public.seller_reviews for select
using (is_visible = true or (select private.is_admin()));

revoke all on public.seller_payment_settings from anon, authenticated;
grant select, insert, update, delete on public.seller_payment_settings to authenticated;

revoke all on public.orders, public.order_items, public.order_events from anon, authenticated;
grant select on public.orders, public.order_items, public.order_events to authenticated;

revoke all on public.product_reviews, public.seller_reviews from anon, authenticated;
grant select on public.product_reviews, public.seller_reviews to anon, authenticated;

create or replace function public.create_marketplace_orders(
  p_checkout_id uuid,
  p_items jsonb,
  p_shipping_address jsonb,
  p_buyer_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_buyer uuid := auth.uid();
  v_existing jsonb;
  v_product record;
  v_order_id uuid;
  v_order_number text;
  v_store_id uuid;
  v_store_name text;
  v_instructions text;
  v_payment_contact text;
  v_payment_methods text[];
  v_group_key text;
  v_previous_group_key text := null;
  v_group_subtotal numeric(14,2) := 0;
  v_group_seller_id uuid;
  v_group_currency text;
  v_result jsonb := '[]'::jsonb;
  v_processed integer := 0;
  v_requested integer;
begin
  if v_buyer is null then raise exception 'Sign in before placing an order.' using errcode = '28000'; end if;
  if p_checkout_id is null then raise exception 'A checkout reference is required.' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'Your cart must contain between 1 and 50 product lines.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_shipping_address) <> 'object'
     or length(trim(coalesce(p_shipping_address->>'full_name',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'phone',''))) < 7
     or length(trim(coalesce(p_shipping_address->>'address_line1',''))) < 5
     or length(trim(coalesce(p_shipping_address->>'city',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'state',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'country',''))) < 2 then
    raise exception 'Complete your name, phone number and delivery address before checking out.' using errcode = '22023';
  end if;
  if length(coalesce(p_buyer_note,'')) > 1000 then raise exception 'Your note is too long.' using errcode = '22023'; end if;

  select jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'seller_id', o.seller_id,
    'seller_name', o.seller_store_name_snapshot, 'currency', trim(o.currency),
    'total_amount', o.total_amount, 'status', o.status
  ) order by o.created_at)
  into v_existing
  from public.orders o
  where o.buyer_id = v_buyer and o.checkout_id = p_checkout_id;

  if v_existing is not null then return jsonb_build_object('orders', v_existing, 'reused', true); end if;

  if exists (
    select 1 from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    where x.product_id is null or x.quantity is null or x.quantity < 1 or x.quantity > 99
  ) then
    raise exception 'One or more cart quantities or product references are invalid.' using errcode = '22023';
  end if;
  if exists (
    select 1 from (
      select x.product_id, sum(x.quantity) as quantity
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
      group by x.product_id
    ) grouped
    where grouped.quantity > 99
  ) then
    raise exception 'A product quantity cannot exceed 99.' using errcode = '22023';
  end if;

  select count(*)::integer into v_requested
  from (
    select x.product_id
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id
  ) requested;

  for v_product in
    select p.id, p.owner_id, p.owner_role, p.name, p.slug, p.sku, p.price,
           p.currency, p.stock_quantity, p.reserved_quantity, p.status, p.is_active, requested.quantity,
           (select pi.storage_path from public.product_images pi
            where pi.product_id = p.id order by pi.sort_order asc limit 1) as image_path
    from public.products p
    join (
      select x.product_id, sum(x.quantity)::integer as quantity
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
      group by x.product_id
    ) requested on requested.product_id = p.id
    order by p.owner_id, p.currency, p.id
    for update of p
  loop
    v_processed := v_processed + 1;

    if v_product.owner_id = v_buyer then raise exception 'You cannot order products from your own seller account.' using errcode = '22023'; end if;
    if v_product.status is distinct from 'published' then
      raise exception 'A product in your cart is no longer published. Refresh your cart and try again.' using errcode = '23514';
    end if;
    if v_product.is_active is distinct from true then
      raise exception 'A product in your cart is no longer available.' using errcode = '23514';
    end if;
    if v_product.owner_role not in ('vendor','supplier','platform') then
      raise exception 'A product in your cart does not have a valid seller.' using errcode = '23514';
    end if;
    if v_product.owner_role in ('vendor','supplier') and not private.has_active_seller_subscription(v_product.owner_id) then
      raise exception 'A seller in your cart is not currently eligible to accept orders.' using errcode = '23514';
    end if;
    if v_product.stock_quantity is not null
       and (v_product.stock_quantity - v_product.reserved_quantity) < v_product.quantity then
      raise exception 'A product in your cart does not have enough available stock. Refresh your cart.' using errcode = '23514';
    end if;

    v_group_key := v_product.owner_id::text || ':' || trim(v_product.currency);
    if v_previous_group_key is distinct from v_group_key then
      if v_order_id is not null then
        v_result := v_result || jsonb_build_array(jsonb_build_object(
          'id', v_order_id, 'order_number', v_order_number, 'seller_id', v_group_seller_id,
          'seller_name', v_store_name, 'currency', v_group_currency,
          'total_amount', v_group_subtotal, 'status', 'pending_payment'
        ));
      end if;

      v_store_id := null;
      v_store_name := 'Mercova';
      if v_product.owner_role in ('vendor','supplier') then
        select ss.id, ss.store_name into v_store_id, v_store_name
        from public.seller_stores ss
        where ss.owner_id = v_product.owner_id and ss.status = 'published'
        limit 1;
        if v_store_id is null then
          raise exception 'A seller storefront in your cart is not currently accepting orders.' using errcode = '23514';
        end if;
      end if;

      select sps.payment_instructions, sps.payment_contact, sps.preferred_methods
      into v_instructions, v_payment_contact, v_payment_methods
      from public.seller_payment_settings sps
      where sps.owner_id = v_product.owner_id and sps.is_enabled = true;
      if not found or length(trim(coalesce(v_instructions,''))) < 20 then
        raise exception 'A seller in your cart has not enabled payment instructions yet. Please contact the seller or try again later.' using errcode = '23514';
      end if;

      insert into public.orders (
        checkout_id, buyer_id, seller_id, seller_store_id, seller_store_name_snapshot,
        currency, shipping_address, buyer_note, payment_instructions_snapshot,
        payment_contact_snapshot, payment_methods_snapshot
      ) values (
        p_checkout_id, v_buyer, v_product.owner_id, v_store_id, coalesce(v_store_name,'Mercova'),
        upper(trim(v_product.currency)), p_shipping_address, nullif(trim(coalesce(p_buyer_note,'')),''),
        v_instructions, v_payment_contact, v_payment_methods
      ) returning id, order_number into v_order_id, v_order_number;

      v_group_subtotal := 0;
      v_group_seller_id := v_product.owner_id;
      v_group_currency := trim(v_product.currency);
      v_previous_group_key := v_group_key;
    end if;

    insert into public.order_items (
      order_id, product_id, product_name_snapshot, product_slug_snapshot,
      product_sku_snapshot, product_image_path_snapshot, quantity, unit_price,
      line_total, inventory_reserved
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.slug, v_product.sku,
      v_product.image_path, v_product.quantity, v_product.price,
      round(v_product.price * v_product.quantity, 2), v_product.stock_quantity is not null
    );

    if v_product.stock_quantity is not null then
      update public.products
      set reserved_quantity = reserved_quantity + v_product.quantity
      where id = v_product.id;
    end if;

    v_group_subtotal := v_group_subtotal + round(v_product.price * v_product.quantity, 2);
    update public.orders
    set subtotal = v_group_subtotal, total_amount = v_group_subtotal
    where id = v_order_id;
  end loop;

  if v_processed <> v_requested then
    raise exception 'One or more products in your cart are no longer available. Refresh your cart.' using errcode = '23514';
  end if;
  if v_order_id is null then raise exception 'Your cart could not be converted into an order.' using errcode = '23514'; end if;

  v_result := v_result || jsonb_build_array(jsonb_build_object(
    'id', v_order_id, 'order_number', v_order_number, 'seller_id', (select o.seller_id from public.orders o where o.id = v_order_id),
    'seller_name', (select o.seller_store_name_snapshot from public.orders o where o.id = v_order_id),
    'currency', (select trim(o.currency) from public.orders o where o.id = v_order_id),
    'total_amount', v_group_subtotal, 'status', 'pending_payment'
  ));

  insert into public.order_events(order_id, actor_id, event_type, to_status, note)
  select o.id, v_buyer, 'order_created', 'pending_payment', 'Customer placed an order.'
  from public.orders o where o.buyer_id = v_buyer and o.checkout_id = p_checkout_id;

  return jsonb_build_object('orders', v_result, 'reused', false);
end;
$$;

create or replace function public.report_marketplace_order_payment(
  p_order_id uuid,
  p_payment_method text,
  p_payment_reference text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to update this order.' using errcode = '28000'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.buyer_id <> auth.uid() then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_order.status <> 'pending_payment' or v_order.payment_status not in ('unpaid','rejected') then
    raise exception 'This order is not waiting for a payment report.' using errcode = '23514';
  end if;
  if p_payment_method is null or not (p_payment_method = any(v_order.payment_methods_snapshot)) then
    raise exception 'Choose one of the payment methods offered by this seller.' using errcode = '22023';
  end if;
  if p_payment_method = 'bank_transfer' and length(trim(coalesce(p_payment_reference,''))) < 3 then
    raise exception 'Enter your bank transfer reference so the seller can verify your payment.' using errcode = '22023';
  end if;
  if length(coalesce(p_payment_reference,'')) > 120 or length(coalesce(p_note,'')) > 1000 then
    raise exception 'Your payment details are too long.' using errcode = '22023';
  end if;

  update public.orders
  set payment_status = 'reported', status = 'payment_reported',
      payment_method = p_payment_method,
      payment_reference = nullif(trim(coalesce(p_payment_reference,'')),''),
      payment_reported_at = now(), buyer_note = coalesce(nullif(trim(coalesce(p_note,'')),''), buyer_note)
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'payment_reported','pending_payment','payment_reported',nullif(trim(coalesce(p_note,'')),'Customer reported that payment was made.'));

  return jsonb_build_object('success',true,'status','payment_reported');
end;
$$;

create or replace function public.respond_marketplace_payment(
  p_order_id uuid,
  p_confirm boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype; v_item record;
begin
  if auth.uid() is null then raise exception 'Sign in to respond to this payment.' using errcode = '28000'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or (v_order.seller_id <> auth.uid() and not private.is_admin()) then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_order.status <> 'payment_reported' or v_order.payment_status <> 'reported' then
    raise exception 'There is no pending payment report for this order.' using errcode = '23514';
  end if;
  if length(coalesce(p_note,'')) > 1000 then raise exception 'Your note is too long.' using errcode = '22023'; end if;

  if p_confirm then
    for v_item in select oi.id, oi.product_id, oi.quantity, oi.inventory_reserved
      from public.order_items oi where oi.order_id = p_order_id for update
    loop
      if v_item.inventory_reserved and v_item.product_id is not null then
        update public.products
        set stock_quantity = case when stock_quantity is null then null else stock_quantity - v_item.quantity end,
            reserved_quantity = greatest(reserved_quantity - v_item.quantity, 0)
        where id = v_item.product_id;
      end if;
      update public.order_items
      set inventory_reserved = false,
          inventory_committed = (v_item.product_id is not null)
      where id = v_item.id;
    end loop;
    update public.orders set payment_status = 'confirmed', status = 'paid', payment_confirmed_at = now(),
      seller_note = nullif(trim(coalesce(p_note,'')),'')
    where id = p_order_id;
    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
    values(p_order_id,auth.uid(),'payment_confirmed','payment_reported','paid',nullif(trim(coalesce(p_note,'')),'Seller confirmed receipt of payment.'));
    return jsonb_build_object('success',true,'status','paid');
  else
    update public.orders set payment_status = 'rejected', status = 'pending_payment',
      seller_note = nullif(trim(coalesce(p_note,'')),'')
    where id = p_order_id;
    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
    values(p_order_id,auth.uid(),'payment_not_confirmed','payment_reported','pending_payment',nullif(trim(coalesce(p_note,'')),'The seller could not verify the reported payment.'));
    return jsonb_build_object('success',true,'status','pending_payment');
  end if;
end;
$$;

create or replace function public.advance_marketplace_order(
  p_order_id uuid,
  p_action text,
  p_tracking_carrier text default null,
  p_tracking_number text default null,
  p_tracking_url text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype; v_next_status text; v_event text;
begin
  if auth.uid() is null then raise exception 'Sign in to update this order.' using errcode = '28000'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if length(coalesce(p_note,'')) > 1000 then raise exception 'Your note is too long.' using errcode = '22023'; end if;

  if p_action = 'start_processing' and v_order.seller_id = auth.uid() and v_order.status = 'paid' then
    v_next_status := 'processing'; v_event := 'processing_started';
  elsif p_action = 'mark_shipped' and v_order.seller_id = auth.uid() and v_order.status = 'processing' then
    if length(trim(coalesce(p_tracking_carrier,''))) < 2 or length(trim(coalesce(p_tracking_number,''))) < 3 then
      raise exception 'Enter the delivery company and tracking reference before marking an order as shipped.' using errcode = '22023';
    end if;
    if p_tracking_url is not null and p_tracking_url !~ '^https?://' then
      raise exception 'Tracking link must be a valid HTTP or HTTPS URL.' using errcode = '22023';
    end if;
    v_next_status := 'shipped'; v_event := 'order_shipped';
  elsif p_action = 'mark_delivered' and v_order.seller_id = auth.uid() and v_order.status = 'shipped' then
    v_next_status := 'delivered'; v_event := 'order_marked_delivered';
  elsif p_action = 'confirm_received' and v_order.buyer_id = auth.uid() and v_order.status in ('shipped','delivered') then
    v_next_status := 'completed'; v_event := 'buyer_confirmed_receipt';
  else
    raise exception 'This order cannot be moved to that stage by your account.' using errcode = '42501';
  end if;

  update public.orders
  set status = v_next_status,
      tracking_carrier = case when p_action = 'mark_shipped' then trim(p_tracking_carrier) else tracking_carrier end,
      tracking_number = case when p_action = 'mark_shipped' then trim(p_tracking_number) else tracking_number end,
      tracking_url = case when p_action = 'mark_shipped' then nullif(trim(coalesce(p_tracking_url,'')),'') else tracking_url end,
      shipped_at = case when p_action = 'mark_shipped' then now() else shipped_at end,
      delivered_at = case when p_action = 'mark_delivered' then now() else delivered_at end,
      completed_at = case when p_action = 'confirm_received' then now() else completed_at end,
      seller_note = case when v_order.seller_id = auth.uid() then nullif(trim(coalesce(p_note,'')),'') else seller_note end
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note,metadata)
  values(p_order_id,auth.uid(),v_event,v_order.status,v_next_status,nullif(trim(coalesce(p_note,'')),''),
    case when p_action = 'mark_shipped' then jsonb_build_object('carrier',trim(p_tracking_carrier),'tracking_number',trim(p_tracking_number),'tracking_url',nullif(trim(coalesce(p_tracking_url,'')),''))
         else '{}'::jsonb end);

  return jsonb_build_object('success',true,'status',v_next_status);
end;
$$;

create or replace function public.cancel_marketplace_order(
  p_order_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype; v_item record; v_new_payment_status text;
begin
  if auth.uid() is null then raise exception 'Sign in to cancel this order.' using errcode = '28000'; end if;
  if length(trim(coalesce(p_reason,''))) < 4 or length(p_reason) > 1000 then
    raise exception 'Please provide a short cancellation reason.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;

  if v_order.buyer_id = auth.uid() then
    if v_order.status <> 'pending_payment' or v_order.payment_status not in ('unpaid','rejected') then
      raise exception 'You can only cancel an order before reporting payment. Contact the seller if payment has already been reported.' using errcode = '42501';
    end if;
    v_new_payment_status := v_order.payment_status;
  elsif v_order.seller_id = auth.uid() then
    if v_order.status not in ('paid','processing') or v_order.payment_status <> 'confirmed' then
      raise exception 'A seller can cancel only a paid order that has not been shipped.' using errcode = '42501';
    end if;
    v_new_payment_status := 'refund_pending';
  else
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;

  for v_item in select oi.id,oi.product_id,oi.quantity,oi.inventory_reserved,oi.inventory_committed
    from public.order_items oi where oi.order_id = p_order_id for update
  loop
    if v_item.product_id is not null and v_item.inventory_reserved then
      update public.products set reserved_quantity = greatest(reserved_quantity - v_item.quantity,0) where id = v_item.product_id;
      update public.order_items set inventory_reserved = false where id = v_item.id;
    elsif v_item.product_id is not null and v_item.inventory_committed and v_order.status in ('paid','processing') then
      update public.products
      set stock_quantity = case when stock_quantity is null then null else stock_quantity + v_item.quantity end
      where id = v_item.product_id;
      update public.order_items set inventory_committed = false where id = v_item.id;
    end if;
  end loop;

  update public.orders set status = 'cancelled', payment_status = v_new_payment_status,
    cancelled_at = now(), cancellation_reason = trim(p_reason)
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'order_cancelled',v_order.status,'cancelled',trim(p_reason));

  return jsonb_build_object('success',true,'status','cancelled','payment_status',v_new_payment_status);
end;
$$;

create or replace function public.dispute_marketplace_order(
  p_order_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to report an order issue.' using errcode = '28000'; end if;
  if length(trim(coalesce(p_reason,''))) < 8 or length(p_reason) > 1000 then
    raise exception 'Please describe the issue in at least eight characters.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.buyer_id <> auth.uid() then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_order.status not in ('payment_reported','paid','processing','shipped','delivered') then
    raise exception 'This order is not eligible for a new dispute.' using errcode = '23514';
  end if;

  update public.orders set status = 'disputed', dispute_reason = trim(p_reason), disputed_at = now() where id = p_order_id;
  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'order_disputed',v_order.status,'disputed',trim(p_reason));
  return jsonb_build_object('success',true,'status','disputed');
end;
$$;

create or replace function public.resolve_marketplace_dispute(
  p_order_id uuid,
  p_resolution text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype; v_item record; v_new_status text; v_payment_status text;
begin
  if auth.uid() is null or not private.is_admin() then raise exception 'Administrator access is required.' using errcode = '42501'; end if;
  if p_resolution not in ('complete','cancel') then raise exception 'Choose a supported dispute resolution.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_note,''))) < 5 or length(p_note) > 1000 then raise exception 'Add an explanation for the resolution.' using errcode = '22023'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.status <> 'disputed' then raise exception 'Disputed order not found.' using errcode = 'P0002'; end if;

  if p_resolution = 'complete' then
    v_new_status := 'completed'; v_payment_status := v_order.payment_status;
  else
    v_new_status := 'cancelled';
    v_payment_status := case when v_order.payment_status = 'confirmed' then 'refund_pending' else v_order.payment_status end;
    if v_order.shipped_at is null then
      for v_item in select oi.id,oi.product_id,oi.quantity,oi.inventory_committed,oi.inventory_reserved
        from public.order_items oi where oi.order_id = p_order_id for update
      loop
        if v_item.product_id is not null and v_item.inventory_reserved then
          update public.products set reserved_quantity = greatest(reserved_quantity - v_item.quantity,0) where id = v_item.product_id;
          update public.order_items set inventory_reserved = false where id = v_item.id;
        elsif v_item.product_id is not null and v_item.inventory_committed then
          update public.products set stock_quantity = case when stock_quantity is null then null else stock_quantity + v_item.quantity end
          where id = v_item.product_id;
          update public.order_items set inventory_committed = false where id = v_item.id;
        end if;
      end loop;
    end if;
  end if;

  update public.orders set status = v_new_status, payment_status = v_payment_status,
    completed_at = case when v_new_status = 'completed' then now() else completed_at end,
    cancelled_at = case when v_new_status = 'cancelled' then now() else cancelled_at end,
    cancellation_reason = case when v_new_status = 'cancelled' then trim(p_note) else cancellation_reason end
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'dispute_resolved','disputed',v_new_status,trim(p_note));
  return jsonb_build_object('success',true,'status',v_new_status,'payment_status',v_payment_status);
end;
$$;

create or replace function public.confirm_marketplace_refund(
  p_order_id uuid,
  p_refund_reference text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to confirm a refund.' using errcode = '28000'; end if;
  if length(trim(coalesce(p_refund_reference,''))) < 3 or length(p_refund_reference) > 120 then
    raise exception 'Enter the refund reference supplied by the payment provider or bank.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or (v_order.seller_id <> auth.uid() and not private.is_admin()) then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_order.status <> 'cancelled' or v_order.payment_status <> 'refund_pending' then
    raise exception 'This order is not waiting for a refund confirmation.' using errcode = '23514';
  end if;

  update public.orders set payment_status = 'refunded', refund_reference = trim(p_refund_reference),
    refund_note = nullif(trim(coalesce(p_note,'')),''), refund_confirmed_at = now()
  where id = p_order_id;
  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'refund_confirmed','cancelled','cancelled',coalesce(nullif(trim(coalesce(p_note,'')),''),'Seller confirmed that the direct refund was sent.'));
  return jsonb_build_object('success',true,'payment_status','refunded');
end;
$$;

create or replace function public.submit_marketplace_reviews(
  p_order_id uuid,
  p_seller_rating integer,
  p_seller_comment text,
  p_product_reviews jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_order public.orders%rowtype; v_review record; v_buyer_name text; v_count integer := 0;
begin
  if auth.uid() is null then raise exception 'Sign in to submit a review.' using errcode = '28000'; end if;
  if p_seller_rating not between 1 and 5 then raise exception 'Choose a seller rating from one to five stars.' using errcode = '22023'; end if;
  if length(coalesce(p_seller_comment,'')) > 1200 then raise exception 'Your seller review is too long.' using errcode = '22023'; end if;
  if p_product_reviews is null or jsonb_typeof(p_product_reviews) <> 'array' or jsonb_array_length(p_product_reviews) > 50 then
    raise exception 'Product reviews must be submitted as a list.' using errcode = '22023';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.buyer_id <> auth.uid() then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_order.status <> 'completed' or v_order.payment_status <> 'confirmed' then
    raise exception 'Reviews unlock after the seller confirms payment and you confirm receipt of the order.' using errcode = '23514';
  end if;
  if exists (select 1 from public.seller_reviews where order_id = p_order_id) then
    raise exception 'You have already reviewed this seller for this order.' using errcode = '23505';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_product_reviews) as x(order_item_id uuid, rating integer, title text, comment text)
    where x.order_item_id is null or x.rating not between 1 and 5
      or length(coalesce(x.title,'')) > 120 or length(coalesce(x.comment,'')) > 1200
  ) then
    raise exception 'One or more product review fields are invalid.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_product_reviews) as x(order_item_id uuid, rating integer, title text, comment text)
    group by x.order_item_id having count(*) > 1
  ) then raise exception 'Each product may be reviewed only once per order.' using errcode = '22023'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_product_reviews) as x(order_item_id uuid, rating integer, title text, comment text)
    left join public.order_items oi on oi.id = x.order_item_id and oi.order_id = p_order_id
    where oi.id is null
  ) then raise exception 'A product review does not belong to this order.' using errcode = '42501'; end if;

  select coalesce(nullif(trim(p.full_name),''), 'Verified Mercova buyer') into v_buyer_name
  from public.profiles p where p.id = auth.uid();

  insert into public.seller_reviews(order_id,seller_id,buyer_id,buyer_display_name,rating,comment)
  values(p_order_id,v_order.seller_id,auth.uid(),coalesce(v_buyer_name,'Verified Mercova buyer'),p_seller_rating,nullif(trim(coalesce(p_seller_comment,'')),''));

  for v_review in
    select x.order_item_id,x.rating,x.title,x.comment,oi.product_id,oi.product_name_snapshot
    from jsonb_to_recordset(p_product_reviews) as x(order_item_id uuid,rating integer,title text,comment text)
    join public.order_items oi on oi.id = x.order_item_id and oi.order_id = p_order_id
  loop
    insert into public.product_reviews(order_item_id,order_id,product_id,seller_id,buyer_id,product_name_snapshot,buyer_display_name,rating,title,comment)
    values(v_review.order_item_id,p_order_id,v_review.product_id,v_order.seller_id,auth.uid(),
      v_review.product_name_snapshot,coalesce(v_buyer_name,'Verified Mercova buyer'),v_review.rating,
      nullif(trim(coalesce(v_review.title,'')),''),nullif(trim(coalesce(v_review.comment,'')),''));
    v_count := v_count + 1;
  end loop;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note,metadata)
  values(p_order_id,auth.uid(),'reviews_submitted','completed','completed','Buyer submitted verified seller and product feedback.',
    jsonb_build_object('product_reviews',v_count,'seller_review',true));

  return jsonb_build_object('success',true,'seller_review',true,'product_reviews',v_count);
end;
$$;

revoke all on function public.create_marketplace_orders(uuid,jsonb,jsonb,text) from public, anon;
revoke all on function public.report_marketplace_order_payment(uuid,text,text,text) from public, anon;
revoke all on function public.respond_marketplace_payment(uuid,boolean,text) from public, anon;
revoke all on function public.advance_marketplace_order(uuid,text,text,text,text,text) from public, anon;
revoke all on function public.cancel_marketplace_order(uuid,text) from public, anon;
revoke all on function public.dispute_marketplace_order(uuid,text) from public, anon;
revoke all on function public.resolve_marketplace_dispute(uuid,text,text) from public, anon;
revoke all on function public.confirm_marketplace_refund(uuid,text,text) from public, anon;
revoke all on function public.submit_marketplace_reviews(uuid,integer,text,jsonb) from public, anon;

grant execute on function public.create_marketplace_orders(uuid,jsonb,jsonb,text) to authenticated;
grant execute on function public.report_marketplace_order_payment(uuid,text,text,text) to authenticated;
grant execute on function public.respond_marketplace_payment(uuid,boolean,text) to authenticated;
grant execute on function public.advance_marketplace_order(uuid,text,text,text,text,text) to authenticated;
grant execute on function public.cancel_marketplace_order(uuid,text) to authenticated;
grant execute on function public.dispute_marketplace_order(uuid,text) to authenticated;
grant execute on function public.resolve_marketplace_dispute(uuid,text,text) to authenticated;
grant execute on function public.confirm_marketplace_refund(uuid,text,text) to authenticated;
grant execute on function public.submit_marketplace_reviews(uuid,integer,text,jsonb) to authenticated;

comment on table public.orders is 'Seller-specific customer orders. Buyers pay the seller directly; Mercova records payment reports and seller confirmation.';
comment on table public.order_items is 'Immutable product and price snapshots for each seller-specific order.';
comment on table public.order_events is 'Audit trail for customer, seller and admin order lifecycle actions.';
comment on table public.seller_payment_settings is 'Seller-managed direct payment instructions snapshotted into each new order.';
comment on table public.product_reviews is 'Verified product reviews unlocked after seller payment confirmation and buyer receipt confirmation.';
comment on table public.seller_reviews is 'Verified seller reviews tied to a completed, paid order.';

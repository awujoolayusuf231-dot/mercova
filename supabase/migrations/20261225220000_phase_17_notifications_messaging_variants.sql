-- Mercova Phase 17: notifications, buyer/seller messaging and catalogue variants.
-- This migration is intentionally applied through a reviewed PR, not directly to production.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (length(event_type) between 2 and 80),
  title text not null check (length(title) between 1 and 160),
  body text not null check (length(body) between 1 and 500),
  entity_type text,
  entity_id uuid,
  action_url text,
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_created_idx on public.notifications(user_id, created_at desc);
create index if not exists notifications_user_unread_idx on public.notifications(user_id, created_at desc) where read_at is null;
alter table public.notifications enable row level security;
drop policy if exists "Users read their own notifications" on public.notifications;
create policy "Users read their own notifications" on public.notifications for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users mark their own notifications read" on public.notifications;
create policy "Users mark their own notifications read" on public.notifications for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke insert, delete, update on public.notifications from anon, authenticated;
grant select, update(read_at) on public.notifications to authenticated;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id) on delete cascade,
  seller_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  check (buyer_id <> seller_id)
);
create unique index if not exists conversations_product_pair_unique
  on public.conversations(buyer_id, seller_id, product_id) where product_id is not null;
create index if not exists conversations_buyer_recent_idx on public.conversations(buyer_id, last_message_at desc nulls last);
create index if not exists conversations_seller_recent_idx on public.conversations(seller_id, last_message_at desc nulls last);
alter table public.conversations enable row level security;
drop policy if exists "Conversation participants can read conversations" on public.conversations;
create policy "Conversation participants can read conversations" on public.conversations for select to authenticated
using ((select auth.uid()) in (buyer_id, seller_id));
revoke insert, update, delete on public.conversations from anon, authenticated;
grant select on public.conversations to authenticated;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (length(body) between 1 and 4000),
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at desc);
alter table public.messages enable row level security;
drop policy if exists "Conversation participants read messages" on public.messages;
create policy "Conversation participants read messages" on public.messages for select to authenticated
using (exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.buyer_id, c.seller_id)));
drop policy if exists "Participants send their own messages" on public.messages;
create policy "Participants send their own messages" on public.messages for insert to authenticated
with check (sender_id = (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.buyer_id, c.seller_id)));
drop policy if exists "Recipients mark messages read" on public.messages;
create policy "Recipients mark messages read" on public.messages for update to authenticated
using (exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.buyer_id, c.seller_id) and sender_id <> (select auth.uid())))
with check (exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.buyer_id, c.seller_id) and sender_id <> (select auth.uid())));
revoke update on public.messages from anon, authenticated;
grant select, insert, update(read_at) on public.messages to authenticated;

create or replace function public.start_product_conversation(p_product_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_buyer uuid := auth.uid();
  v_seller uuid;
  v_conversation uuid;
begin
  if v_buyer is null then raise exception 'Sign in to contact this seller.'; end if;
  select owner_id into v_seller
  from public.products
  where id = p_product_id and status = 'published' and is_active = true;
  if v_seller is null then raise exception 'This product is not available for messaging.'; end if;
  if v_seller = v_buyer then raise exception 'You cannot message yourself about your own listing.'; end if;
  insert into public.conversations(buyer_id, seller_id, product_id)
  values (v_buyer, v_seller, p_product_id)
  on conflict (buyer_id, seller_id, product_id) where product_id is not null
  do update set product_id = excluded.product_id
  returning id into v_conversation;
  return v_conversation;
end;
$$;
revoke all on function public.start_product_conversation(uuid) from public, anon;
grant execute on function public.start_product_conversation(uuid) to authenticated;

create or replace function private.touch_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  return new;
end;
$$;
drop trigger if exists messages_touch_conversation on public.messages;
create trigger messages_touch_conversation after insert on public.messages
for each row execute function private.touch_conversation_after_message();

create or replace function private.notify_message_recipient()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_recipient uuid;
  v_sender_label text;
begin
  select case when c.buyer_id = new.sender_id then c.seller_id else c.buyer_id end
    into v_recipient
  from public.conversations c where c.id = new.conversation_id;
  if v_recipient is not null then
    select coalesce(nullif(p.full_name, ''), 'A Mercova member') into v_sender_label
    from public.profiles p where p.id = new.sender_id;
    insert into public.notifications(user_id, event_type, title, body, entity_type, entity_id, action_url, dedupe_key)
    values (v_recipient, 'new_message', 'New message', coalesce(v_sender_label, 'A Mercova member') || ' sent you a message.',
      'conversation', new.conversation_id, '/messages?conversation=' || new.conversation_id,
      'message:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists messages_notify_recipient on public.messages;
create trigger messages_notify_recipient after insert on public.messages
for each row execute function private.notify_message_recipient();

create or replace function private.notify_order_participants()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_event text;
  v_title text;
  v_body text;
  v_dedupe text;
begin
  if tg_op = 'INSERT' then
    v_event := 'order_created';
    v_title := 'New order received';
    v_body := 'A buyer has placed an order. Open your seller orders to review it.';
    v_dedupe := 'order-created:' || new.id::text;
    insert into public.notifications(user_id,event_type,title,body,entity_type,entity_id,action_url,dedupe_key)
    values (new.seller_id,v_event,v_title,v_body,'order',new.id,'/seller/orders',v_dedupe)
    on conflict (dedupe_key) do nothing;
    insert into public.notifications(user_id,event_type,title,body,entity_type,entity_id,action_url,dedupe_key)
    values (new.buyer_id,'order_created','Order placed','Your order ' || coalesce(new.order_number,new.id::text) || ' has been created.','order',new.id,'/orders','order-created-buyer:' || new.id::text)
    on conflict (dedupe_key) do nothing;
    return new;
  end if;
  if new.status is distinct from old.status or new.payment_status is distinct from old.payment_status then
    v_event := case when new.payment_status is distinct from old.payment_status then 'payment_status' else 'order_status' end;
    v_title := case when v_event = 'payment_status' then 'Order payment updated' else 'Order status updated' end;
    v_body := 'Your order ' || coalesce(new.order_number, new.id::text) || ' has a new update: ' ||
      coalesce(new.payment_status, new.status, 'updated') || '.';
    v_dedupe := 'order-update:' || new.id::text || ':' || coalesce(new.status,'') || ':' || coalesce(new.payment_status,'');
    insert into public.notifications(user_id,event_type,title,body,entity_type,entity_id,action_url,dedupe_key)
    values (new.buyer_id,v_event,v_title,v_body,'order',new.id,'/orders',v_dedupe || ':buyer')
    on conflict (dedupe_key) do nothing;
    insert into public.notifications(user_id,event_type,title,body,entity_type,entity_id,action_url,dedupe_key)
    values (new.seller_id,v_event,v_title,v_body,'order',new.id,'/seller/orders',v_dedupe || ':seller')
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists orders_notify_participants on public.orders;
create trigger orders_notify_participants after insert or update of status, payment_status on public.orders
for each row execute function private.notify_order_participants();

create table if not exists public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_token text not null,
  platform text not null default 'web' check (platform in ('web','android','ios')),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(user_id, device_token)
);
create index if not exists push_devices_user_idx on public.push_devices(user_id);
alter table public.push_devices enable row level security;
drop policy if exists "Users manage their own push devices" on public.push_devices;
create policy "Users manage their own push devices" on public.push_devices for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.push_devices to authenticated;

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  external_variant_id text,
  sku text,
  variant_label text not null check (length(variant_label) between 1 and 180),
  option_values jsonb not null default '{}'::jsonb check (jsonb_typeof(option_values) = 'object'),
  price numeric(12,2) check (price is null or price >= 0),
  stock_quantity integer check (stock_quantity is null or stock_quantity >= 0),
  image_url text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(product_id, external_variant_id)
);
create index if not exists product_variants_product_idx on public.product_variants(product_id, sort_order);
alter table public.product_variants enable row level security;
drop policy if exists "Published product variants are public" on public.product_variants;
create policy "Published product variants are public" on public.product_variants for select to anon, authenticated
using (is_active and exists (select 1 from public.products p where p.id = product_id and p.status = 'published' and p.is_active = true));
drop policy if exists "Owners manage variants on their products" on public.product_variants;
create policy "Owners manage variants on their products" on public.product_variants for all to authenticated
using (exists (select 1 from public.products p where p.id = product_id and p.owner_id = (select auth.uid())))
with check (exists (select 1 from public.products p where p.id = product_id and p.owner_id = (select auth.uid())));
grant select on public.product_variants to anon, authenticated;
grant insert, update, delete on public.product_variants to authenticated;

create or replace function private.require_product_review_after_variant_change()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_product_id uuid := coalesce(new.product_id, old.product_id);
begin
  update public.products
  set status = case when status = 'published' then 'pending_review' else status end,
      is_active = case when status = 'published' then false else is_active end,
      published_at = case when status = 'published' then null else published_at end,
      updated_at = now()
  where id = v_product_id;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists product_variants_require_review on public.product_variants;
create trigger product_variants_require_review after insert or update or delete on public.product_variants
for each row execute function private.require_product_review_after_variant_change();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
    alter publication supabase_realtime add table public.messages;
    alter publication supabase_realtime add table public.conversations;
  end if;
exception when duplicate_object then null;
end $$;

create unique index if not exists product_images_product_storage_unique on public.product_images(product_id, storage_path);

-- Server-only delivery ledger makes Firebase/Resend webhook retries idempotent.
create table if not exists public.notification_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('push','email')),
  status text not null default 'pending' check (status in ('pending','processing','delivered','failed','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  delivered_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(notification_id, channel, user_id)
);
alter table public.notification_delivery_attempts enable row level security;
revoke all on public.notification_delivery_attempts from anon, authenticated;

create or replace function private.notify_product_review_result()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_title text;
  v_body text;
  v_event text;
begin
  if new.status is distinct from old.status and new.status in ('published','rejected') then
    v_event := case when new.status = 'published' then 'product_approved' else 'product_rejected' end;
    v_title := case when new.status = 'published' then 'Product approved' else 'Product needs changes' end;
    v_body := case when new.status = 'published' then
      'Your product "' || new.name || '" has been approved and is now live on Mercova.'
      else 'Your product "' || new.name || '" was not approved. Review the reason in My Products and make the requested changes.' end;
    insert into public.notifications(user_id,event_type,title,body,entity_type,entity_id,action_url,dedupe_key)
    values (new.owner_id,v_event,v_title,v_body,'product',new.id,'/seller','product-review:' || new.id::text || ':' || new.status || ':' || extract(epoch from new.updated_at)::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists products_notify_review_result on public.products;
create trigger products_notify_review_result after update of status on public.products
for each row execute function private.notify_product_review_result();

-- A browser push token belongs to one signed-in account at a time. Reassigning it
-- prevents a shared device from continuing to receive the previous account's alerts.
alter table public.push_devices drop constraint if exists push_devices_user_id_device_token_key;
create unique index if not exists push_devices_device_token_unique on public.push_devices(device_token);

create or replace function public.register_push_device(p_device_token text)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Sign in before registering push notifications.'; end if;
  if p_device_token is null or length(p_device_token) < 40 or length(p_device_token) > 4096 then
    raise exception 'The push device token is invalid.';
  end if;
  insert into public.push_devices(user_id, device_token, platform, updated_at)
  values (v_user, p_device_token, 'web', now())
  on conflict (device_token) do update
    set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end;
$$;
revoke all on function public.register_push_device(text) from public, anon;
grant execute on function public.register_push_device(text) to authenticated;

-- Keep selected options as structured order-item snapshots; the buyer note remains
-- available for delivery instructions and is no longer used to carry variant data.
alter table public.order_items add column if not exists product_variant_id uuid references public.product_variants(id) on delete set null;
alter table public.order_items add column if not exists variant_snapshot jsonb not null default '{}'::jsonb;
CREATE OR REPLACE FUNCTION public.create_marketplace_orders(p_checkout_id uuid, p_items jsonb, p_shipping_address jsonb, p_buyer_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
  v_bank_name text;
  v_account_name text;
  v_account_number text;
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
    select 1 from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    where x.product_id is null or x.quantity is null or x.quantity < 1 or x.quantity > 99
  ) then
    raise exception 'One or more cart quantities or product references are invalid.' using errcode = '22023';
  end if;
  if exists (
    select 1 from (
      select x.product_id, sum(x.quantity) as quantity
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
      group by x.product_id
    ) grouped
    where grouped.quantity > 99
  ) then
    raise exception 'A product quantity cannot exceed 99.' using errcode = '22023';
  end if;

  select count(*)::integer into v_requested
  from (
    select x.product_id, x.variant_id
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    group by x.product_id, x.variant_id
  ) requested;

  for v_product in
    select p.id, p.owner_id, p.owner_role, p.name, p.slug, p.price, p.currency,
           p.stock_quantity, p.reserved_quantity, p.status, p.is_active,
           requested.quantity, requested.product_quantity, requested.variant_id,
           coalesce(v.sku, p.sku) as order_sku,
           coalesce(v.price, p.price) as effective_price,
           v.is_active as variant_is_active,
           case when v.id is null then '{}'::jsonb else jsonb_build_object(
             'id', v.id, 'label', v.variant_label, 'options', v.option_values,
             'sku', v.sku, 'image_url', v.image_url
           ) end as variant_snapshot,
           (select pi.storage_path from public.product_images pi
            where pi.product_id = p.id order by pi.sort_order asc limit 1) as image_path
    from public.products p
    join (
      select x.product_id, x.variant_id, sum(x.quantity)::integer as quantity,
             sum(sum(x.quantity)) over (partition by x.product_id)::integer as product_quantity
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
      group by x.product_id, x.variant_id
    ) requested on requested.product_id = p.id
    left join public.product_variants v on v.id = requested.variant_id and v.product_id = p.id
    order by p.owner_id, p.currency, p.id, coalesce(v.sort_order, 0)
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
    if v_product.variant_id is null and exists (select 1 from public.product_variants pv where pv.product_id = v_product.id and pv.is_active = true) then
      raise exception 'Choose a product option before checkout. Refresh your cart and select a variant.' using errcode = '23514';
    end if;
    if v_product.variant_id is not null and v_product.variant_is_active is distinct from true then
      raise exception 'A selected product option is no longer available. Refresh your cart.' using errcode = '23514';
    end if;
    if v_product.owner_role not in ('vendor','supplier','platform') then
      raise exception 'A product in your cart does not have a valid seller.' using errcode = '23514';
    end if;
    if v_product.owner_role in ('vendor','supplier') and not private.has_active_seller_subscription(v_product.owner_id) then
      raise exception 'A seller in your cart is not currently eligible to accept orders.' using errcode = '23514';
    end if;
    if v_product.stock_quantity is not null
       and (v_product.stock_quantity - v_product.reserved_quantity) < v_product.product_quantity then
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

      select sps.payment_instructions, sps.payment_contact, sps.bank_name, sps.account_name, sps.account_number, sps.preferred_methods
      into v_instructions, v_payment_contact, v_bank_name, v_account_name, v_account_number, v_payment_methods
      from public.seller_payment_settings sps
      where sps.owner_id = v_product.owner_id and sps.is_enabled = true;
      if not found or length(trim(coalesce(v_instructions,''))) < 20 then
        raise exception 'A seller in your cart has not enabled payment instructions yet. Please contact the seller or try again later.' using errcode = '23514';
      end if;
      insert into public.orders (
        checkout_id, buyer_id, seller_id, seller_store_id, seller_store_name_snapshot,
        currency, shipping_address, buyer_note, payment_instructions_snapshot,
        payment_contact_snapshot, payment_methods_snapshot, payment_bank_name_snapshot,
        payment_account_name_snapshot, payment_account_number_snapshot
      ) values (
        p_checkout_id, v_buyer, v_product.owner_id, v_store_id, coalesce(v_store_name,'Mercova'),
        upper(trim(v_product.currency)), p_shipping_address, nullif(trim(coalesce(p_buyer_note,'')),''),
        v_instructions, v_payment_contact, v_payment_methods, v_bank_name,
        v_account_name, v_account_number
      ) returning id, order_number into v_order_id, v_order_number;

      v_group_subtotal := 0;
      v_group_seller_id := v_product.owner_id;
      v_group_currency := trim(v_product.currency);
      v_previous_group_key := v_group_key;
    end if;

    insert into public.order_items (
      order_id, product_id, product_variant_id, variant_snapshot,
      product_name_snapshot, product_slug_snapshot, product_sku_snapshot,
      product_image_path_snapshot, quantity, unit_price, line_total, inventory_reserved
    ) values (
      v_order_id, v_product.id, v_product.variant_id, v_product.variant_snapshot,
      v_product.name, v_product.slug, v_product.order_sku,
      v_product.image_path, v_product.quantity, v_product.effective_price,
      round(v_product.effective_price * v_product.quantity, 2), v_product.stock_quantity is not null
    );

    if v_product.stock_quantity is not null then
      update public.products
      set reserved_quantity = reserved_quantity + v_product.quantity
      where id = v_product.id;
    end if;

    v_group_subtotal := v_group_subtotal + round(v_product.effective_price * v_product.quantity, 2);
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
$function$;

-- Keep the Phase 16 moderation guard compatible with nested gallery/variant change triggers.
create or replace function private.enforce_vendor_product_moderation()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  -- Allow only nested, database-triggered material edits (gallery/variant changes)
  -- to return a published listing to review; direct vendor status changes stay blocked.
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1
     and old.status = 'published' and new.status = 'pending_review' then
    new.is_active := false;
    new.published_at := null;
    return new;
  end if;

  if private.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.owner_role in ('vendor','supplier') and new.status = 'published' then
      new.status := 'pending_review';
      new.is_active := false;
      new.published_at := null;
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'pending_review' and old.status in ('draft','rejected') then
      new.is_active := false;
      new.published_at := null;
    else
      new.status := old.status;
    end if;
  end if;

  if old.status = 'published' and (
    new.name is distinct from old.name
    or new.slug is distinct from old.slug
    or new.sku is distinct from old.sku
    or new.category_id is distinct from old.category_id
    or new.short_description is distinct from old.short_description
    or new.description is distinct from old.description
    or new.price is distinct from old.price
    or new.compare_at_price is distinct from old.compare_at_price
    or new.external_image_url is distinct from old.external_image_url
  ) then
    new.status := 'pending_review';
    new.is_active := false;
    new.published_at := null;
  end if;

  return new;
end;
$$;

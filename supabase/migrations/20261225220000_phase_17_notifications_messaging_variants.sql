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
    values (new.buyer_id,v_event,v_title,v_body,'order',new.id,'/orders',v_dedupe)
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

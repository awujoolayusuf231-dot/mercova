-- Phase 16: product moderation and manual-payment evidence
alter table public.seller_payment_settings
  add column if not exists bank_name text,
  add column if not exists account_name text,
  add column if not exists account_number text;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'seller_payment_settings_bank_details_valid'
      AND conrelid = 'public.seller_payment_settings'::regclass
  ) THEN
    ALTER TABLE public.seller_payment_settings
      ADD CONSTRAINT seller_payment_settings_bank_details_valid
      CHECK (
        (bank_name IS NULL AND account_name IS NULL AND account_number IS NULL)
        OR (
          length(trim(coalesce(bank_name,''))) >= 2
          AND length(trim(coalesce(account_name,''))) >= 2
          AND account_number ~ '^[0-9]{10}$'
        )
      );
  END IF;
END;
$constraint$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_bank_name_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_account_name_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_account_number_snapshot text;

create table if not exists public.order_payment_evidence (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  storage_path text not null unique,
  created_at timestamptz not null default now(),
  constraint order_payment_evidence_path_check check (length(storage_path) between 10 and 500)
);
comment on table public.order_payment_evidence is 'Private, append-only receipt evidence submitted by buyers for manual seller payment verification and dispute resolution.';
alter table public.order_payment_evidence enable row level security;
revoke all on public.order_payment_evidence from anon, authenticated;
grant select on public.order_payment_evidence to authenticated;
drop policy if exists "Order participants and admins read payment evidence" on public.order_payment_evidence;
create policy "Order participants and admins read payment evidence"
on public.order_payment_evidence for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_payment_evidence.order_id
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or private.is_admin())
  )
);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('payment-evidence','payment-evidence',false,8388608,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=8388608,allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf'];

drop policy if exists "Buyers upload receipts for their unpaid orders" on storage.objects;
create policy "Buyers upload receipts for their unpaid orders"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'payment-evidence'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and exists (
    select 1 from public.orders o
    where o.id::text = (storage.foldername(name))[1]
      and o.buyer_id = (select auth.uid())
      and o.status = 'pending_payment'
      and o.payment_status in ('unpaid','rejected')
  )
);

drop policy if exists "Order participants and admins read payment receipts" on storage.objects;
create policy "Order participants and admins read payment receipts"
on storage.objects for select to authenticated
using (
  bucket_id = 'payment-evidence'
  and exists (
    select 1
    from public.order_payment_evidence e
    join public.orders o on o.id = e.order_id
    where e.storage_path = storage.objects.name
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or private.is_admin())
  )
);

-- The checkout function snapshots the seller's account details so later edits do not alter an existing order.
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
$function$;


-- Replace the older four-argument RPC so clients cannot report a bank transfer without evidence.
drop function if exists public.report_marketplace_order_payment(uuid,text,text,text);
CREATE OR REPLACE FUNCTION public.report_marketplace_order_payment(p_order_id uuid, p_payment_method text, p_payment_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_payment_proof_path text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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

  if p_payment_proof_path is not null then
    if p_payment_proof_path !~ ('^' || p_order_id::text || '/' || auth.uid()::text || '/')
       or not exists (
         select 1 from storage.objects so
         where so.bucket_id = 'payment-evidence'
           and so.name = p_payment_proof_path
           and so.owner_id = auth.uid()::text
       ) then
      raise exception 'The uploaded receipt could not be verified for this order.' using errcode = '42501';
    end if;
    insert into public.order_payment_evidence(order_id,buyer_id,storage_path)
    values(p_order_id,auth.uid(),p_payment_proof_path);
  elsif p_payment_method = 'bank_transfer' and v_order.payment_bank_name_snapshot is not null then
    raise exception 'Upload your bank transfer receipt before reporting payment.' using errcode = '22023';
  end if;

  update public.orders
  set payment_status = 'reported', status = 'payment_reported',
      payment_method = p_payment_method,
      payment_reference = nullif(trim(coalesce(p_payment_reference,'')),''),
      payment_reported_at = now(), buyer_note = coalesce(nullif(trim(coalesce(p_note,'')),''), buyer_note)
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note,metadata)
  values(p_order_id,auth.uid(),'payment_reported','pending_payment','payment_reported',nullif(trim(coalesce(p_note,'')),'Customer reported that payment was made.'),
    case when p_payment_proof_path is not null then jsonb_build_object('receipt_uploaded',true) else '{}'::jsonb end);

  return jsonb_build_object('success',true,'status','payment_reported');
end;
$function$;
revoke all on function public.report_marketplace_order_payment(uuid,text,text,text,text) from public, anon;
grant execute on function public.report_marketplace_order_payment(uuid,text,text,text,text) to authenticated;


-- Let buyers escalate a rejected manual-payment report with their receipt evidence.
CREATE OR REPLACE FUNCTION public.dispute_marketplace_order(p_order_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to report an order issue.' using errcode = '28000'; end if;
  if length(trim(coalesce(p_reason,''))) < 8 or length(p_reason) > 1000 then
    raise exception 'Please describe the issue in at least eight characters.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.buyer_id <> auth.uid() then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if not (v_order.status in ('payment_reported','paid','processing','shipped','delivered') or (v_order.status = 'pending_payment' and v_order.payment_status = 'rejected')) then
    raise exception 'This order is not eligible for a new dispute.' using errcode = '23514';
  end if;

  update public.orders set status = 'disputed', dispute_reason = trim(p_reason), disputed_at = now() where id = p_order_id;
  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'order_disputed',v_order.status,'disputed',trim(p_reason));
  return jsonb_build_object('success',true,'status','disputed');
end;
$function$
;

-- An administrator who upholds the buyer's payment evidence confirms payment and commits reserved inventory.
CREATE OR REPLACE FUNCTION public.resolve_marketplace_dispute(p_order_id uuid, p_resolution text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.orders%rowtype; v_item record; v_new_status text; v_payment_status text;
begin
  if auth.uid() is null or not private.is_admin() then raise exception 'Administrator access is required.' using errcode = '42501'; end if;
  if p_resolution not in ('complete','cancel') then raise exception 'Choose a supported dispute resolution.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_note,''))) < 5 or length(p_note) > 1000 then raise exception 'Add an explanation for the resolution.' using errcode = '22023'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.status <> 'disputed' then raise exception 'Disputed order not found.' using errcode = 'P0002'; end if;

  if p_resolution = 'complete' then
    v_new_status := 'completed';
    v_payment_status := case when v_order.payment_status in ('reported','rejected') then 'confirmed' else v_order.payment_status end;
    if v_order.payment_status in ('reported','rejected') then
      for v_item in select oi.id,oi.product_id,oi.quantity,oi.inventory_reserved
        from public.order_items oi where oi.order_id = p_order_id for update
      loop
        if v_item.inventory_reserved and v_item.product_id is not null then
          update public.products
          set stock_quantity = case when stock_quantity is null then null else stock_quantity - v_item.quantity end,
              reserved_quantity = greatest(reserved_quantity - v_item.quantity,0)
          where id = v_item.product_id;
        end if;
        update public.order_items
        set inventory_reserved = false,
            inventory_committed = (v_item.product_id is not null)
        where id = v_item.id;
      end loop;
    end if;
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
    payment_confirmed_at = case when v_payment_status = 'confirmed' then coalesce(payment_confirmed_at,now()) else payment_confirmed_at end,
    cancelled_at = case when v_new_status = 'cancelled' then now() else cancelled_at end,
    cancellation_reason = case when v_new_status = 'cancelled' then trim(p_note) else cancellation_reason end
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'dispute_resolved','disputed',v_new_status,trim(p_note));
  return jsonb_build_object('success',true,'status',v_new_status,'payment_status',v_payment_status);
end;
$function$
;

-- Enforce publication moderation at the database boundary. Vendor clients cannot publish by
-- changing a request payload; edits to a live listing send it back to review.
create or replace function private.enforce_vendor_product_moderation()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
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

drop trigger if exists enforce_vendor_product_moderation on public.products;
create trigger enforce_vendor_product_moderation
before insert or update on public.products
for each row execute function private.enforce_vendor_product_moderation();

create or replace function private.flag_published_product_image_changes()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_product_id uuid;
begin
  v_product_id := case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  if not private.is_admin() then
    update public.products
    set status='pending_review',is_active=false,published_at=null
    where id=v_product_id and status='published';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
drop trigger if exists flag_published_product_image_changes on public.product_images;
create trigger flag_published_product_image_changes
after insert or update or delete on public.product_images
for each row execute function private.flag_published_product_image_changes();

        )
      );
  end if;
end;
$;

alter table public.orders
  add column if not exists payment_bank_name_snapshot text,
  add column if not exists payment_account_name_snapshot text,
  add column if not exists payment_account_number_snapshot text;

create table if not exists public.order_payment_evidence (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  storage_path text not null unique,
  created_at timestamptz not null default now(),
  constraint order_payment_evidence_path_check check (length(storage_path) between 10 and 500)
);
comment on table public.order_payment_evidence is 'Private, append-only receipt evidence submitted by buyers for manual seller payment verification and dispute resolution.';
alter table public.order_payment_evidence enable row level security;
revoke all on public.order_payment_evidence from anon, authenticated;
grant select on public.order_payment_evidence to authenticated;
drop policy if exists "Order participants and admins read payment evidence" on public.order_payment_evidence;
create policy "Order participants and admins read payment evidence"
on public.order_payment_evidence for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_payment_evidence.order_id
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or private.is_admin())
  )
);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('payment-evidence','payment-evidence',false,8388608,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=8388608,allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf'];

drop policy if exists "Buyers upload receipts for their unpaid orders" on storage.objects;
create policy "Buyers upload receipts for their unpaid orders"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'payment-evidence'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and exists (
    select 1 from public.orders o
    where o.id::text = (storage.foldername(name))[1]
      and o.buyer_id = (select auth.uid())
      and o.status = 'pending_payment'
      and o.payment_status in ('unpaid','rejected')
  )
);

drop policy if exists "Order participants and admins read payment receipts" on storage.objects;
create policy "Order participants and admins read payment receipts"
on storage.objects for select to authenticated
using (
  bucket_id = 'payment-evidence'
  and exists (
    select 1
    from public.order_payment_evidence e
    join public.orders o on o.id = e.order_id
    where e.storage_path = storage.objects.name
      and (o.buyer_id = (select auth.uid()) or o.seller_id = (select auth.uid()) or private.is_admin())
  )
);

-- The checkout function snapshots the seller's account details so later edits do not alter an existing order.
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
$function$;


-- Replace the older four-argument RPC so clients cannot report a bank transfer without evidence.
drop function if exists public.report_marketplace_order_payment(uuid,text,text,text);
CREATE OR REPLACE FUNCTION public.report_marketplace_order_payment(p_order_id uuid, p_payment_method text, p_payment_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_payment_proof_path text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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

  if p_payment_proof_path is not null then
    if p_payment_proof_path !~ ('^' || p_order_id::text || '/' || auth.uid()::text || '/')
       or not exists (
         select 1 from storage.objects so
         where so.bucket_id = 'payment-evidence'
           and so.name = p_payment_proof_path
           and so.owner_id = auth.uid()::text
       ) then
      raise exception 'The uploaded receipt could not be verified for this order.' using errcode = '42501';
    end if;
    insert into public.order_payment_evidence(order_id,buyer_id,storage_path)
    values(p_order_id,auth.uid(),p_payment_proof_path);
  elsif p_payment_method = 'bank_transfer' and v_order.payment_bank_name_snapshot is not null then
    raise exception 'Upload your bank transfer receipt before reporting payment.' using errcode = '22023';
  end if;

  update public.orders
  set payment_status = 'reported', status = 'payment_reported',
      payment_method = p_payment_method,
      payment_reference = nullif(trim(coalesce(p_payment_reference,'')),''),
      payment_reported_at = now(), buyer_note = coalesce(nullif(trim(coalesce(p_note,'')),''), buyer_note)
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note,metadata)
  values(p_order_id,auth.uid(),'payment_reported','pending_payment','payment_reported',nullif(trim(coalesce(p_note,'')),'Customer reported that payment was made.'),
    case when p_payment_proof_path is not null then jsonb_build_object('receipt_uploaded',true) else '{}'::jsonb end);

  return jsonb_build_object('success',true,'status','payment_reported');
end;
$function$;
revoke all on function public.report_marketplace_order_payment(uuid,text,text,text,text) from public, anon;
grant execute on function public.report_marketplace_order_payment(uuid,text,text,text,text) to authenticated;


-- Let buyers escalate a rejected manual-payment report with their receipt evidence.
CREATE OR REPLACE FUNCTION public.dispute_marketplace_order(p_order_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to report an order issue.' using errcode = '28000'; end if;
  if length(trim(coalesce(p_reason,''))) < 8 or length(p_reason) > 1000 then
    raise exception 'Please describe the issue in at least eight characters.' using errcode = '22023';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.buyer_id <> auth.uid() then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if not (v_order.status in ('payment_reported','paid','processing','shipped','delivered') or (v_order.status = 'pending_payment' and v_order.payment_status = 'rejected')) then
    raise exception 'This order is not eligible for a new dispute.' using errcode = '23514';
  end if;

  update public.orders set status = 'disputed', dispute_reason = trim(p_reason), disputed_at = now() where id = p_order_id;
  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'order_disputed',v_order.status,'disputed',trim(p_reason));
  return jsonb_build_object('success',true,'status','disputed');
end;
$function$
;

-- An administrator who upholds the buyer's payment evidence confirms payment and commits reserved inventory.
CREATE OR REPLACE FUNCTION public.resolve_marketplace_dispute(p_order_id uuid, p_resolution text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.orders%rowtype; v_item record; v_new_status text; v_payment_status text;
begin
  if auth.uid() is null or not private.is_admin() then raise exception 'Administrator access is required.' using errcode = '42501'; end if;
  if p_resolution not in ('complete','cancel') then raise exception 'Choose a supported dispute resolution.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_note,''))) < 5 or length(p_note) > 1000 then raise exception 'Add an explanation for the resolution.' using errcode = '22023'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.status <> 'disputed' then raise exception 'Disputed order not found.' using errcode = 'P0002'; end if;

  if p_resolution = 'complete' then
    v_new_status := 'completed';
    v_payment_status := case when v_order.payment_status in ('reported','rejected') then 'confirmed' else v_order.payment_status end;
    if v_order.payment_status in ('reported','rejected') then
      for v_item in select oi.id,oi.product_id,oi.quantity,oi.inventory_reserved
        from public.order_items oi where oi.order_id = p_order_id for update
      loop
        if v_item.inventory_reserved and v_item.product_id is not null then
          update public.products
          set stock_quantity = case when stock_quantity is null then null else stock_quantity - v_item.quantity end,
              reserved_quantity = greatest(reserved_quantity - v_item.quantity,0)
          where id = v_item.product_id;
        end if;
        update public.order_items
        set inventory_reserved = false,
            inventory_committed = (v_item.product_id is not null)
        where id = v_item.id;
      end loop;
    end if;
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
    payment_confirmed_at = case when v_payment_status = 'confirmed' then coalesce(payment_confirmed_at,now()) else payment_confirmed_at end,
    cancelled_at = case when v_new_status = 'cancelled' then now() else cancelled_at end,
    cancellation_reason = case when v_new_status = 'cancelled' then trim(p_note) else cancellation_reason end
  where id = p_order_id;

  insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,note)
  values(p_order_id,auth.uid(),'dispute_resolved','disputed',v_new_status,trim(p_note));
  return jsonb_build_object('success',true,'status',v_new_status,'payment_status',v_payment_status);
end;
$function$
;

-- Enforce publication moderation at the database boundary. Vendor clients cannot publish by
-- changing a request payload; edits to a live listing send it back to review.
create or replace function private.enforce_vendor_product_moderation()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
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

drop trigger if exists enforce_vendor_product_moderation on public.products;
create trigger enforce_vendor_product_moderation
before insert or update on public.products
for each row execute function private.enforce_vendor_product_moderation();

create or replace function private.flag_published_product_image_changes()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_product_id uuid;
begin
  v_product_id := case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  if not private.is_admin() then
    update public.products
    set status='pending_review',is_active=false,published_at=null
    where id=v_product_id and status='published';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
drop trigger if exists flag_published_product_image_changes on public.product_images;
create trigger flag_published_product_image_changes
after insert or update or delete on public.product_images
for each row execute function private.flag_published_product_image_changes();

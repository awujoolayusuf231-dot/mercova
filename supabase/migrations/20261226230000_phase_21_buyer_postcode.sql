-- Nationwide delivery: buyer supplies a compulsory postcode at checkout.
-- Seller shipping mode and flat nationwide fee are configured on the product.
-- CJ recalculates actual freight from the buyer address during fulfilment.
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
  v_group_shipping_total numeric(14,2) := 0;
  v_destination_code text;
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
     or length(trim(coalesce(p_shipping_address->>'country',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'postal_code',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'postal_code',''))) > 20
     or (p_shipping_address->>'postal_code') !~ '^[A-Za-z0-9[:space:]-]+
    raise exception 'Complete your name, phone number and delivery address before checking out.' using errcode = '22023';
  end if;
  if length(coalesce(p_buyer_note,'')) > 1000 then raise exception 'Your note is too long.' using errcode = '22023'; end if;
  v_destination_code := upper(coalesce(
    case lower(trim(coalesce(p_shipping_address->>'country','')))
      when 'nigeria' then 'NG' when 'ghana' then 'GH' when 'kenya' then 'KE'
      when 'united kingdom' then 'GB' when 'uk' then 'GB' when 'united states' then 'US'
      when 'usa' then 'US' when 'canada' then 'CA' when 'south africa' then 'ZA'
      when 'united arab emirates' then 'AE' else null end,
    case when length(trim(coalesce(p_shipping_address->>'country',''))) = 2
      then trim(p_shipping_address->>'country') else null end
  ));
  if nullif(trim(p_shipping_address->>'country_code'),'') is not null
     and upper(trim(p_shipping_address->>'country_code')) is distinct from v_destination_code then
    raise exception 'The selected delivery country does not match its country code.' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'seller_id', o.seller_id,
    'seller_name', o.seller_store_name_snapshot, 'currency', trim(o.currency),
    'total_amount', o.total_amount, 'shipping_total', o.shipping_total, 'status', o.status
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
           p.shipping_mode, p.shipping_fee, p.shipping_country_code, p.shipping_method,
           p.shipping_eta, p.shipping_quote_expires_at,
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
          'total_amount', v_group_subtotal + v_group_shipping_total, 'shipping_total', v_group_shipping_total, 'status', 'pending_payment'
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
      v_group_shipping_total := 0;
      v_group_seller_id := v_product.owner_id;
      v_group_currency := trim(v_product.currency);
      v_previous_group_key := v_group_key;
    end if;

    if coalesce(v_product.shipping_mode, 'seller_arranged') = 'separate' and coalesce(v_product.shipping_fee,0) <= 0 then
      raise exception 'A separate shipping fee is missing for a product in your cart. Contact the seller before ordering.' using errcode = '23514';
    end if;

    insert into public.order_items (
      order_id, product_id, product_variant_id, variant_snapshot,
      product_name_snapshot, product_slug_snapshot, product_sku_snapshot,
      product_image_path_snapshot, quantity, unit_price, line_total, inventory_reserved,
      shipping_unit_price, shipping_line_total, shipping_mode_snapshot,
      shipping_method_snapshot, shipping_eta_snapshot
    ) values (
      v_order_id, v_product.id, v_product.variant_id, v_product.variant_snapshot,
      v_product.name, v_product.slug, v_product.order_sku,
      v_product.image_path, v_product.quantity, v_product.effective_price,
      round(v_product.effective_price * v_product.quantity, 2), v_product.stock_quantity is not null,
      case when coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then v_product.shipping_fee else 0 end,
      case when coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then round(v_product.shipping_fee * v_product.quantity,2) else 0 end,
      coalesce(v_product.shipping_mode,'seller_arranged'), v_product.shipping_method, v_product.shipping_eta
    );

    if v_product.stock_quantity is not null then
      update public.products
      set reserved_quantity = reserved_quantity + v_product.quantity
      where id = v_product.id;
    end if;

    v_group_subtotal := v_group_subtotal + round(v_product.effective_price * v_product.quantity, 2);
    if coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then
      v_group_shipping_total := v_group_shipping_total + round(v_product.shipping_fee * v_product.quantity, 2);
    end if;
    update public.orders
    set subtotal = v_group_subtotal, shipping_total = v_group_shipping_total,
        total_amount = v_group_subtotal + v_group_shipping_total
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
    'total_amount', v_group_subtotal + v_group_shipping_total, 'shipping_total', v_group_shipping_total, 'status', 'pending_payment'
  ));

  insert into public.order_events(order_id, actor_id, event_type, to_status, note)
  select o.id, v_buyer, 'order_created', 'pending_payment', 'Customer placed an order.'
  from public.orders o where o.buyer_id = v_buyer and o.checkout_id = p_checkout_id;

  return jsonb_build_object('orders', v_result, 'reused', false);
end;
$function$
 then
    raise exception 'Complete your name, phone number and delivery address before checking out.' using errcode = '22023';
  end if;
  if length(coalesce(p_buyer_note,'')) > 1000 then raise exception 'Your note is too long.' using errcode = '22023'; end if;
  v_destination_code := upper(coalesce(
    case lower(trim(coalesce(p_shipping_address->>'country','')))
      when 'nigeria' then 'NG' when 'ghana' then 'GH' when 'kenya' then 'KE'
      when 'united kingdom' then 'GB' when 'uk' then 'GB' when 'united states' then 'US'
      when 'usa' then 'US' when 'canada' then 'CA' when 'south africa' then 'ZA'
      when 'united arab emirates' then 'AE' else null end,
    case when length(trim(coalesce(p_shipping_address->>'country',''))) = 2
      then trim(p_shipping_address->>'country') else null end
  ));
  if nullif(trim(p_shipping_address->>'country_code'),'') is not null
     and upper(trim(p_shipping_address->>'country_code')) is distinct from v_destination_code then
    raise exception 'The selected delivery country does not match its country code.' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'seller_id', o.seller_id,
    'seller_name', o.seller_store_name_snapshot, 'currency', trim(o.currency),
    'total_amount', o.total_amount, 'shipping_total', o.shipping_total, 'status', o.status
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
           p.shipping_mode, p.shipping_fee, p.shipping_country_code, p.shipping_method,
           p.shipping_eta, p.shipping_quote_expires_at,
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
          'total_amount', v_group_subtotal + v_group_shipping_total, 'shipping_total', v_group_shipping_total, 'status', 'pending_payment'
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
      v_group_shipping_total := 0;
      v_group_seller_id := v_product.owner_id;
      v_group_currency := trim(v_product.currency);
      v_previous_group_key := v_group_key;
    end if;

    if coalesce(v_product.shipping_mode, 'seller_arranged') in ('included','separate') then
      if length(trim(coalesce(p_shipping_address->>'postal_code',''))) = 0
         or (p_shipping_address->>'postal_code') !~ '^[0-9[:space:][:punct:]]+$' then
        raise exception 'Enter a valid delivery postcode containing only numbers, symbols and spaces for CJ shipping.' using errcode = '22023';
      end if;
      if v_destination_code is null or upper(trim(coalesce(v_product.shipping_country_code,''))) <> v_destination_code then
        raise exception 'This CJ product is configured for a different delivery country. Choose a product that ships to your destination or contact the seller.' using errcode = '23514';
      end if;
      if v_product.shipping_quote_expires_at is null or v_product.shipping_quote_expires_at <= now() then
        raise exception 'The seller shipping quote for a product in your cart has expired. Ask the seller to refresh its CJ shipping quote before ordering.' using errcode = '23514';
      end if;
    end if;
    if coalesce(v_product.shipping_mode, 'seller_arranged') = 'separate' and coalesce(v_product.shipping_fee,0) <= 0 then
      raise exception 'A separate shipping fee is missing for a product in your cart. Contact the seller before ordering.' using errcode = '23514';
    end if;

    insert into public.order_items (
      order_id, product_id, product_variant_id, variant_snapshot,
      product_name_snapshot, product_slug_snapshot, product_sku_snapshot,
      product_image_path_snapshot, quantity, unit_price, line_total, inventory_reserved,
      shipping_unit_price, shipping_line_total, shipping_mode_snapshot,
      shipping_method_snapshot, shipping_eta_snapshot
    ) values (
      v_order_id, v_product.id, v_product.variant_id, v_product.variant_snapshot,
      v_product.name, v_product.slug, v_product.order_sku,
      v_product.image_path, v_product.quantity, v_product.effective_price,
      round(v_product.effective_price * v_product.quantity, 2), v_product.stock_quantity is not null,
      case when coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then v_product.shipping_fee else 0 end,
      case when coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then round(v_product.shipping_fee * v_product.quantity,2) else 0 end,
      coalesce(v_product.shipping_mode,'seller_arranged'), v_product.shipping_method, v_product.shipping_eta
    );

    if v_product.stock_quantity is not null then
      update public.products
      set reserved_quantity = reserved_quantity + v_product.quantity
      where id = v_product.id;
    end if;

    v_group_subtotal := v_group_subtotal + round(v_product.effective_price * v_product.quantity, 2);
    if coalesce(v_product.shipping_mode,'seller_arranged') = 'separate' then
      v_group_shipping_total := v_group_shipping_total + round(v_product.shipping_fee * v_product.quantity, 2);
    end if;
    update public.orders
    set subtotal = v_group_subtotal, shipping_total = v_group_shipping_total,
        total_amount = v_group_subtotal + v_group_shipping_total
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
    'total_amount', v_group_subtotal + v_group_shipping_total, 'shipping_total', v_group_shipping_total, 'status', 'pending_payment'
  ));

  insert into public.order_events(order_id, actor_id, event_type, to_status, note)
  select o.id, v_buyer, 'order_created', 'pending_payment', 'Customer placed an order.'
  from public.orders o where o.buyer_id = v_buyer and o.checkout_id = p_checkout_id;

  return jsonb_build_object('orders', v_result, 'reused', false);
end;
$function$
;

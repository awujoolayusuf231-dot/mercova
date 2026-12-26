-- International-only CJ checkout with server-calculated, destination-specific freight.
-- Manual Mercova listings continue using the existing nationwide shipping settings.

alter table public.products
  add column if not exists source_provider text;
alter table public.products
  drop constraint if exists products_source_provider_valid,
  add constraint products_source_provider_valid
    check (source_provider is null or source_provider in ('cjdropshipping'));
update public.products p
set source_provider = 'cjdropshipping'
from public.vendor_product_sources s
where s.product_id = p.id and s.provider = 'cjdropshipping';


-- Normalize existing CJ listings so old seller-entered Nigeria shipping settings
-- cannot conflict with the new live, destination-specific international quote.
update public.products p
set shipping_mode = 'separate',
    shipping_fee = 0,
    shipping_country_code = null,
    shipping_method = 'CJ live international quote',
    shipping_eta = null,
    shipping_quote_updated_at = null,
    shipping_quote_expires_at = null
from public.vendor_product_sources s
where s.product_id = p.id and s.provider = 'cjdropshipping';

update public.vendor_product_sources
set shipping_mode = 'separate',
    shipping_cost_usd = 0,
    shipping_country_code = null,
    shipping_postal_code = null,
    shipping_method = 'CJ live international quote',
    shipping_eta = null,
    shipping_quotes = '[]'::jsonb,
    shipping_quote_updated_at = null,
    shipping_quote_expires_at = null
where provider = 'cjdropshipping';


create or replace function public.create_marketplace_orders_with_cj_shipping(
  p_checkout_id uuid,
  p_items jsonb,
  p_shipping_address jsonb,
  p_buyer_note text,
  p_cj_shipping_quotes jsonb,
  p_buyer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $function$
declare
  v_result jsonb;
  v_destination_code text;
  v_rpc_address jsonb;
  v_saved_address jsonb;
  v_quote record;
  v_expected integer;
  v_matched integer;
begin
  if p_buyer_id is null then
    raise exception 'A buyer account is required.' using errcode = '28000';
  end if;
  if jsonb_typeof(p_cj_shipping_quotes) is distinct from 'array' then
    raise exception 'CJ shipping quote data is invalid.' using errcode = '22023';
  end if;

  -- Establish the authenticated buyer context for the existing checkout RPC.
  perform set_config('request.jwt.claim.sub', p_buyer_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_buyer_id::text, 'role', 'authenticated')::text, true);

  v_destination_code := upper(coalesce(
    nullif(trim(p_shipping_address->>'country_code'), ''),
    case lower(trim(coalesce(p_shipping_address->>'country','')))
      when 'nigeria' then 'NG' when 'ghana' then 'GH' when 'kenya' then 'KE'
      when 'united kingdom' then 'GB' when 'uk' then 'GB'
      when 'united states' then 'US' when 'usa' then 'US'
      when 'canada' then 'CA' when 'south africa' then 'ZA'
      when 'united arab emirates' then 'AE' else null end,
    case when length(trim(coalesce(p_shipping_address->>'country',''))) = 2
      then trim(p_shipping_address->>'country') else null end
  ));
  if v_destination_code is null or v_destination_code !~ '^[A-Z]{2}

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    join public.vendor_product_sources s
      on s.product_id = x.product_id and s.provider = 'cjdropshipping'
  ) and v_destination_code = 'NG' then
    raise exception 'CJ Dropshipping products cannot be delivered within Nigeria. Manual Mercova products remain available nationwide.'
      using errcode = '23514';
  end if;

  select count(*)::integer into v_expected
  from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
  join public.vendor_product_sources s
    on s.product_id = x.product_id and s.provider = 'cjdropshipping';

  select count(*)::integer into v_matched
  from jsonb_to_recordset(p_cj_shipping_quotes) as q(
    product_id uuid, variant_id uuid, quantity integer,
    shipping_line_total numeric, shipping_cost_usd numeric,
    destination_country_code text, postal_code text
  )
  join jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    on x.product_id = q.product_id
   and x.variant_id is not distinct from q.variant_id
   and x.quantity = q.quantity
  join public.vendor_product_sources s
    on s.product_id = q.product_id and s.provider = 'cjdropshipping'
  where q.shipping_line_total > 0
    and q.shipping_cost_usd > 0
    and upper(q.destination_country_code) = v_destination_code
    and q.postal_code = trim(coalesce(p_shipping_address->>'postal_code',''));

  if v_expected <> v_matched then
    raise exception 'Mercova could not validate every live CJ delivery quote. Refresh checkout and try again.'
      using errcode = '23514';
  end if;

  if jsonb_array_length(p_cj_shipping_quotes) <> v_expected then
    raise exception 'The CJ delivery quote list contains unexpected or duplicate entries.'
      using errcode = '23514';
  end if;

  v_result := public.create_marketplace_orders(
    p_checkout_id, p_items, v_rpc_address, p_buyer_note
  );
  update public.orders
  set shipping_address = v_saved_address
  where checkout_id = p_checkout_id and buyer_id = p_buyer_id;

  -- A retry for an already-created checkout must preserve its original freight snapshot.
  if coalesce((v_result->>'reused')::boolean, false) then
    return v_result;
  end if;

  for v_quote in
    select q.*
    from jsonb_to_recordset(p_cj_shipping_quotes) as q(
      product_id uuid, variant_id uuid, quantity integer,
      shipping_line_total numeric, shipping_cost_usd numeric,
      logistic_name text, shipping_eta text, origin_country_code text,
      destination_country_code text, postal_code text, quoted_at timestamptz
    )
  loop
    update public.order_items oi
    set shipping_unit_price = round(v_quote.shipping_line_total / greatest(v_quote.quantity, 1), 2),
        shipping_line_total = round(v_quote.shipping_line_total, 2),
        shipping_mode_snapshot = 'separate',
        shipping_method_snapshot = left(v_quote.logistic_name, 100),
        shipping_eta_snapshot = left(v_quote.shipping_eta, 80)
    from public.orders o
    where oi.order_id = o.id
      and o.checkout_id = p_checkout_id
      and o.buyer_id = p_buyer_id
      and oi.product_id = v_quote.product_id
      and oi.product_variant_id is not distinct from v_quote.variant_id
      and oi.quantity = v_quote.quantity;
    if not found then
      raise exception 'A CJ delivery quote no longer matches the order items. Refresh checkout and try again.'
        using errcode = '23514';
    end if;
  end loop;

  update public.orders o
  set shipping_total = totals.shipping_total,
      total_amount = o.subtotal + totals.shipping_total
  from (
    select oi.order_id, coalesce(sum(oi.shipping_line_total), 0)::numeric(14,2) as shipping_total
    from public.order_items oi
    join public.orders grouped_order on grouped_order.id = oi.order_id
    where grouped_order.checkout_id = p_checkout_id
      and grouped_order.buyer_id = p_buyer_id
    group by oi.order_id
  ) totals
  where o.id = totals.order_id;

  select jsonb_build_object(
    'orders', coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'order_number', o.order_number, 'seller_id', o.seller_id,
      'seller_name', o.seller_store_name_snapshot, 'currency', trim(o.currency),
      'total_amount', o.total_amount, 'shipping_total', o.shipping_total,
      'status', o.status
    ) order by o.created_at), '[]'::jsonb),
    'reused', coalesce((v_result->>'reused')::boolean, false)
  )
  into v_result
  from public.orders o
  where o.checkout_id = p_checkout_id and o.buyer_id = p_buyer_id;

  return v_result;
end;
$function$;

revoke all on function public.create_marketplace_orders(uuid, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_marketplace_orders(uuid, jsonb, jsonb, text) to service_role;

revoke all on function public.create_marketplace_orders_with_cj_shipping(uuid, jsonb, jsonb, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_marketplace_orders_with_cj_shipping(uuid, jsonb, jsonb, text, jsonb, uuid) to service_role;
 then
    raise exception 'The buyer delivery country could not be validated.' using errcode = '22023';
  end if;
  v_rpc_address := p_shipping_address || jsonb_build_object('country', v_destination_code, 'country_code', v_destination_code);
  v_saved_address := p_shipping_address || jsonb_build_object('country_code', v_destination_code);

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    join public.vendor_product_sources s
      on s.product_id = x.product_id and s.provider = 'cjdropshipping'
  ) and v_destination_code = 'NG' then
    raise exception 'CJ Dropshipping products cannot be delivered within Nigeria. Manual Mercova products remain available nationwide.'
      using errcode = '23514';
  end if;

  select count(*)::integer into v_expected
  from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
  join public.vendor_product_sources s
    on s.product_id = x.product_id and s.provider = 'cjdropshipping';

  select count(*)::integer into v_matched
  from jsonb_to_recordset(p_cj_shipping_quotes) as q(
    product_id uuid, variant_id uuid, quantity integer,
    shipping_line_total numeric, shipping_cost_usd numeric,
    destination_country_code text, postal_code text
  )
  join jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, variant_id uuid)
    on x.product_id = q.product_id
   and x.variant_id is not distinct from q.variant_id
   and x.quantity = q.quantity
  join public.vendor_product_sources s
    on s.product_id = q.product_id and s.provider = 'cjdropshipping'
  where q.shipping_line_total > 0
    and q.shipping_cost_usd > 0
    and upper(q.destination_country_code) = v_destination_code
    and q.postal_code = trim(coalesce(p_shipping_address->>'postal_code',''));

  if v_expected <> v_matched then
    raise exception 'Mercova could not validate every live CJ delivery quote. Refresh checkout and try again.'
      using errcode = '23514';
  end if;

  if jsonb_array_length(p_cj_shipping_quotes) <> v_expected then
    raise exception 'The CJ delivery quote list contains unexpected or duplicate entries.'
      using errcode = '23514';
  end if;

  v_result := public.create_marketplace_orders(
    p_checkout_id, p_items, p_shipping_address, p_buyer_note
  );

  -- A retry for an already-created checkout must preserve its original freight snapshot.
  if coalesce((v_result->>'reused')::boolean, false) then
    return v_result;
  end if;

  for v_quote in
    select q.*
    from jsonb_to_recordset(p_cj_shipping_quotes) as q(
      product_id uuid, variant_id uuid, quantity integer,
      shipping_line_total numeric, shipping_cost_usd numeric,
      logistic_name text, shipping_eta text, origin_country_code text,
      destination_country_code text, postal_code text, quoted_at timestamptz
    )
  loop
    update public.order_items oi
    set shipping_unit_price = round(v_quote.shipping_line_total / greatest(v_quote.quantity, 1), 2),
        shipping_line_total = round(v_quote.shipping_line_total, 2),
        shipping_mode_snapshot = 'separate',
        shipping_method_snapshot = left(v_quote.logistic_name, 100),
        shipping_eta_snapshot = left(v_quote.shipping_eta, 80)
    from public.orders o
    where oi.order_id = o.id
      and o.checkout_id = p_checkout_id
      and o.buyer_id = p_buyer_id
      and oi.product_id = v_quote.product_id
      and oi.product_variant_id is not distinct from v_quote.variant_id
      and oi.quantity = v_quote.quantity;
    if not found then
      raise exception 'A CJ delivery quote no longer matches the order items. Refresh checkout and try again.'
        using errcode = '23514';
    end if;
  end loop;

  update public.orders o
  set shipping_total = totals.shipping_total,
      total_amount = o.subtotal + totals.shipping_total
  from (
    select oi.order_id, coalesce(sum(oi.shipping_line_total), 0)::numeric(14,2) as shipping_total
    from public.order_items oi
    join public.orders grouped_order on grouped_order.id = oi.order_id
    where grouped_order.checkout_id = p_checkout_id
      and grouped_order.buyer_id = p_buyer_id
    group by oi.order_id
  ) totals
  where o.id = totals.order_id;

  select jsonb_build_object(
    'orders', coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'order_number', o.order_number, 'seller_id', o.seller_id,
      'seller_name', o.seller_store_name_snapshot, 'currency', trim(o.currency),
      'total_amount', o.total_amount, 'shipping_total', o.shipping_total,
      'status', o.status
    ) order by o.created_at), '[]'::jsonb),
    'reused', coalesce((v_result->>'reused')::boolean, false)
  )
  into v_result
  from public.orders o
  where o.checkout_id = p_checkout_id and o.buyer_id = p_buyer_id;

  return v_result;
end;
$function$;

revoke all on function public.create_marketplace_orders(uuid, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_marketplace_orders(uuid, jsonb, jsonb, text) to service_role;

revoke all on function public.create_marketplace_orders_with_cj_shipping(uuid, jsonb, jsonb, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_marketplace_orders_with_cj_shipping(uuid, jsonb, jsonb, text, jsonb, uuid) to service_role;

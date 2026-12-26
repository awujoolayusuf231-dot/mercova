-- Phase 20: restore missing CJ variant rows and let sellers attach the buyer-confirmed option
-- to an existing order that was created before variant selection was available.

alter table public.product_variants disable trigger product_variants_require_review;

insert into public.product_variants (
  product_id, external_variant_id, sku, variant_label, option_values,
  price, stock_quantity, image_url, is_active, sort_order
)
select
  s.product_id,
  nullif(v.variant->>'vid',''),
  nullif(v.variant->>'variantSku',''),
  left(coalesce(
    nullif(v.variant->>'variantKey',''),
    nullif(v.variant->>'variantNameEn',''),
    nullif(v.variant->>'variantSku',''),
    'Option ' || v.ordinality::text
  ), 180),
  jsonb_build_object(
    coalesce(nullif(c.product_data->>'productKeyEn',''), nullif(c.product_data->>'productKey',''), 'Option'),
    coalesce(nullif(v.variant->>'variantKey',''), nullif(v.variant->>'variantNameEn',''), nullif(v.variant->>'variantSku',''), 'Option ' || v.ordinality::text)
  ),
  null, null, nullif(v.variant->>'variantImage',''), true, (v.ordinality - 1)::integer
from public.vendor_product_sources s
join public.vendor_supplier_catalogue_items c on c.id = s.catalogue_item_id
cross join lateral jsonb_array_elements(case when jsonb_typeof(s.variant_data) = 'array' then s.variant_data else '[]'::jsonb end) with ordinality as v(variant, ordinality)
where s.provider = 'cjdropshipping'
  and (nullif(v.variant->>'vid','') is not null or nullif(v.variant->>'variantSku','') is not null)
  and not exists (
    select 1 from public.product_variants existing
    where existing.product_id = s.product_id
      and ((nullif(v.variant->>'vid','') is not null and existing.external_variant_id = v.variant->>'vid')
        or (nullif(v.variant->>'variantSku','') is not null and existing.sku = v.variant->>'variantSku'))
  );

alter table public.product_variants enable trigger product_variants_require_review;

drop policy if exists "Sellers can assign CJ variants before fulfillment" on public.order_items;
create policy "Sellers can assign CJ variants before fulfillment"
on public.order_items for update to authenticated
using (
  exists (
    select 1 from public.orders o
    join public.vendor_product_sources s on s.product_id = order_items.product_id and s.owner_id = auth.uid() and s.provider = 'cjdropshipping'
    where o.id = order_items.order_id and o.seller_id = auth.uid()
      and o.payment_status in ('reported','confirmed') and o.status in ('payment_reported','paid','processing')
      and not exists (select 1 from public.supplier_order_fulfillments f where f.order_id = o.id and f.status in ('submitting','submitted'))
  )
)
with check (
  exists (
    select 1 from public.orders o
    join public.vendor_product_sources s on s.product_id = order_items.product_id and s.owner_id = auth.uid() and s.provider = 'cjdropshipping'
    join public.product_variants v on v.id = order_items.product_variant_id and v.product_id = order_items.product_id and v.is_active = true and v.external_variant_id is not null
    where o.id = order_items.order_id and o.seller_id = auth.uid()
      and o.payment_status in ('reported','confirmed') and o.status in ('payment_reported','paid','processing')
      and not exists (select 1 from public.supplier_order_fulfillments f where f.order_id = o.id and f.status in ('submitting','submitted'))
  )
);

grant update (product_variant_id, variant_snapshot, product_sku_snapshot) on public.order_items to authenticated;

create or replace function public.set_cj_order_item_variant(p_order_item_id uuid, p_product_variant_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, private, pg_temp
as $$
declare
  v_item public.order_items%rowtype;
  v_order public.orders%rowtype;
  v_variant public.product_variants%rowtype;
begin
  if auth.uid() is null then raise exception 'You must be signed in to update this CJ order option.'; end if;

  select oi.* into v_item from public.order_items oi where oi.id = p_order_item_id;
  if not found then raise exception 'The order item could not be found.'; end if;

  select o.* into v_order from public.orders o where o.id = v_item.order_id;
  if not found or v_order.seller_id <> auth.uid() then raise exception 'This order does not belong to your seller account.'; end if;

  if v_order.payment_status not in ('reported','confirmed') or v_order.status not in ('payment_reported','paid','processing') then
    raise exception 'The CJ option can only be assigned before the order is shipped or cancelled.';
  end if;

  if exists (select 1 from public.supplier_order_fulfillments f where f.order_id = v_order.id and f.status in ('submitting','submitted')) then
    raise exception 'A CJ order has already been submitted or is currently being submitted.';
  end if;

  if not exists (select 1 from public.vendor_product_sources s where s.product_id = v_item.product_id and s.owner_id = auth.uid() and s.provider = 'cjdropshipping') then
    raise exception 'This order item is not linked to your CJ supplier account.';
  end if;

  select v.* into v_variant from public.product_variants v
  where v.id = p_product_variant_id and v.product_id = v_item.product_id and v.is_active = true and v.external_variant_id is not null;
  if not found then raise exception 'Choose an active CJ variant belonging to this product.'; end if;

  update public.order_items
  set product_variant_id = v_variant.id,
      product_sku_snapshot = coalesce(v_variant.sku, product_sku_snapshot),
      variant_snapshot = jsonb_build_object('label', v_variant.variant_label, 'options', coalesce(v_variant.option_values, '{}'::jsonb))
  where id = v_item.id;

  return jsonb_build_object('success', true, 'variant_label', v_variant.variant_label, 'external_variant_id', v_variant.external_variant_id);
end;
$$;

grant execute on function public.set_cj_order_item_variant(uuid,uuid) to authenticated;
comment on function public.set_cj_order_item_variant(uuid,uuid) is 'Allows a seller to save the buyer-confirmed CJ variant on an unshipped order before CJ submission.';

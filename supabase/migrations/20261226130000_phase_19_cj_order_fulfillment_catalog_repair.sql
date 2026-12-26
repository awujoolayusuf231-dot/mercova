-- Phase 19: CJ Dropshipping order handoff, retry tracking and legacy catalogue repair.
-- CJ orders are created only after the Mercova seller confirms payment. CJ payment is never automated.

create table if not exists public.supplier_order_fulfillments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider = 'cjdropshipping'),
  from_country_code char(2) not null default 'CN',
  status text not null default 'pending' check (status in ('pending','submitting','submitted','failed')),
  cj_order_id text,
  cj_order_number text,
  cj_order_status text,
  logistic_name text,
  shipping_cost_usd numeric(14,2) check (shipping_cost_usd is null or shipping_cost_usd >= 0),
  shipping_eta text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_attempt_at timestamptz,
  submitted_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint supplier_order_fulfillments_order_provider_origin_unique
    unique (order_id, provider, from_country_code)
);

create index if not exists supplier_order_fulfillments_owner_created_idx
  on public.supplier_order_fulfillments(owner_id, created_at desc);
create index if not exists supplier_order_fulfillments_status_attempt_idx
  on public.supplier_order_fulfillments(status, last_attempt_at);

drop trigger if exists supplier_order_fulfillments_set_updated_at on public.supplier_order_fulfillments;
create trigger supplier_order_fulfillments_set_updated_at
before update on public.supplier_order_fulfillments
for each row execute function private.set_vendor_supplier_updated_at();

alter table public.supplier_order_fulfillments enable row level security;
drop policy if exists "Sellers and admins can view CJ fulfillment records" on public.supplier_order_fulfillments;
create policy "Sellers and admins can view CJ fulfillment records"
on public.supplier_order_fulfillments for select to authenticated
using (owner_id = (select auth.uid()) or (select private.is_admin()));

revoke all on public.supplier_order_fulfillments from anon, authenticated;
grant select on public.supplier_order_fulfillments to authenticated;
grant all on public.supplier_order_fulfillments to service_role;

comment on table public.supplier_order_fulfillments is
  'Idempotent CJ Dropshipping order handoff records. CJ orders are created after Mercova payment confirmation and remain unpaid until the seller pays in MyCJ.';

-- Preserve the CJ supplier gallery for older products that predate the mirrored-image flow.
alter table public.products
  add column if not exists external_gallery_urls jsonb not null default '[]'::jsonb;

do $
begin
  if not exists (
    select 1 from pg_constraint where conname = 'products_external_gallery_urls_array_check'
  ) then
    alter table public.products
      add constraint products_external_gallery_urls_array_check
      check (jsonb_typeof(external_gallery_urls) = 'array');
  end if;
end $;

with cj_galleries as (
  select
    p.id as product_id,
    jsonb_agg(to_jsonb(g.url) order by g.first_position) as image_urls
  from public.products p
  join public.vendor_product_sources s on s.product_id = p.id and s.provider = 'cjdropshipping'
  join public.vendor_supplier_catalogue_items c on c.id = s.catalogue_item_id
  cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(c.product_data->'productImageSet') = 'array'
      then c.product_data->'productImageSet' else '[]'::jsonb end
  ) with ordinality as raw_image(url, position)
  join lateral (
    select raw_image.url, min(raw_image.position) as first_position
  ) g on true
  where raw_image.url ~ '^https://([a-z0-9-]+\.)*cjdropshipping\.com/'
  group by p.id
)
update public.products p
set external_image_url = coalesce(g.image_urls->>0, p.external_image_url),
    external_gallery_urls = coalesce((
      select jsonb_agg(to_jsonb(image_url) order by position)
      from jsonb_array_elements_text(g.image_urls) with ordinality as gallery(image_url, position)
      where position > 1
    ), '[]'::jsonb),
    updated_at = now()
from cj_galleries g
where p.id = g.product_id
  and p.external_gallery_urls = '[]'::jsonb
  and not exists (select 1 from public.product_images pi where pi.product_id = p.id);

-- Repair previously imported CJ listings whose private supplier record has the full HTML description
-- but whose public Mercova product row was created without it.
with cj_descriptions as (
  select
    p.id as product_id,
    left(
      trim(regexp_replace(
        replace(replace(replace(
          regexp_replace(
            regexp_replace(coalesce(c.product_data->>'description',''), '<img[^>]*>', ' ', 'gi'),
            '<[^>]+>', ' ', 'g'
          ),
          '&nbsp;', ' '
        ), '&amp;', '&'), '&#39;', ''''),
        '[[:space:]]+', ' ', 'g'
      )),
      5000
    ) as plain_description
  from public.products p
  join public.vendor_product_sources s on s.product_id = p.id and s.provider = 'cjdropshipping'
  join public.vendor_supplier_catalogue_items c on c.id = s.catalogue_item_id
  where nullif(trim(coalesce(p.description,'')), '') is null
)
update public.products p
set description = d.plain_description,
    short_description = case
      when p.short_description is null
        or p.short_description = ''
        or p.short_description ilike 'Imported from CJdropshipping.%'
      then left(d.plain_description, 220)
      else p.short_description
    end,
    updated_at = now()
from cj_descriptions d
where p.id = d.product_id
  and d.plain_description <> '';

-- Backfill the public variant records for older CJ listings. This preserves existing published status
-- during the one-time repair; all future seller-driven variant edits still require moderation.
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
    coalesce(
      nullif(v.variant->>'variantKey',''),
      nullif(v.variant->>'variantNameEn',''),
      nullif(v.variant->>'variantSku',''),
      'Option ' || v.ordinality::text
    )
  ),
  null,
  null,
  nullif(v.variant->>'variantImage',''),
  true,
  (v.ordinality - 1)::integer
from public.vendor_product_sources s
join public.vendor_supplier_catalogue_items c on c.id = s.catalogue_item_id
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(s.variant_data) = 'array' then s.variant_data else '[]'::jsonb end
) with ordinality as v(variant, ordinality)
where s.provider = 'cjdropshipping'
  and (nullif(v.variant->>'vid','') is not null or nullif(v.variant->>'variantSku','') is not null)
  and not exists (
    select 1 from public.product_variants existing
    where existing.product_id = s.product_id
      and (
        (nullif(v.variant->>'vid','') is not null and existing.external_variant_id = v.variant->>'vid')
        or (nullif(v.variant->>'variantSku','') is not null and existing.sku = v.variant->>'variantSku')
      )
  );

alter table public.product_variants enable trigger product_variants_require_review;

comment on table public.supplier_order_fulfillments is
  'CJ order references and retry status for each Mercova seller order and shipping-origin country.';

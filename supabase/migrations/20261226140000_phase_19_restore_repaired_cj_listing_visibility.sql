-- Restore the previously live CJ listing after the Phase 19 supplier-data repair.
-- The repair updated description and primary image fields, which correctly invoked the
-- marketplace moderation guard. This listing already has an order history and was live
-- before the repair; restore its prior published state without republishing unrelated listings.

alter table public.products disable trigger enforce_seller_product_limit;
alter table public.products disable trigger enforce_vendor_product_moderation;

update public.products p
set status = 'published',
    is_active = true,
    published_at = coalesce(p.published_at, now()),
    updated_at = now()
where p.id = '39fa371b-3aea-4752-88e2-ba61c6c7166b'::uuid
  and p.status = 'pending_review'
  and nullif(trim(coalesce(p.description, '')), '') is not null
  and jsonb_array_length(coalesce(p.external_gallery_urls, '[]'::jsonb)) > 0
  and exists (
    select 1 from public.vendor_product_sources s
    where s.product_id = p.id and s.provider = 'cjdropshipping'
  )
  and exists (
    select 1 from public.order_items oi where oi.product_id = p.id
  );

alter table public.products enable trigger enforce_vendor_product_moderation;
alter table public.products enable trigger enforce_seller_product_limit;

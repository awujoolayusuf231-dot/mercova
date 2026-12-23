-- Phase 13: seller storefront image assets.
-- Public URLs are needed for seller branding; writes remain limited to the
-- authenticated owner folder and active vendor/supplier accounts.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'store-assets',
  'store-assets',
  true,
  8388608,
  array['image/png','image/jpeg','image/webp','image/avif','image/gif']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Store owners upload their own storefront images" on storage.objects;
create policy "Store owners upload their own storefront images"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'store-assets'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('vendor','supplier')
      and ur.status = 'active'
  )
);

-- Public buckets serve assets by public URL. This SELECT policy only permits
-- each seller to manage/list their own folder and does not grant global listing.
drop policy if exists "Store owners view their own storefront assets" on storage.objects;
create policy "Store owners view their own storefront assets"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'store-assets'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('vendor','supplier')
      and ur.status = 'active'
  )
);

drop policy if exists "Store owners delete their own storefront images" on storage.objects;
create policy "Store owners delete their own storefront images"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'store-assets'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('vendor','supplier')
      and ur.status = 'active'
  )
);

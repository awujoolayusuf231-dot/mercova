-- Mercova Phase 3: account roles, seller applications, product catalogue and image storage.
-- Applied to the connected Supabase project; kept here as the source-controlled migration.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  avatar_url text,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('customer', 'vendor', 'supplier', 'admin')),
  status text not null default 'active' check (status in ('pending', 'active', 'suspended', 'rejected')),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table public.role_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  requested_role text not null check (requested_role in ('vendor', 'supplier')),
  business_name text not null,
  business_description text,
  contact_phone text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  admin_note text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index role_applications_one_pending_per_role
  on public.role_applications(user_id, requested_role) where status = 'pending';

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  created_by uuid not null references public.profiles(id) on delete restrict,
  owner_role text not null check (owner_role in ('platform', 'vendor', 'supplier')),
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  slug text not null,
  sku text,
  short_description text,
  description text,
  price numeric(14,2) not null check (price >= 0),
  compare_at_price numeric(14,2) check (compare_at_price is null or compare_at_price >= price),
  currency char(3) not null default 'NGN',
  stock_quantity integer check (stock_quantity is null or stock_quantity >= 0),
  status text not null default 'draft' check (status in ('draft', 'pending_review', 'published', 'rejected', 'archived')),
  is_active boolean not null default true,
  rejection_reason text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, slug),
  unique (owner_id, sku)
);
create index products_public_catalogue_idx on public.products(status, is_active, category_id, created_at desc);
create index products_owner_idx on public.products(owner_id, created_at desc);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  storage_path text not null unique,
  alt_text text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index product_images_product_idx on public.product_images(product_id, sort_order);

create or replace function private.has_active_role(_role text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role = _role and ur.status = 'active'
  );
$$;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.has_active_role('admin'); $$;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, avatar_url)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'avatar_url', '')
  ) on conflict (id) do nothing;

  insert into public.user_roles (user_id, role, status)
  values (new.id, 'customer', 'active')
  on conflict (user_id, role) do nothing;
  return new;
end;
$$;

create or replace function private.set_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end; $$;

revoke all on function private.has_active_role(text) from public;
revoke all on function private.is_admin() from public;
revoke all on function private.handle_new_user() from public;
revoke all on function private.set_updated_at() from public;
grant execute on function private.has_active_role(text) to authenticated;
grant execute on function private.is_admin() to authenticated;

drop trigger if exists on_auth_user_created_mercova on auth.users;
create trigger on_auth_user_created_mercova after insert on auth.users
for each row execute function private.handle_new_user();

create trigger profiles_set_updated_at before update on public.profiles
for each row execute function private.set_updated_at();
create trigger role_applications_set_updated_at before update on public.role_applications
for each row execute function private.set_updated_at();
create trigger categories_set_updated_at before update on public.categories
for each row execute function private.set_updated_at();
create trigger products_set_updated_at before update on public.products
for each row execute function private.set_updated_at();

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.role_applications enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_images enable row level security;

create policy "Profiles readable by owner or admin" on public.profiles
for select to authenticated using (id = (select auth.uid()) or (select private.is_admin()));
create policy "Profiles update by owner" on public.profiles
for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Users read own roles or admin reads all" on public.user_roles
for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy "Admins manage roles" on public.user_roles
for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "Users read own applications or admins read all" on public.role_applications
for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy "Users submit role applications" on public.role_applications
for insert to authenticated with check (
  user_id = (select auth.uid()) and requested_role in ('vendor', 'supplier')
  and status = 'pending' and reviewed_by is null and reviewed_at is null
);
create policy "Admins review role applications" on public.role_applications
for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "Active categories are public" on public.categories
for select using (is_active = true or (select private.is_admin()));
create policy "Admins manage categories" on public.categories
for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "Published products are public; owners and admins see all" on public.products
for select using (
  (status = 'published' and is_active = true)
  or owner_id = (select auth.uid()) or (select private.is_admin())
);
create policy "Approved sellers and admins create products" on public.products
for insert to authenticated with check (
  created_by = (select auth.uid()) and owner_id = (select auth.uid())
  and (
    (owner_role = 'vendor' and (select private.has_active_role('vendor')))
    or (owner_role = 'supplier' and (select private.has_active_role('supplier')))
    or (owner_role = 'platform' and (select private.is_admin()))
  )
);
create policy "Owners and admins update products" on public.products
for update to authenticated using (
  (owner_id = (select auth.uid()) and (
    (owner_role = 'vendor' and (select private.has_active_role('vendor')))
    or (owner_role = 'supplier' and (select private.has_active_role('supplier')))
  )) or (select private.is_admin())
) with check (
  (owner_id = (select auth.uid()) and created_by = (select auth.uid()) and (
    (owner_role = 'vendor' and (select private.has_active_role('vendor')))
    or (owner_role = 'supplier' and (select private.has_active_role('supplier')))
  )) or (select private.is_admin())
);
create policy "Owners and admins delete draft products" on public.products
for delete to authenticated using (
  (owner_id = (select auth.uid()) and status = 'draft') or (select private.is_admin())
);

create policy "Product images readable with product access" on public.product_images
for select using (
  exists (select 1 from public.products p where p.id = product_id and (
    (p.status = 'published' and p.is_active = true)
    or p.owner_id = (select auth.uid()) or (select private.is_admin())
  ))
);
create policy "Product owners add images" on public.product_images
for insert to authenticated with check (
  exists (select 1 from public.products p where p.id = product_id
    and p.owner_id = (select auth.uid()) and (
      (p.owner_role = 'vendor' and (select private.has_active_role('vendor')))
      or (p.owner_role = 'supplier' and (select private.has_active_role('supplier')))
    ))
  or (select private.is_admin())
);
create policy "Product owners delete images" on public.product_images
for delete to authenticated using (
  exists (select 1 from public.products p where p.id = product_id
    and (p.owner_id = (select auth.uid()) or (select private.is_admin())))
);

insert into public.categories (name, slug, description, sort_order) values
  ('Fashion & Style', 'fashion-style', 'Clothing, footwear, bags and accessories.', 10),
  ('Home & Living', 'home-living', 'Furniture, decor, kitchen and everyday home essentials.', 20),
  ('Phones & Electronics', 'phones-electronics', 'Phones, computers, audio and electronic accessories.', 30),
  ('Beauty & Personal Care', 'beauty-personal-care', 'Beauty, skincare, grooming and personal care.', 40),
  ('Health & Wellness', 'health-wellness', 'Wellness and everyday health essentials.', 50),
  ('Sports & Outdoors', 'sports-outdoors', 'Sports, fitness, travel and outdoor products.', 60),
  ('Food & Groceries', 'food-groceries', 'Packaged food, pantry items and groceries.', 70),
  ('Office & Stationery', 'office-stationery', 'Office equipment, supplies and stationery.', 80),
  ('Automotive', 'automotive', 'Vehicle accessories, parts and maintenance products.', 90),
  ('Baby & Kids', 'baby-kids', 'Baby care, toys, clothing and children’s essentials.', 100)
on conflict (slug) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do nothing;

create policy "Product image uploads by approved sellers" on storage.objects
for insert to authenticated with check (
  bucket_id = 'product-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and ((select private.has_active_role('vendor'))
    or (select private.has_active_role('supplier'))
    or (select private.is_admin()))
);
create policy "Product image updates by owner" on storage.objects
for update to authenticated using (
  bucket_id = 'product-images'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin()))
) with check (
  bucket_id = 'product-images'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin()))
);
create policy "Product image deletes by owner" on storage.objects
for delete to authenticated using (
  bucket_id = 'product-images'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin()))
);

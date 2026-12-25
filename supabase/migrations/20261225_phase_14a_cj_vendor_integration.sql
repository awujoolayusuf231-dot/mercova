-- Phase 14A: vendor-owned CJdropshipping connections and private supplier catalogue.
-- Credentials are encrypted by the Edge Function and are never readable by browser clients.

create table if not exists public.vendor_supplier_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('cjdropshipping')),
  provider_account_id text,
  encrypted_api_key text not null,
  encrypted_access_token text not null,
  encrypted_refresh_token text not null,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_supplier_connections_owner_provider_unique unique (owner_id, provider)
);

create table if not exists public.vendor_supplier_catalogue_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('cjdropshipping')),
  external_product_id text not null,
  external_sku text,
  title text not null,
  image_url text,
  source_currency character(3) not null default 'USD',
  source_price numeric(14,4),
  variant_data jsonb not null default '[]'::jsonb,
  product_data jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_supplier_catalogue_items_source_price_nonnegative check (source_price is null or source_price >= 0),
  constraint vendor_supplier_catalogue_items_owner_provider_product_unique unique (owner_id, provider, external_product_id)
);

create index if not exists vendor_supplier_connections_owner_idx
  on public.vendor_supplier_connections(owner_id, provider);
create index if not exists vendor_supplier_catalogue_owner_imported_idx
  on public.vendor_supplier_catalogue_items(owner_id, imported_at desc);

create or replace function private.set_vendor_supplier_updated_at()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists vendor_supplier_connections_set_updated_at on public.vendor_supplier_connections;
create trigger vendor_supplier_connections_set_updated_at
before update on public.vendor_supplier_connections
for each row execute function private.set_vendor_supplier_updated_at();

drop trigger if exists vendor_supplier_catalogue_items_set_updated_at on public.vendor_supplier_catalogue_items;
create trigger vendor_supplier_catalogue_items_set_updated_at
before update on public.vendor_supplier_catalogue_items
for each row execute function private.set_vendor_supplier_updated_at();

alter table public.vendor_supplier_connections enable row level security;
alter table public.vendor_supplier_catalogue_items enable row level security;

drop policy if exists "Vendors can view their supplier connection status" on public.vendor_supplier_connections;
create policy "Vendors can view their supplier connection status"
on public.vendor_supplier_connections for select to authenticated
using (owner_id = (select auth.uid()));

drop policy if exists "Vendors can view their private supplier catalogue" on public.vendor_supplier_catalogue_items;
create policy "Vendors can view their private supplier catalogue"
on public.vendor_supplier_catalogue_items for select to authenticated
using (owner_id = (select auth.uid()));

revoke all on public.vendor_supplier_connections from anon, authenticated;
grant select (id, owner_id, provider, provider_account_id, connected_at, last_checked_at, created_at, updated_at)
  on public.vendor_supplier_connections to authenticated;
revoke all on public.vendor_supplier_catalogue_items from anon, authenticated;
grant select on public.vendor_supplier_catalogue_items to authenticated;

comment on table public.vendor_supplier_connections is
  'Per-vendor supplier credentials. All credential fields are AES-GCM encrypted by the mercova-cj-supplier Edge Function; browser roles have no read access.';
comment on table public.vendor_supplier_catalogue_items is
  'Private imported supplier product details and variant mapping, isolated by vendor. Not automatically published to the public Mercova catalogue.';

-- Phase 14B: publish CJ imports as vendor-owned Mercova drafts and support safe daily FX pricing.
alter table public.products
  add column if not exists external_image_url text;

create table if not exists public.vendor_product_sources (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references public.products(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('cjdropshipping')),
  catalogue_item_id uuid references public.vendor_supplier_catalogue_items(id) on delete set null,
  external_product_id text not null,
  source_price numeric(14,4) not null check (source_price >= 0),
  source_currency char(3) not null default 'USD',
  exchange_rate numeric(18,8) not null check (exchange_rate > 0),
  exchange_rate_updated_at timestamptz not null,
  margin_percent numeric(8,2) not null default 30 check (margin_percent >= 0 and margin_percent <= 1000),
  auto_update_price boolean not null default true,
  variant_data jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vendor_product_sources_owner_idx
  on public.vendor_product_sources(owner_id, created_at desc);

create table if not exists public.supplier_exchange_rates (
  base_currency char(3) not null,
  quote_currency char(3) not null,
  rate numeric(18,8) not null check (rate > 0),
  rate_date date not null,
  provider text not null,
  fetched_at timestamptz not null default now(),
  primary key (base_currency, quote_currency)
);

alter table public.vendor_product_sources enable row level security;
alter table public.supplier_exchange_rates enable row level security;

drop policy if exists "Vendors read own product source settings" on public.vendor_product_sources;
create policy "Vendors read own product source settings"
on public.vendor_product_sources for select to authenticated
using (owner_id = (select auth.uid()));

drop policy if exists "Vendors create own product source settings" on public.vendor_product_sources;
create policy "Vendors create own product source settings"
on public.vendor_product_sources for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.products p
    where p.id = product_id and p.owner_id = (select auth.uid())
  )
  and exists (
    select 1 from public.vendor_supplier_catalogue_items c
    where c.id = catalogue_item_id and c.owner_id = (select auth.uid())
  )
);

drop policy if exists "Vendors update own product source settings" on public.vendor_product_sources;
create policy "Vendors update own product source settings"
on public.vendor_product_sources for update to authenticated
using (owner_id = (select auth.uid()))
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.products p
    where p.id = product_id and p.owner_id = (select auth.uid())
  )
);

drop policy if exists "Vendors delete own product source settings" on public.vendor_product_sources;
create policy "Vendors delete own product source settings"
on public.vendor_product_sources for delete to authenticated
using (owner_id = (select auth.uid()));

revoke all on public.vendor_product_sources from anon, authenticated;
grant select, insert, update, delete on public.vendor_product_sources to authenticated;
revoke all on public.supplier_exchange_rates from anon, authenticated;

create or replace function private.set_vendor_product_source_updated_at()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists vendor_product_sources_set_updated_at on public.vendor_product_sources;
create trigger vendor_product_sources_set_updated_at
before update on public.vendor_product_sources
for each row execute function private.set_vendor_product_source_updated_at();

comment on table public.vendor_product_sources is
  'Private supplier cost, exchange-rate, margin and variant metadata for a vendor-owned Mercova product. Never exposed on public product queries.';
comment on table public.supplier_exchange_rates is
  'Server-maintained daily supplier currency reference rates. Browser roles cannot access this table directly.';

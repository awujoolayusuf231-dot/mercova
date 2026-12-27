-- Phase 24B: append-only seller financial ledger and scheduled CJ tracking polling.
-- Payment confirmation is seller/admin verified in Mercova; it is not proof of a Paystack settlement.

create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

create table if not exists public.seller_financial_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  order_number text not null,
  seller_id uuid not null references auth.users(id) on delete restrict,
  buyer_id uuid not null references auth.users(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  entry_type text not null check (entry_type in ('product_sale_confirmed','shipping_collected_confirmed')),
  amount numeric(14,2) not null check (amount >= 0),
  currency character(3) not null default 'NGN',
  source text not null default 'seller_payment_confirmation'
    check (source in ('seller_payment_confirmation','admin_payment_confirmation')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint seller_financial_ledger_order_type_unique unique (order_id, entry_type)
);

create index if not exists seller_financial_ledger_seller_created_idx
  on public.seller_financial_ledger_entries(seller_id, created_at desc);
create index if not exists seller_financial_ledger_order_idx
  on public.seller_financial_ledger_entries(order_id);

alter table public.seller_financial_ledger_entries enable row level security;
revoke all on public.seller_financial_ledger_entries from public, anon, authenticated, service_role;
grant select on public.seller_financial_ledger_entries to authenticated, service_role;

drop policy if exists "Sellers and admins read financial ledger entries" on public.seller_financial_ledger_entries;
create policy "Sellers and admins read financial ledger entries"
  on public.seller_financial_ledger_entries
  for select
  to authenticated
  using (seller_id = (select auth.uid()) or private.is_admin());

create or replace function private.prevent_financial_ledger_mutation()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  raise exception 'Financial ledger entries are immutable. Record a compensating entry instead.'
    using errcode = '55000';
end;
$$;

drop trigger if exists seller_financial_ledger_immutable on public.seller_financial_ledger_entries;
create trigger seller_financial_ledger_immutable
before update or delete on public.seller_financial_ledger_entries
for each row execute function private.prevent_financial_ledger_mutation();

create or replace function private.record_seller_payment_confirmation_ledger()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_source text;
begin
  if new.payment_status = 'confirmed'
     and old.payment_status is distinct from 'confirmed' then
    v_source := case
      when auth.uid() is not null and auth.uid() <> new.seller_id then 'admin_payment_confirmation'
      else 'seller_payment_confirmation'
    end;

    insert into public.seller_financial_ledger_entries (
      order_id, order_number, seller_id, buyer_id, actor_id,
      entry_type, amount, currency, source, metadata
    ) values (
      new.id, new.order_number, new.seller_id, new.buyer_id, auth.uid(),
      'product_sale_confirmed', new.subtotal, new.currency, v_source,
      jsonb_build_object('payment_method', new.payment_method, 'payment_reference', new.payment_reference,
        'confirmation_type', 'seller_or_admin_verified')
    ), (
      new.id, new.order_number, new.seller_id, new.buyer_id, auth.uid(),
      'shipping_collected_confirmed', new.shipping_total, new.currency, v_source,
      jsonb_build_object('confirmation_type', 'seller_or_admin_verified')
    )
    on conflict (order_id, entry_type) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_record_seller_financial_ledger on public.orders;
create trigger orders_record_seller_financial_ledger
after update of payment_status on public.orders
for each row execute function private.record_seller_payment_confirmation_ledger();

-- The scheduled job invokes the Edge Function only after the matching secret has been added to Vault.
-- The same secret must be configured as MERCOVA_CJ_TRACKING_CRON_SECRET in Edge Function secrets.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'project_url') then
    perform vault.create_secret('https://ejmzxdkqasqkrhiypviq.supabase.co', 'project_url');
  end if;
end;
$$;

create or replace function private.invoke_cj_tracking_cron()
returns void
language plpgsql
security definer
set search_path = ''
as $phase24b_cron$
declare
  v_project_url text;
  v_cron_secret text;
  v_api_key text;
begin
  select decrypted_secret into v_project_url
  from vault.decrypted_secrets where name = 'project_url' limit 1;
  select decrypted_secret into v_cron_secret
  from vault.decrypted_secrets where name = 'mercova_cj_tracking_cron_secret' limit 1;
  select decrypted_secret into v_api_key
  from vault.decrypted_secrets where name = 'mercova_supabase_secret_key' limit 1;

  if coalesce(v_project_url, '') = '' or coalesce(v_cron_secret, '') = '' or coalesce(v_api_key, '') = '' then
    raise warning 'Mercova CJ tracking cron is waiting for Vault secrets mercova_cj_tracking_cron_secret and mercova_supabase_secret_key.';
    return;
  end if;

  perform net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/mercova-cj-supplier',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', v_api_key,
      'x-mercova-cron-secret', v_cron_secret
    ),
    body := jsonb_build_object('action', 'sync_tracking_batch'),
    timeout_milliseconds := 120000
  );
end;
$phase24b_cron$;

revoke all on function private.invoke_cj_tracking_cron() from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'mercova-cj-tracking-sync';
  if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
  perform cron.schedule('mercova-cj-tracking-sync', '*/30 * * * *', 'select private.invoke_cj_tracking_cron();');
end;
$$;

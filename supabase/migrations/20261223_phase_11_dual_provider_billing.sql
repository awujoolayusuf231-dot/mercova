-- Mercova Phase 11: Paystack + Stripe recurring billing.
-- Payment secrets are only consumed by Supabase Edge Functions; no provider secret is stored here.

create table if not exists public.subscription_provider_prices (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.subscription_plans(id) on delete cascade,
  provider text not null check (provider in ('paystack','stripe')),
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  interval text not null default 'monthly' check (interval in ('monthly','yearly')),
  provider_plan_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(plan_id,provider,currency,interval)
);

create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  provider_price_id uuid not null references public.subscription_provider_prices(id),
  provider text not null check (provider in ('paystack','stripe')),
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'pending' check (status in ('pending','succeeded','failed','cancelled','refunded')),
  reference text not null,
  provider_checkout_id text,
  provider_transaction_id text,
  provider_subscription_id text,
  checkout_url text,
  paid_at timestamptz,
  period_start timestamptz,
  period_end timestamptz,
  failure_reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider,reference)
);
create index if not exists billing_payments_owner_created_idx
  on public.billing_payments(owner_id,created_at desc);
create index if not exists billing_payments_provider_checkout_idx
  on public.billing_payments(provider,provider_checkout_id);

create table if not exists public.billing_provider_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  provider text not null check (provider in ('paystack','stripe')),
  external_subscription_id text not null,
  external_customer_id text,
  provider_token text,
  status text not null default 'active',
  cancel_at_period_end boolean not null default false,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider,external_subscription_id),
  unique(owner_id,provider)
);

create table if not exists public.billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('paystack','stripe')),
  event_id text not null,
  event_type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  last_error text,
  unique(provider,event_id)
);

alter table public.subscription_provider_prices enable row level security;
alter table public.billing_payments enable row level security;
alter table public.billing_provider_subscriptions enable row level security;
alter table public.billing_webhook_events enable row level security;

drop policy if exists "Active provider prices are public" on public.subscription_provider_prices;
create policy "Active provider prices are public" on public.subscription_provider_prices
  for select using (is_active = true or public.is_mercova_admin());
drop policy if exists "Admins manage provider prices" on public.subscription_provider_prices;
create policy "Admins manage provider prices" on public.subscription_provider_prices
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Sellers read own billing payments" on public.billing_payments;
create policy "Sellers read own billing payments" on public.billing_payments
  for select to authenticated using (owner_id = (select auth.uid()) or public.is_mercova_admin());

-- Provider subscription credentials and webhook event payloads are backend-only.
drop policy if exists "No direct access to provider subscriptions" on public.billing_provider_subscriptions;
drop policy if exists "No direct access to billing webhook events" on public.billing_webhook_events;
revoke all on public.billing_provider_subscriptions from anon, authenticated;
revoke all on public.billing_webhook_events from anon, authenticated;
revoke insert, update, delete on public.billing_payments from anon, authenticated;
grant select on public.billing_payments to authenticated;
grant select on public.subscription_provider_prices to anon, authenticated;

drop trigger if exists subscription_provider_prices_set_updated_at on public.subscription_provider_prices;
create trigger subscription_provider_prices_set_updated_at before update on public.subscription_provider_prices
for each row execute function public.set_seller_commercial_updated_at();
drop trigger if exists billing_payments_set_updated_at on public.billing_payments;
create trigger billing_payments_set_updated_at before update on public.billing_payments
for each row execute function public.set_seller_commercial_updated_at();
drop trigger if exists billing_provider_subscriptions_set_updated_at on public.billing_provider_subscriptions;
create trigger billing_provider_subscriptions_set_updated_at before update on public.billing_provider_subscriptions
for each row execute function public.set_seller_commercial_updated_at();

-- Public product/store visibility remains available for a short payment-recovery grace period.
create or replace function public.has_active_seller_subscription(seller_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.seller_subscriptions ss
    join public.subscription_plans sp on sp.id = ss.plan_id
    left join public.billing_provider_subscriptions bps on bps.owner_id = ss.owner_id
    where ss.owner_id = seller_id
      and sp.is_active = true
      and (
        (ss.status = 'active' and (ss.current_period_end is null or ss.current_period_end > now()))
        or (ss.status = 'past_due' and bps.grace_period_end is not null and bps.grace_period_end > now())
      )
  );
$$;
revoke all on function public.has_active_seller_subscription(uuid) from public;
grant execute on function public.has_active_seller_subscription(uuid) to anon, authenticated;

-- No automatic paid plan assignment for users without a confirmed seller role.
-- Existing Freemium subscriptions are preserved; paid activations are webhook-only.

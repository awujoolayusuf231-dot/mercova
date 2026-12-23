alter table public.seller_subscriptions
  add column if not exists cancel_at_period_end boolean not null default false;

create index if not exists billing_provider_subscriptions_owner_status_idx
  on public.billing_provider_subscriptions(owner_id,status);
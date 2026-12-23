-- Mercova seller plan tiers, storefronts, and database-enforced listing limits.
-- Depends on the existing Mercova profiles, user_roles, role_applications, products,
-- categories, and private.is_admin()/private.has_active_role() foundation.

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug in ('freemium','start','business','enterprise')),
  name text not null,
  description text not null default '',
  monthly_price numeric(12,2),
  currency char(3) not null default 'NGN',
  max_products integer,
  features jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscription_plans_price_check check (monthly_price is null or monthly_price >= 0),
  constraint subscription_plans_limit_check check (max_products is null or max_products > 0)
);

insert into public.subscription_plans (slug,name,description,monthly_price,max_products,features,sort_order) values
('freemium','Freemium','Start selling on Mercova at no monthly cost.',0,5,'["Up to 5 active product listings","Independent seller storefront","Standard product review"]'::jsonb,0),
('start','Start','For sellers ready to grow beyond their first five listings.',null,25,'["Up to 25 active product listings","Independent seller storefront","Standard product review"]'::jsonb,1),
('business','Business','For established sellers managing a larger catalogue.',null,100,'["Up to 100 active product listings","Independent seller storefront","Eligible for homepage storefront featuring"]'::jsonb,2),
('enterprise','Enterprise','For high-volume sellers with a flexible catalogue requirement.',null,null,'["Unlimited active product listings","Independent seller storefront","Eligible for homepage storefront featuring","Enterprise plan support"]'::jsonb,3)
on conflict (slug) do nothing;

create table if not exists public.seller_subscriptions (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  status text not null default 'active' check (status in ('active','pending_payment','past_due','expired','cancelled')),
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  payment_provider text,
  payment_reference text,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.subscription_change_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  requested_plan_id uuid not null references public.subscription_plans(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  seller_note text,
  admin_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists subscription_change_requests_one_pending_per_owner
  on public.subscription_change_requests(owner_id) where status = 'pending';

create table if not exists public.seller_stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete cascade,
  store_name text not null check (length(trim(store_name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 80),
  description text not null default '',
  logo_url text,
  banner_url text,
  contact_phone text,
  status text not null default 'draft' check (status in ('draft','published','suspended')),
  is_featured boolean not null default false,
  featured_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists seller_stores_slug_lower_unique on public.seller_stores(lower(slug));
create index if not exists seller_stores_featured_idx on public.seller_stores(is_featured,featured_order) where status = 'published';

create or replace function private.has_active_seller_subscription(seller_id uuid)
returns boolean language sql stable security definer
set search_path = public, private, pg_temp
as $
  select exists (
    select 1 from public.seller_subscriptions ss
    join public.subscription_plans sp on sp.id = ss.plan_id
    where ss.owner_id = seller_id and ss.status = 'active' and sp.is_active = true
      and (ss.current_period_end is null or ss.current_period_end > now())
  );
$;
grant execute on function private.has_active_seller_subscription(uuid) to anon,authenticated;

alter table public.subscription_plans enable row level security;
alter table public.seller_subscriptions enable row level security;
alter table public.subscription_change_requests enable row level security;
alter table public.seller_stores enable row level security;

drop policy if exists "Active subscription plans are public" on public.subscription_plans;
create policy "Active subscription plans are public" on public.subscription_plans
  for select using (is_active = true or (select private.is_admin()));
drop policy if exists "Admins manage subscription plans" on public.subscription_plans;
create policy "Admins manage subscription plans" on public.subscription_plans
  for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Sellers read their own subscription" on public.seller_subscriptions;
create policy "Sellers read their own subscription" on public.seller_subscriptions
  for select using (owner_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Admins manage seller subscriptions" on public.seller_subscriptions;
create policy "Admins manage seller subscriptions" on public.seller_subscriptions
  for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Sellers read their own plan requests" on public.subscription_change_requests;
create policy "Sellers read their own plan requests" on public.subscription_change_requests
  for select using (owner_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Sellers request a plan change" on public.subscription_change_requests;
create policy "Sellers request a plan change" on public.subscription_change_requests
  for insert with check (
    owner_id = (select auth.uid()) and status = 'pending'
    and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('vendor','supplier') and ur.status = 'active')
    and exists (select 1 from public.subscription_plans sp where sp.id = requested_plan_id and sp.is_active = true and sp.slug <> 'freemium')
  );
drop policy if exists "Admins manage subscription change requests" on public.subscription_change_requests;
create policy "Admins manage subscription change requests" on public.subscription_change_requests
  for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Published seller stores are public" on public.seller_stores;
create policy "Published seller stores are public" on public.seller_stores
  for select using (
    (status = 'published' and private.has_active_seller_subscription(owner_id))
    or owner_id = (select auth.uid())
    or (select private.is_admin())
  );
drop policy if exists "Approved sellers create their store" on public.seller_stores;
create policy "Approved sellers create their store" on public.seller_stores
  for insert with check (
    owner_id = (select auth.uid())
    and ((select private.has_active_role('vendor')) or (select private.has_active_role('supplier')) or (select private.is_admin()))
  );
drop policy if exists "Store owners update their store" on public.seller_stores;
create policy "Store owners update their store" on public.seller_stores
  for update using (owner_id = (select auth.uid()) or (select private.is_admin()))
  with check (owner_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Admins manage seller stores" on public.seller_stores;
create policy "Admins manage seller stores" on public.seller_stores
  for all using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.assign_freemium_to_active_seller()
returns trigger language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare free_plan uuid;
begin
  if new.status = 'active' and new.role in ('vendor','supplier') then
    select id into free_plan from public.subscription_plans where slug = 'freemium' and is_active = true;
    if free_plan is not null then
      insert into public.seller_subscriptions(owner_id,plan_id,status,current_period_start,current_period_end)
      values(new.user_id,free_plan,'active',now(),null)
      on conflict(owner_id) do nothing;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists assign_freemium_to_active_seller on public.user_roles;
create trigger assign_freemium_to_active_seller after insert or update of status,role on public.user_roles
for each row execute function private.assign_freemium_to_active_seller();

create or replace function private.create_store_for_approved_seller()
returns trigger language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare base_slug text; generated_slug text;
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    base_slug := trim(both '-' from regexp_replace(lower(coalesce(new.business_name,'seller-store')),'[^a-z0-9]+','-','g'));
    if base_slug = '' then base_slug := 'seller-store'; end if;
    generated_slug := left(base_slug,60) || '-' || substr(replace(new.user_id::text,'-',''),1,8);
    insert into public.seller_stores(owner_id,store_name,slug,description,status)
    values(new.user_id,new.business_name,generated_slug,coalesce(new.business_description,''),'draft')
    on conflict(owner_id) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists create_store_for_approved_seller on public.role_applications;
create trigger create_store_for_approved_seller after insert or update of status on public.role_applications
for each row execute function private.create_store_for_approved_seller();

create or replace function private.guard_seller_store_admin_fields()
returns trigger language plpgsql security definer
set search_path = public, private, pg_temp
as $$
begin
  if auth.uid() = old.owner_id and not (select private.is_admin()) then
    if new.owner_id <> old.owner_id then raise exception 'A storefront owner cannot be changed.' using errcode = '42501'; end if;
    new.is_featured := old.is_featured;
    new.featured_order := old.featured_order;
    if old.status = 'suspended' then new.status := 'suspended';
    elsif new.status not in ('draft','published') then new.status := old.status;
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists guard_seller_store_admin_fields on public.seller_stores;
create trigger guard_seller_store_admin_fields before update on public.seller_stores
for each row execute function private.guard_seller_store_admin_fields();

create or replace function private.enforce_seller_product_limit()
returns trigger language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare plan_limit integer; used_slots integer; sub_status text; period_end timestamptz;
begin
  if new.owner_role = 'platform' or (select private.is_admin()) then return new; end if;
  if new.owner_role not in ('vendor','supplier') or new.status = 'archived' then return new; end if;
  if auth.uid() is not null and new.owner_id <> auth.uid() then
    raise exception 'You can only create listings for your own seller account.' using errcode = '42501';
  end if;
  if new.status = 'published' then
    raise exception 'Products must be approved by Mercova before publication.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text,0));
  select sp.max_products,ss.status,ss.current_period_end into plan_limit,sub_status,period_end
  from public.seller_subscriptions ss join public.subscription_plans sp on sp.id = ss.plan_id
  where ss.owner_id = new.owner_id and sp.is_active = true;
  if not found or sub_status <> 'active' or (period_end is not null and period_end <= now()) then
    raise exception 'Your seller subscription is not active. Open Plans & Billing to renew or upgrade.' using errcode = '23514';
  end if;
  if plan_limit is not null then
    select count(*)::integer into used_slots from public.products p
    where p.owner_id = new.owner_id and p.status <> 'archived' and p.id is distinct from new.id;
    if used_slots >= plan_limit then
      raise exception 'Your current plan allows up to % product listings. Archive an existing listing or upgrade your plan.',plan_limit using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists enforce_seller_product_limit on public.products;
create trigger enforce_seller_product_limit before insert or update of owner_id,owner_role,status on public.products
for each row execute function private.enforce_seller_product_limit();

create or replace function private.has_active_seller_subscription(seller_id uuid)
returns boolean language sql stable security definer
set search_path = public, private, pg_temp
as $$
  select exists (
    select 1 from public.seller_subscriptions ss
    join public.subscription_plans sp on sp.id = ss.plan_id
    where ss.owner_id = seller_id and ss.status = 'active' and sp.is_active = true
      and (ss.current_period_end is null or ss.current_period_end > now())
  );
$$;
grant execute on function private.has_active_seller_subscription(uuid) to anon,authenticated;

drop policy if exists "Published products are public; owners and admins see all" on public.products;
create policy "Published products are public; owners and admins see all" on public.products
  for select using (
    (status = 'published' and is_active = true and (owner_role = 'platform' or private.has_active_seller_subscription(owner_id)))
    or owner_id = (select auth.uid()) or (select private.is_admin())
  );

insert into public.seller_subscriptions(owner_id,plan_id,status,current_period_start,current_period_end)
select ur.user_id,sp.id,'active',now(),null
from public.user_roles ur join public.subscription_plans sp on sp.slug = 'freemium'
where ur.role in ('vendor','supplier') and ur.status = 'active'
on conflict(owner_id) do nothing;

insert into public.seller_stores(owner_id,store_name,slug,description,status)
select ur.user_id,
       coalesce(ra.business_name,nullif(trim(p.full_name),''),'Mercova Seller'),
       left(trim(both '-' from regexp_replace(lower(coalesce(ra.business_name,'seller')),'[^a-z0-9]+','-','g')),60)
          || '-' || substr(replace(ur.user_id::text,'-',''),1,8),
       coalesce(ra.business_description,''),
       'draft'
from public.user_roles ur
left join public.profiles p on p.id = ur.user_id
left join lateral (
  select business_name,business_description from public.role_applications
  where user_id = ur.user_id and status = 'approved'
  order by reviewed_at desc nulls last,created_at desc limit 1
) ra on true
where ur.role in ('vendor','supplier') and ur.status = 'active'
on conflict(owner_id) do nothing;

create or replace function public.set_seller_commercial_updated_at()
returns trigger language plpgsql set search_path = public,pg_temp
as $$ begin new.updated_at := now(); return new; end; $$;
drop trigger if exists subscription_plans_set_updated_at on public.subscription_plans;
create trigger subscription_plans_set_updated_at before update on public.subscription_plans
for each row execute function public.set_seller_commercial_updated_at();
drop trigger if exists seller_subscriptions_set_updated_at on public.seller_subscriptions;
create trigger seller_subscriptions_set_updated_at before update on public.seller_subscriptions
for each row execute function public.set_seller_commercial_updated_at();
drop trigger if exists seller_stores_set_updated_at on public.seller_stores;
create trigger seller_stores_set_updated_at before update on public.seller_stores
for each row execute function public.set_seller_commercial_updated_at();

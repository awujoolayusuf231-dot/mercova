-- Public boolean-only RLS helpers for anonymous marketplace reads.
-- Subscription and admin records remain private; only their boolean eligibility is exposed.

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
    where ss.owner_id = seller_id
      and ss.status = 'active'
      and sp.is_active = true
      and (ss.current_period_end is null or ss.current_period_end > now())
  );
$$;

create or replace function public.is_mercova_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role = 'admin'
      and ur.status = 'active'
  );
$$;

revoke all on function public.has_active_seller_subscription(uuid) from public;
revoke all on function public.is_mercova_admin() from public;
grant execute on function public.has_active_seller_subscription(uuid) to anon, authenticated;
grant execute on function public.is_mercova_admin() to anon, authenticated;

drop policy if exists "Published products are public; owners and admins see all" on public.products;
create policy "Published products are public; owners and admins see all" on public.products
  for select using (
    (
      status = 'published'
      and is_active = true
      and (
        owner_role = 'platform'
        or public.has_active_seller_subscription(owner_id)
      )
    )
    or owner_id = (select auth.uid())
    or public.is_mercova_admin()
  );

drop policy if exists "Published seller stores are public" on public.seller_stores;
create policy "Published seller stores are public" on public.seller_stores
  for select using (
    (status = 'published' and public.has_active_seller_subscription(owner_id))
    or owner_id = (select auth.uid())
    or public.is_mercova_admin()
  );

drop policy if exists "Active categories are public" on public.categories;
create policy "Active categories are public" on public.categories
  for select using (is_active = true or public.is_mercova_admin());

drop policy if exists "Admins manage categories" on public.categories;
create policy "Admins manage categories" on public.categories
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Product images readable with product access" on public.product_images;
create policy "Product images readable with product access" on public.product_images
  for select using (
    exists (
      select 1 from public.products p
      where p.id = product_images.product_id
        and (
          (p.status = 'published' and p.is_active = true)
          or p.owner_id = (select auth.uid())
          or public.is_mercova_admin()
        )
    )
  );

drop policy if exists "Profiles readable by owner or admin" on public.profiles;
create policy "Profiles readable by owner or admin" on public.profiles
  for select using (id = (select auth.uid()) or public.is_mercova_admin());

drop policy if exists "Users read own applications or admins read all" on public.role_applications;
create policy "Users read own applications or admins read all" on public.role_applications
  for select using (user_id = (select auth.uid()) or public.is_mercova_admin());

drop policy if exists "Admins manage seller stores" on public.seller_stores;
create policy "Admins manage seller stores" on public.seller_stores
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Sellers read their own subscription" on public.seller_subscriptions;
create policy "Sellers read their own subscription" on public.seller_subscriptions
  for select using (owner_id = (select auth.uid()) or public.is_mercova_admin());

drop policy if exists "Admins manage seller subscriptions" on public.seller_subscriptions;
create policy "Admins manage seller subscriptions" on public.seller_subscriptions
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Sellers read their own plan requests" on public.subscription_change_requests;
create policy "Sellers read their own plan requests" on public.subscription_change_requests
  for select using (owner_id = (select auth.uid()) or public.is_mercova_admin());

drop policy if exists "Admins manage subscription change requests" on public.subscription_change_requests;
create policy "Admins manage subscription change requests" on public.subscription_change_requests
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Active subscription plans are public" on public.subscription_plans;
create policy "Active subscription plans are public" on public.subscription_plans
  for select using (is_active = true or public.is_mercova_admin());

drop policy if exists "Admins manage subscription plans" on public.subscription_plans;
create policy "Admins manage subscription plans" on public.subscription_plans
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

drop policy if exists "Users read own roles or admin reads all" on public.user_roles;
create policy "Users read own roles or admin reads all" on public.user_roles
  for select using (user_id = (select auth.uid()) or public.is_mercova_admin());

drop policy if exists "Admins manage roles" on public.user_roles;
create policy "Admins manage roles" on public.user_roles
  for all using (public.is_mercova_admin()) with check (public.is_mercova_admin());

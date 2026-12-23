-- Move RLS boolean helpers out of the exposed public API schema.
grant usage on schema private to anon, authenticated;
grant execute on function private.is_admin() to anon, authenticated;
grant execute on function private.has_active_seller_subscription(uuid) to anon, authenticated;

create or replace function private.has_active_seller_subscription(seller_id uuid)
returns boolean language sql stable security definer
set search_path = public, private, pg_temp
as $$
  select exists (
    select 1
    from public.seller_subscriptions ss
    join public.subscription_plans sp on sp.id = ss.plan_id
    left join public.billing_provider_subscriptions bps on bps.owner_id = ss.owner_id
    where ss.owner_id = seller_id and sp.is_active = true
      and (
        (ss.status = 'active' and (ss.current_period_end is null or ss.current_period_end > now()))
        or (ss.status = 'past_due' and bps.grace_period_end is not null and bps.grace_period_end > now())
      )
  );
$$;

drop policy if exists "Published products are public; owners and admins see all" on public.products;
create policy "Published products are public; owners and admins see all" on public.products
for select using (
  (status = 'published' and is_active = true and (owner_role = 'platform' or private.has_active_seller_subscription(owner_id)))
  or owner_id = (select auth.uid()) or (select private.is_admin())
);
drop policy if exists "Published seller stores are public" on public.seller_stores;
create policy "Published seller stores are public" on public.seller_stores
for select using (
  (status = 'published' and private.has_active_seller_subscription(owner_id))
  or owner_id = (select auth.uid()) or (select private.is_admin())
);

drop policy if exists "Active categories are public" on public.categories;
create policy "Active categories are public" on public.categories for select using (is_active = true or (select private.is_admin()));
drop policy if exists "Admins manage categories" on public.categories;
create policy "Admins manage categories" on public.categories for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Product images readable with product access" on public.product_images;
create policy "Product images readable with product access" on public.product_images for select using (
  exists (select 1 from public.products p where p.id = product_images.product_id
    and ((p.status = 'published' and p.is_active = true) or p.owner_id = (select auth.uid()) or (select private.is_admin())))
);

drop policy if exists "Profiles readable by owner or admin" on public.profiles;
create policy "Profiles readable by owner or admin" on public.profiles for select using (id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Users read own applications or admins read all" on public.role_applications;
create policy "Users read own applications or admins read all" on public.role_applications for select using (user_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "Admins manage seller stores" on public.seller_stores;
create policy "Admins manage seller stores" on public.seller_stores for all using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists "Sellers read their own subscription" on public.seller_subscriptions;
create policy "Sellers read their own subscription" on public.seller_subscriptions for select using (owner_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Admins manage seller subscriptions" on public.seller_subscriptions;
create policy "Admins manage seller subscriptions" on public.seller_subscriptions for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Sellers read their own plan requests" on public.subscription_change_requests;
create policy "Sellers read their own plan requests" on public.subscription_change_requests for select using (owner_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Admins manage subscription change requests" on public.subscription_change_requests;
create policy "Admins manage subscription change requests" on public.subscription_change_requests for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Active subscription plans are public" on public.subscription_plans;
create policy "Active subscription plans are public" on public.subscription_plans for select using (is_active = true or (select private.is_admin()));
drop policy if exists "Admins manage subscription plans" on public.subscription_plans;
create policy "Admins manage subscription plans" on public.subscription_plans for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Active provider prices are public" on public.subscription_provider_prices;
create policy "Active provider prices are public" on public.subscription_provider_prices for select using (is_active = true or (select private.is_admin()));
drop policy if exists "Admins manage provider prices" on public.subscription_provider_prices;
create policy "Admins manage provider prices" on public.subscription_provider_prices for all using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists "Sellers read own billing payments" on public.billing_payments;
create policy "Sellers read own billing payments" on public.billing_payments for select to authenticated using (owner_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "Users read own roles or admin reads all" on public.user_roles;
create policy "Users read own roles or admin reads all" on public.user_roles for select using (user_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "Admins manage roles" on public.user_roles;
create policy "Admins manage roles" on public.user_roles for all using ((select private.is_admin())) with check ((select private.is_admin()));

revoke all on function public.has_active_seller_subscription(uuid) from public, anon, authenticated;
revoke all on function public.is_mercova_admin() from public, anon, authenticated;
drop function if exists public.has_active_seller_subscription(uuid);
drop function if exists public.is_mercova_admin();

-- Event triggers execute through PostgreSQL's event-trigger mechanism, not the REST API.
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

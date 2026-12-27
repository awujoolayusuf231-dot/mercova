-- Phase 23: let active sellers remove any product they own, including published listings.
-- Order items keep immutable product snapshots; their product_id FK is ON DELETE SET NULL.
-- Product images, variants and supplier-source rows are cleaned up by their existing CASCADE FKs.

drop policy if exists "Owners and admins delete draft products" on public.products;

create policy "Owners and admins delete own products"
on public.products
for delete
to authenticated
using (
  (
    owner_id = (select auth.uid())
    and (
      (owner_role = 'vendor' and (select private.has_active_role('vendor')))
      or (owner_role = 'supplier' and (select private.has_active_role('supplier')))
    )
  )
  or (select private.is_admin())
);

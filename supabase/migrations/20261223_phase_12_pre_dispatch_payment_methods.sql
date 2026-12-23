-- Phase 12 only supports payment methods settled before fulfilment.
-- Cash-on-delivery and cash-on-pickup require a delayed-collection workflow and are intentionally disabled.

alter table public.seller_payment_settings
  drop constraint if exists seller_payment_methods_valid;

alter table public.seller_payment_settings
  add constraint seller_payment_methods_valid check (
    cardinality(preferred_methods) > 0
    and preferred_methods <@ array['bank_transfer','other']::text[]
  );

alter table public.orders
  drop constraint if exists orders_payment_method_valid;

alter table public.orders
  add constraint orders_payment_method_valid check (
    payment_method is null or payment_method in ('bank_transfer','other')
  );

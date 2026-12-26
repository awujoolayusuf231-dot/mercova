-- Require the buyer's postcode for every checkout and remove seller-entered CJ quote requirements.
-- The seller configures included delivery or a flat nationwide delivery fee.
-- CJ calculates actual freight using the buyer's saved address at fulfilment time.
do $phase21$
declare
  v_definition text;
  v_old_address text := $old_address$     or length(trim(coalesce(p_shipping_address->>'country',''))) < 2 then$old_address$;
  v_new_address text := $new_address$     or length(trim(coalesce(p_shipping_address->>'country',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'postal_code',''))) < 2
     or length(trim(coalesce(p_shipping_address->>'postal_code',''))) > 20
     or (p_shipping_address->>'postal_code') !~ '^[A-Za-z0-9[:space:]-]+$' then$new_address$;
  v_old_shipping text := $old_shipping$    if coalesce(v_product.shipping_mode, 'seller_arranged') in ('included','separate') then
      if length(trim(coalesce(p_shipping_address->>'postal_code',''))) = 0
         or (p_shipping_address->>'postal_code') !~ '^[0-9[:space:][:punct:]]+$' then
        raise exception 'Enter a valid delivery postcode containing only numbers, symbols and spaces for CJ shipping.' using errcode = '22023';
      end if;
      if v_destination_code is null or upper(trim(coalesce(v_product.shipping_country_code,''))) <> v_destination_code then
        raise exception 'This CJ product is configured for a different delivery country. Choose a product that ships to your destination or contact the seller.' using errcode = '23514';
      end if;
      if v_product.shipping_quote_expires_at is null or v_product.shipping_quote_expires_at <= now() then
        raise exception 'The seller shipping quote for a product in your cart has expired. Ask the seller to refresh its CJ shipping quote before ordering.' using errcode = '23514';
      end if;
    end if;
$old_shipping$;
begin
  v_definition := pg_get_functiondef('public.create_marketplace_orders(uuid,jsonb,jsonb,text)'::regprocedure);
  if position(v_old_address in v_definition) = 0 then
    raise exception 'Could not find the checkout address validation clause to update.';
  end if;
  if position(v_old_shipping in v_definition) = 0 then
    raise exception 'Could not find the legacy seller-side CJ quote validation clause to remove.';
  end if;
  v_definition := replace(v_definition, v_old_address, v_new_address);
  v_definition := replace(v_definition, v_old_shipping, '');
  execute v_definition;
end
$phase21$;

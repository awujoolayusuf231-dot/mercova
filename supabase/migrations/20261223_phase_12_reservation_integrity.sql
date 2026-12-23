-- Prevent sellers from manually changing reserved inventory.
-- Only trusted SECURITY DEFINER order functions and the scheduler may adjust it.

create or replace function private.guard_product_reserved_stock()
returns trigger
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  if current_user not in ('postgres','service_role') then
    if tg_op = 'INSERT' and coalesce(new.reserved_quantity, 0) <> 0 then
      raise exception 'Reserved inventory is managed automatically by Mercova order processing.'
        using errcode = '42501';
    end if;

    if tg_op = 'UPDATE' and new.reserved_quantity is distinct from old.reserved_quantity then
      raise exception 'Reserved inventory cannot be edited directly. It is managed by Mercova order processing.'
        using errcode = '42501';
    end if;
  end if;

  if new.stock_quantity is null and coalesce(new.reserved_quantity, 0) > 0 then
    raise exception 'Stock tracking cannot be disabled while customer orders have reserved inventory. Resolve those orders first.'
      using errcode = '23514';
  end if;

  if new.stock_quantity is not null
     and new.stock_quantity < coalesce(new.reserved_quantity, 0) then
    raise exception 'Available stock cannot be lower than quantities already reserved for customer orders.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

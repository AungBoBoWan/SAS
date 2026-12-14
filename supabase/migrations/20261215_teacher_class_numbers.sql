-- Teachers may choose a class number when creating a class. Existing class
-- numbers remain unchanged, and teachers still cannot change management fields
-- on an existing class.
create or replace function public.guard_class_management_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    if tg_op = 'INSERT' then
      new.class_number := upper(coalesce(nullif(btrim(new.class_number), ''), 'CLS-' || substr(replace(new.id::text, '-', ''), 1, 8)));
      new.class_type := '';
      new.monthly_fee := 0;
      new.class_time := '';
      new.start_date := null;
      new.archived_at := null;
    elsif new.class_number is distinct from old.class_number
       or new.class_type is distinct from old.class_type
       or new.monthly_fee is distinct from old.monthly_fee
       or new.class_time is distinct from old.class_time
       or new.start_date is distinct from old.start_date
       or new.archived_at is distinct from old.archived_at then
      raise exception 'Only administrators can change class management fields.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

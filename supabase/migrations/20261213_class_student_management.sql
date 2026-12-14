-- Additive migration for Class & Student Management.
-- Existing class and attendance records remain in place.
alter table public.classes
  add column if not exists class_number text,
  add column if not exists class_type text not null default '',
  add column if not exists monthly_fee numeric(10,2) not null default 0 check (monthly_fee >= 0),
  add column if not exists fee_status text not null default 'unpaid' check (fee_status in ('paid','unpaid','partially_paid')),
  add column if not exists class_time text not null default '',
  add column if not exists start_date date,
  add column if not exists archived_at timestamptz;

update public.classes
set class_number = 'LEGACY-' || upper(substr(replace(id::text, '-', ''), 1, 8))
where class_number is null or btrim(class_number) = '';

alter table public.classes alter column class_number set not null;
create unique index if not exists classes_class_number_unique on public.classes (upper(class_number));

alter table public.students
  add column if not exists username text not null default '',
  add column if not exists age integer check (age is null or age between 1 and 120),
  add column if not exists test_result text not null default '',
  add column if not exists enrollment_date date not null default current_date,
  add column if not exists fee_status text not null default 'unpaid' check (fee_status in ('paid','unpaid','partially_paid')),
  add column if not exists amount_paid numeric(10,2) not null default 0 check (amount_paid >= 0),
  add column if not exists archived_at timestamptz;
create unique index if not exists students_username_unique on public.students (lower(username)) where btrim(username) <> '';

create table if not exists public.class_instructors (
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (class_id, teacher_id)
);

insert into public.class_instructors (class_id, teacher_id)
select id, teacher_id from public.classes
on conflict do nothing;

alter table public.class_instructors enable row level security;
drop policy if exists "class instructors readable by class teachers" on public.class_instructors;
create policy "class instructors readable by class teachers" on public.class_instructors for select to authenticated
  using (teacher_id = (select auth.uid()) or public.is_admin() or exists (
    select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid())
  ));
drop policy if exists "class instructors managed by class owner or admin" on public.class_instructors;
create policy "class instructors managed by class owner or admin" on public.class_instructors for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.class_instructors to authenticated;
grant all privileges on public.class_instructors to service_role;

-- Additional instructors receive the same classroom read/write access as the owner.
create or replace function public.can_access_class(target_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from public.classes c where c.id = target_class and c.teacher_id = (select auth.uid()))
    or exists (select 1 from public.class_instructors ci where ci.class_id = target_class and ci.teacher_id = (select auth.uid()));
$$;
drop policy if exists "class instructors readable by class teachers" on public.class_instructors;
create policy "class instructors readable by class teachers" on public.class_instructors for select to authenticated using (public.can_access_class(class_id));
create or replace function public.can_view_teacher(target_teacher uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select target_teacher = (select auth.uid()) or public.is_admin() or exists (
    select 1 from public.class_instructors mine
    join public.class_instructors theirs on theirs.class_id = mine.class_id
    where mine.teacher_id = (select auth.uid()) and theirs.teacher_id = target_teacher
  );
$$;
drop policy if exists "profiles readable by self and admin" on public.profiles;
drop policy if exists "profiles readable by self admin and class colleagues" on public.profiles;
create policy "profiles readable by self admin and class colleagues" on public.profiles for select to authenticated using (public.can_view_teacher(id));
drop policy if exists "teachers read own classes" on public.classes;
drop policy if exists "teachers create own classes" on public.classes;
drop policy if exists "teachers update own classes" on public.classes;
drop policy if exists "teachers delete own classes" on public.classes;
drop policy if exists "teachers read assigned classes" on public.classes;
drop policy if exists "teachers update assigned classes" on public.classes;
create policy "teachers read assigned classes" on public.classes for select to authenticated using (public.can_access_class(id));
create policy "teachers create own classes" on public.classes for insert to authenticated with check (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers update assigned classes" on public.classes for update to authenticated using (public.can_access_class(id)) with check (public.can_access_class(id));
create policy "teachers delete own classes" on public.classes for delete to authenticated using (teacher_id = (select auth.uid()) or public.is_admin());
drop policy if exists "teachers manage own students" on public.students;
drop policy if exists "teachers manage assigned class students" on public.students;
drop policy if exists "teachers read assigned class students" on public.students;
drop policy if exists "admins manage students" on public.students;
create policy "teachers read assigned class students" on public.students for select to authenticated using (public.can_access_class(class_id));
create policy "admins manage students" on public.students for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "teachers manage own attendance" on public.attendance;
create policy "teachers manage assigned class attendance" on public.attendance for all to authenticated using (public.can_access_class(class_id)) with check (public.can_access_class(class_id));

-- Keep the new management and payment controls admin-only at the database layer too.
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
drop trigger if exists guard_class_management_fields on public.classes;
create trigger guard_class_management_fields before insert or update on public.classes
for each row execute function public.guard_class_management_fields();

create or replace function public.guard_student_management_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    if tg_op = 'INSERT' then
      new.fee_status := 'unpaid';
      new.amount_paid := 0;
      new.archived_at := null;
    elsif new.fee_status is distinct from old.fee_status
       or new.amount_paid is distinct from old.amount_paid
       or new.archived_at is distinct from old.archived_at then
      raise exception 'Only administrators can change student fee or archive fields.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_student_management_fields on public.students;
create trigger guard_student_management_fields before insert or update on public.students
for each row execute function public.guard_student_management_fields();

-- Make PostgREST expose the newly created table and columns without waiting for cache expiry.
notify pgrst, 'reload schema';

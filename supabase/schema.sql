-- Run in the Supabase SQL editor. Auth users are created by the seed script or Supabase dashboard.
create extension if not exists pgcrypto;
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username = lower(username)),
  full_name text not null,
  role text not null default 'teacher' check (role in ('teacher','admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists active boolean not null default true;
create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  subject text not null default '',
  room text not null default '',
  created_at timestamptz not null default now(),
  unique(id, teacher_id)
);
create table public.students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  student_number text not null default '',
  created_at timestamptz not null default now(),
  foreign key (class_id, teacher_id) references public.classes(id, teacher_id) on delete cascade,
  unique(id, class_id, teacher_id)
);
create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  class_id uuid not null,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  attendance_date date not null,
  status text not null check (status in ('present','absent','late')),
  absence_reason text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (student_id, class_id, teacher_id) references public.students(id, class_id, teacher_id) on delete cascade,
  unique(student_id, class_id, attendance_date)
);
create index attendance_teacher_date_idx on public.attendance(teacher_id, attendance_date desc);
create index students_class_idx on public.students(class_id);
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;
alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.attendance enable row level security;
create policy "profiles readable by self and admin" on public.profiles for select to authenticated using (id = (select auth.uid()) or public.is_admin());
create policy "admins manage profiles" on public.profiles for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "teachers read own classes" on public.classes for select to authenticated using (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers create own classes" on public.classes for insert to authenticated with check (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers update own classes" on public.classes for update to authenticated using (teacher_id = (select auth.uid()) or public.is_admin()) with check (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers delete own classes" on public.classes for delete to authenticated using (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers manage own students" on public.students for all to authenticated using (teacher_id = (select auth.uid()) or public.is_admin()) with check (teacher_id = (select auth.uid()) or public.is_admin());
create policy "teachers manage own attendance" on public.attendance for all to authenticated using (teacher_id = (select auth.uid()) or public.is_admin()) with check (teacher_id = (select auth.uid()) or public.is_admin());
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.classes, public.students, public.attendance to authenticated;
-- The trusted seed script and Edge Functions use the server-side service role.
grant usage on schema public to service_role;
grant all privileges on public.profiles, public.classes, public.students, public.attendance to service_role;

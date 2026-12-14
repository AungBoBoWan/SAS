-- A private Storage bucket is created lazily by the data-backups Edge Function.
-- Restore runs as one transaction, so a failure rolls the data back completely.
create or replace function public.restore_sas_backup(snapshot jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if jsonb_typeof(snapshot->'profiles') <> 'array'
     or jsonb_typeof(snapshot->'classes') <> 'array'
     or jsonb_typeof(snapshot->'class_instructors') <> 'array'
     or jsonb_typeof(snapshot->'students') <> 'array'
     or jsonb_typeof(snapshot->'attendance') <> 'array' then
    raise exception 'Backup is missing required tables.' using errcode = '22023';
  end if;

  delete from public.attendance;
  delete from public.class_instructors;
  delete from public.students;
  delete from public.classes;

  insert into public.profiles select * from jsonb_populate_recordset(null::public.profiles, snapshot->'profiles')
  on conflict (id) do update set
    username = excluded.username, full_name = excluded.full_name, role = excluded.role,
    active = excluded.active;
  insert into public.classes select * from jsonb_populate_recordset(null::public.classes, snapshot->'classes');
  insert into public.class_instructors select * from jsonb_populate_recordset(null::public.class_instructors, snapshot->'class_instructors');
  insert into public.students select * from jsonb_populate_recordset(null::public.students, snapshot->'students');
  insert into public.attendance select * from jsonb_populate_recordset(null::public.attendance, snapshot->'attendance');
end;
$$;
revoke all on function public.restore_sas_backup(jsonb) from public, anon, authenticated;
grant execute on function public.restore_sas_backup(jsonb) to service_role;

-- Run once after enabling pg_cron and pg_net. Set BACKUP_CRON_TOKEN as a Supabase
-- Edge Function secret, then insert the same random value into Vault as below.
-- select vault.create_secret('REPLACE_WITH_RANDOM_TOKEN', 'sas_backup_cron_token');
-- select cron.schedule('sas-monthly-backup', '5 0 1 * *', $$
--   select net.http_post(
--     url := (select decrypted_secret from vault.decrypted_secrets where name = 'supabase_url') || '/functions/v1/data-backups',
--     headers := jsonb_build_object('Content-Type','application/json','x-backup-cron-token',(select decrypted_secret from vault.decrypted_secrets where name = 'sas_backup_cron_token')),
--     body := jsonb_build_object('action','create','month',to_char((now() at time zone 'UTC' - interval '1 month'),'YYYY-MM'),'scheduled',true)
--   );
-- $$);

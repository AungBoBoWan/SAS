# Classroom attendance

A React/Vite attendance manager backed by Supabase Auth and PostgreSQL. Row level security (RLS) limits teachers to their own records and allows administrators to manage school-wide records.

## Supabase setup

1. Create a Supabase project.
2. Open **SQL Editor** in the Supabase dashboard and run [`supabase/schema.sql`](supabase/schema.sql). This creates the tables, constraints, and RLS policies required by the app. For an existing installation, run the `alter table public.profiles add column if not exists active boolean not null default true;` statement from that file before deploying the teacher account controls.
3. Create a local `.env` file (it is ignored by Git) containing:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_KEY
   SUPABASE_SERVICE_ROLE_KEY=YOUR_PRIVATE_SERVICE_ROLE_OR_SECRET_KEY
   ```

   The publishable key is for the browser. Keep the service-role/secret key private; never put it in a `VITE_` variable, commit it, or share it in chat.

4. Seed teacher accounts and one admin. Set `INITIAL_TEACHERS` in your shell and run `npm run seed:teachers`. The seed script reads the project URL and private key from `.env`; it requires unique passwords of at least 12 characters and checks that the schema exists before creating accounts. Example for PowerShell:

   ```powershell
   $env:INITIAL_TEACHERS = '[{"username":"teacher1","password":"REPLACE_WITH_UNIQUE_12_PLUS_CHAR_PASSWORD","full_name":"Teacher One"},{"username":"teacher2","password":"REPLACE_WITH_ANOTHER_UNIQUE_PASSWORD","full_name":"Teacher Two"},{"username":"teacher3","password":"REPLACE_WITH_ANOTHER_UNIQUE_PASSWORD","full_name":"Teacher Three"},{"username":"teacher4","password":"REPLACE_WITH_ANOTHER_UNIQUE_PASSWORD","full_name":"Teacher Four"},{"username":"teacher5","password":"REPLACE_WITH_ANOTHER_UNIQUE_PASSWORD","full_name":"Teacher Five"},{"username":"schooladmin","password":"REPLACE_WITH_UNIQUE_ADMIN_PASSWORD","full_name":"School Admin","role":"admin"}]'
   npm run seed:teachers
   ```

   For Git Bash, use `export INITIAL_TEACHERS='[...]'` instead of PowerShell's `$env:...` syntax. Use a different, strong password for every account. Store and share teacher credentials privately.

5. Deploy the `admin-create-teacher`, `admin-set-teacher-active`, and `admin-delete-teacher` Edge Functions. The account controls let admins deactivate or reactivate teachers while keeping their data, or permanently delete an account and its related classes, students, and attendance history. Username sign-in uses the account email convention directly, so the `username-login` function is not required by the app. Use your Supabase account's CLI access token when prompted; it is separate from the service-role key.

   ```sh
   npx supabase login
   npx supabase functions deploy admin-create-teacher --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy admin-set-teacher-active --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy admin-delete-teacher --project-ref YOUR_PROJECT_REF
   ```

   The functions receive Supabase project environment variables from the Supabase runtime. Their privileged key stays server side.

6. Set up Data Management for an existing or new project. Run [`supabase/migrations/20261214_data_backups.sql`](supabase/migrations/20261214_data_backups.sql) in the SQL Editor, then deploy the backup function:

   ```sh
   npx supabase functions deploy data-backups --no-verify-jwt --project-ref YOUR_PROJECT_REF
   ```

   The function creates the `sas-private-backups` bucket as private. It uses the Supabase server-side service role to snapshot all profiles, classes, instructor assignments, students, and attendance, including status and absence reason. Browser calls require a valid administrator session; the scheduled request is checked against `BACKUP_CRON_TOKEN`. `--no-verify-jwt` lets the scheduled token request reach the function, where both request types are authenticated explicitly. Restore validates the SHA-256 checksum, makes a safety snapshot first, then replaces the school tables in one database transaction. The admin history provides an in-app data viewer and a confirmed delete action for individual backup files. The service role key is only read from Supabase's Edge Function environment.

7. Enable the reliable monthly schedule. In the Supabase Dashboard, enable the `pg_cron` and `pg_net` extensions. Set one long random token as an Edge Function secret (do not use the service role key):

   ```sh
   npx supabase secrets set BACKUP_CRON_TOKEN="YOUR_LONG_RANDOM_TOKEN" --project-ref YOUR_PROJECT_REF
   ```

   Add the project URL and the same random token to Supabase Vault using the SQL Editor (replace the example values):

   ```sql
   select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'supabase_url');
   select vault.create_secret('YOUR_LONG_RANDOM_TOKEN', 'sas_backup_cron_token');
   ```

   Then schedule the first day of each month at 00:05 UTC. The job backs up the previous month and marks its file as automatic, so retries do not create a duplicate for that month:

   ```sql
   select cron.schedule('sas-monthly-backup', '5 0 1 * *', $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'supabase_url') || '/functions/v1/data-backups',
       headers := jsonb_build_object('Content-Type','application/json','x-backup-cron-token',(select decrypted_secret from vault.decrypted_secrets where name = 'sas_backup_cron_token')),
       body := jsonb_build_object('action','create','month',to_char((now() at time zone 'UTC' - interval '1 month'),'YYYY-MM'))
     );
   $$);
   ```

   Run `select cron.unschedule('sas-monthly-backup');` before re-running the schedule statement if you need to replace the job. The schedule runs entirely in Supabase; no browser session or frontend timer is involved.


## Run locally

```sh
npm install
npm run dev
```

Open the local address printed by Vite (usually `http://localhost:5173`). The login and data features need the schema, accounts, and Edge Functions above.

## Back up school data locally

Run `npm run backup:data` to save a timestamped JSON snapshot of profiles, classes, instructor assignments, students, and attendance in the local `backups/` folder. When using `npm run dev`, Data Management saves a restorable JSON copy in this project's `backups/` folder and then asks which format to download to your device: Excel, JSON, or PSV. The private Supabase copy remains JSON so it can be validated and restored. If the app is hosted, it cannot write into your computer's project folder, but it still offers the selected-format download. The backup folder is ignored by Git. The script uses the service-role key from your local `.env`; keep the resulting backup private.

## Teacher and student ownership

Administrators create teacher accounts first, then assign each class to the teacher who teaches it. Students added to that class automatically belong to its assigned teacher. Teachers see only their own classes, students, and attendance. Administrators can review attendance for the whole school and filter the history by teacher, class, or date.

## Deploy to Vercel

Import the project into Vercel, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build environment variables, and deploy. The included `vercel.json` routes app URLs to React. Deploy Supabase Edge Functions separately. Never add `SUPABASE_SERVICE_ROLE_KEY` as a Vercel client/build `VITE_` variable.

## Security notes

- RLS applies teacher ownership checks to classes, students, and attendance. Composite foreign keys ensure students and attendance records belong to the same teacher and class.
- Attendance is unique per student, class, and date.
- Do not let users assign themselves the admin role. Provision accounts and role changes with a trusted admin process.
- The schema is for initial setup. Review it before applying to an existing database.

### Class and student management update

For an existing Supabase project, run supabase/migrations/20261213_class_student_management.sql in the Supabase SQL Editor after the original schema. Fresh installs can use the updated supabase/schema.sql. This adds class metadata, student profile fields, archive timestamps, and the class_instructors mapping table while preserving existing attendance rows.

Student Management now stores monthly fee status and amount paid on each student. Re-run the updated migration file on existing Supabase projects so these student columns are added.

### Teacher class number update

Teachers can enter a class number when creating a class. On existing projects, run `supabase/migrations/20261215_teacher_class_numbers.sql` in the SQL Editor so the database preserves the teacher-entered value. The update does not allow teachers to change class numbers on existing classes.

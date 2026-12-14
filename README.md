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


## Run locally

```sh
npm install
npm run dev
```

Open the local address printed by Vite (usually `http://localhost:5173`). The login and data features need the schema, accounts, and Edge Functions above.

## Back up school data locally

Run `npm run backup:data` to save a timestamped JSON snapshot of profiles, classes, instructor assignments, students, and attendance in the local `backups/` folder. The backup folder is ignored by Git. The script uses the service-role key from your local `.env`; keep the resulting backup private.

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

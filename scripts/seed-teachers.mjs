import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';

// Read simple KEY=value entries from .env without overriding shell values.
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
      process.env[match[1]] = value;
    }
  }
}

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your environment.');
const teachers = JSON.parse(process.env.INITIAL_TEACHERS || '[]');
if (!teachers.length) throw new Error('Set INITIAL_TEACHERS to a JSON array of {username,password,full_name,role?}.');
if (teachers.some(person => typeof person.password !== 'string' || person.password.length < 12)) throw new Error('Each account needs a unique password with at least 12 characters.');
if (new Set(teachers.map(person => person.password)).size !== teachers.length) throw new Error('Use a different password for every account.');
const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
const { error: schemaError } = await admin.from('profiles').select('id').limit(0);
if (schemaError) throw new Error('The Supabase schema is not ready. Run supabase/schema.sql in the project SQL Editor first.');
for (const person of teachers) {
  const username = person.username.trim().toLowerCase();
  const email = `${username}@accounts.classroom.invalid`;
  const { data: created, error } = await admin.auth.admin.createUser({ email, password: person.password, email_confirm: true });
  if (error) throw new Error(`Could not create ${username}: ${error.message}`);
  const { error: profileError } = await admin.from('profiles').insert({ id: created.user.id, username, full_name: person.full_name, role: person.role || 'teacher' });
  if (profileError) { await admin.auth.admin.deleteUser(created.user.id); throw new Error(`Could not create profile for ${username}: ${profileError.message}`); }
  console.log(`Created ${person.role || 'teacher'} account: ${username}`);
}

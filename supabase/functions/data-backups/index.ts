import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-backup-cron-token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const bucket = 'sas-private-backups';
const tables = ['profiles', 'classes', 'class_instructors', 'students', 'attendance'];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!, serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const body = await req.json().catch(() => ({}));
    const scheduled = Boolean(Deno.env.get('BACKUP_CRON_TOKEN') && req.headers.get('x-backup-cron-token') === Deno.env.get('BACKUP_CRON_TOKEN'));
    if (!scheduled) {
      const auth = req.headers.get('Authorization') || '';
      const token = auth.replace(/^Bearer\s+/i, '');
      if (!token || token === serviceKey) return json({ error: 'Sign in as an administrator.' }, 401);
      const { data: userData, error: authError } = await admin.auth.getUser(token);
      if (authError || !userData.user) return json({ error: 'Invalid session.' }, 401);
      const { data: profile } = await admin.from('profiles').select('role').eq('id', userData.user.id).single();
      if (profile?.role !== 'admin') return json({ error: 'Administrator access required.' }, 403);
    }
    const { error: bucketError } = await admin.storage.createBucket(bucket, { public: false, fileSizeLimit: 52428800, allowedMimeTypes: ['application/json'] });
    if (bucketError && !/already exists/i.test(bucketError.message)) throw bucketError;
    if (body.action === 'list') {
      const { data, error } = await admin.storage.from(bucket).list('', { limit: 1000 });
      if (error) throw error;
      const results = [];
      for (const yearFolder of data || []) {
        if (yearFolder.metadata) continue;
        const { data: months, error: monthError } = await admin.storage.from(bucket).list(yearFolder.name, { limit: 1000 });
        if (monthError) throw monthError;
        for (const monthFolder of months || []) {
          if (monthFolder.metadata) continue;
          const prefix = `${yearFolder.name}/${monthFolder.name}`;
          const { data: files, error: fileError } = await admin.storage.from(bucket).list(prefix, { limit: 1000 });
          if (fileError) throw fileError;
          for (const file of files || []) if (file.name.endsWith('.json')) results.push({ path: `${prefix}/${file.name}`, name: file.name, size: file.metadata?.size || 0, created_at: file.created_at, updated_at: file.updated_at });
        }
      }
      return json({ backups: results.sort((a, b) => b.path.localeCompare(a.path)) });
    }
    if (body.action === 'download') {
      const path = safePath(body.path);
      const filename = path.split('/').pop()!;
      const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 60, { download: filename });
      if (error) throw error;
      return json({ url: data.signedUrl });
    }
    if (body.action === 'read') {
      const path = safePath(body.path);
      const filename = path.split('/').pop()!;
      const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 60, { download: filename });
      if (error) throw error;
      return json({ url: data.signedUrl });
    }
    if (body.action === 'delete') {
      const path = safePath(body.path);
      const { error } = await admin.storage.from(bucket).remove([path]);
      if (error) throw error;
      return json({ status: 'deleted', path });
    }
    if (body.action === 'create') {
      const month = String(body.month || '').match(/^\d{4}-\d{2}$/)?.[0];
      if (!month) return json({ error: 'Choose a valid month and year.' }, 400);
      const [year, mm] = month.split('-');
      const path = await createSnapshot(admin, year, mm, scheduled);
      return json({ path, status: 'completed' });
    }
    if (body.action === 'restore') {
      const path = safePath(body.path);
      const { data: file, error } = await admin.storage.from(bucket).download(path);
      if (error) throw error;
      const raw = await file.text();
      const snapshot = JSON.parse(raw);
      await validateSnapshot(snapshot);
      const preRestorePath = await createSnapshot(admin, new Date().toISOString().slice(0, 4), new Date().toISOString().slice(5, 7), false, 'pre-restore');
      const { error: restoreError } = await admin.rpc('restore_sas_backup', { snapshot: snapshot.tables });
      if (restoreError) throw restoreError;
      return json({ status: 'restored', safety_backup: preRestorePath });
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (error) {
    console.error('data-backups:', error);
    return json({ error: error instanceof Error ? error.message : 'Backup operation failed.' }, 500);
  }
});

function safePath(input: unknown) {
  if (typeof input !== 'string' || !/^\d{4}\/\d{2}\/[a-z0-9-]+\.json$/i.test(input)) throw new Error('Invalid backup path.');
  return input;
}
async function createSnapshot(client: ReturnType<typeof createClient>, year: string, month: string, dedupe = false, suffix = '') {
  const folder = `${year}/${month}`;
  const { data: existing, error: listError } = await client.storage.from(bucket).list(folder, { limit: 1000 });
  if (listError) throw listError;
  if (dedupe && existing?.some(file => file.name.startsWith(`sas-backup-${year}-${month}-`) && file.name.endsWith('-automatic.json'))) return `${folder}/${existing.find(file => file.name.startsWith(`sas-backup-${year}-${month}-`) && file.name.endsWith('-automatic.json'))!.name}`;
  const snapshot: Record<string, unknown> = { format: 'sas-data-backup', version: 1, period: `${year}-${month}`, created_at: new Date().toISOString(), tables: {} };
  const content = snapshot.tables as Record<string, unknown[]>;
  for (const table of tables) {
    const rows: unknown[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await client.from(table).select('*').range(offset, offset + 999);
      if (error) throw new Error(`Could not back up ${table}: ${error.message}`);
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    content[table] = rows;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  snapshot.sha256 = await sha256(bytes);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = dedupe ? `sas-backup-${year}-${month}-automatic.json` : `sas-backup-${year}-${month}-${stamp}${suffix ? `-${suffix}` : ''}.json`;
  const path = `${folder}/${filename}`;
  const { error } = await client.storage.from(bucket).upload(path, JSON.stringify(snapshot, null, 2), { contentType: 'application/json', upsert: false });
  if (error) {
    if (dedupe && /already exists/i.test(error.message)) return path;
    throw error;
  }
  return path;
}
async function validateSnapshot(snapshot: any) {
  if (!snapshot || snapshot.format !== 'sas-data-backup' || snapshot.version !== 1 || !snapshot.tables || !snapshot.sha256) throw new Error('Backup format is invalid.');
  for (const table of tables) if (!Array.isArray(snapshot.tables[table])) throw new Error(`Backup is missing ${table}.`);
  const expected = snapshot.sha256;
  const copy = { ...snapshot }; delete copy.sha256;
  if (await sha256(new TextEncoder().encode(JSON.stringify(copy))) !== expected) throw new Error('Backup integrity check failed.');
  for (const row of snapshot.tables.attendance) if (!['present', 'absent', 'late'].includes(row.status)) throw new Error('Backup contains an invalid attendance status.');
}
async function sha256(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
}

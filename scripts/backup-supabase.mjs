import { createClient } from '@supabase/supabase-js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envText = await readFile(path.join(projectRoot, '.env'), 'utf8');
const env = Object.fromEntries(envText.split(/\r?\n/).flatMap(line => {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (!match) return [];
  const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
  return [[match[1], value]];
}));

const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error('Add SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY to your local .env file.');
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const tables = ['profiles', 'classes', 'class_instructors', 'students', 'attendance'];
const snapshot = {
  format: 'sas-data-backup',
  version: 1,
  created_at: new Date().toISOString(),
  tables: {}
};

for (const table of tables) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from(table).select('*').range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Could not back up ${table}: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  snapshot.tables[table] = rows;
  process.stdout.write(`${table}: ${rows.length} rows\n`);
}

const backupDir = path.join(projectRoot, 'backups');
await mkdir(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outputPath = path.join(backupDir, `sas-backup-${stamp}.json`);
await writeFile(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`Backup saved locally: ${path.relative(projectRoot, outputPath)}\n`);

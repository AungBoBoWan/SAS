import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const backupTables = ['profiles', 'classes', 'class_instructors', 'students', 'attendance'];

function localBackupPlugin() {
  return {
    name: 'sas-local-backup',
    configureServer(server) {
      server.middlewares.use('/__sas_local_backup', (req, res) => {
        const respond = (status, payload) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        if (req.method !== 'POST') return respond(405, { error: 'POST required.' });
        const origin = req.headers.origin;
        let originHost = '';
        try { originHost = new URL(origin || '').hostname; } catch { return respond(403, { error: 'Local browser origin required.' }); }
        if (!['localhost', '127.0.0.1', '::1'].includes(originHost)) return respond(403, { error: 'Only local browser requests are allowed.' });
        const remote = req.socket.remoteAddress || '';
        if (!(remote === '::1' || remote === '127.0.0.1' || remote.startsWith('::ffff:127.'))) return respond(403, { error: 'Only local connections are allowed.' });

        const chunks = [];
        let size = 0;
        req.on('data', chunk => {
          size += chunk.length;
          if (size > 50 * 1024 * 1024) {
            respond(413, { error: 'Backup is larger than the local 50 MB limit.' });
            req.destroy();
          } else chunks.push(chunk);
        });
        req.on('end', async () => {
          if (res.writableEnded) return;
          try {
            const { format, content, period, created_at: createdAt, sha256 } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!['json', 'xlsx', 'psv'].includes(format) || typeof content !== 'string' || !/^\d{4}-\d{2}$/.test(period || '')) throw new Error('Backup file details are invalid.');
            const stamp = new Date(createdAt || Date.now()).toISOString().replace(/[:.]/g, '-');
            const filename = `sas-backup-${period}-${stamp}.${format}`;
            let fileContents;
            if (format === 'json') {
              const snapshot = JSON.parse(content);
              if (snapshot.format !== 'sas-data-backup' || snapshot.version !== 1 || !snapshot.tables) throw new Error('Backup structure is invalid.');
              for (const table of backupTables) if (!Array.isArray(snapshot.tables[table])) throw new Error(`Backup is missing ${table}.`);
              const expected = snapshot.sha256;
              const copy = { ...snapshot };
              delete copy.sha256;
              const actual = createHash('sha256').update(JSON.stringify(copy)).digest('hex');
              if (!expected || expected !== sha256 || actual !== expected) throw new Error('Backup integrity check failed.');
              fileContents = `${JSON.stringify(snapshot, null, 2)}\n`;
            } else {
              fileContents = format === 'xlsx' ? Buffer.from(content, 'base64') : content;
            }
            const backupDir = path.resolve(projectRoot, 'backups');
            const outputPath = path.resolve(backupDir, filename);
            if (!outputPath.startsWith(`${backupDir}${path.sep}`)) throw new Error('Invalid backup filename.');
            await mkdir(backupDir, { recursive: true });
            await writeFile(outputPath, fileContents, { flag: 'wx' });
            respond(200, { status: 'saved', filename, path: `backups/${filename}` });
          } catch (error) {
            respond(400, { error: error instanceof Error ? error.message : 'Could not save local backup.' });
          }
        });
      });
    }
  };
}

export default defineConfig({ plugins: [react(), localBackupPlugin()] });

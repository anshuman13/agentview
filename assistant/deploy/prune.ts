// Deletes the dated backups in the folder given that keepBackups would not keep (backup.sh --local runs it).
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { BACKUP_NAME, keepBackups } from '../../shared/workspace/backups.js';

const dir = process.argv[2];
if (!dir) throw new Error('usage: bun prune.ts <backups dir>');
const files = readdirSync(dir)
  .filter((name) => BACKUP_NAME.test(name))
  .map((name) => ({ name, size: 0, mtime: statSync(join(dir, name)).mtimeMs }));
const keep = new Set(keepBackups(files, Date.now()));
for (const f of files) if (!keep.has(f)) unlinkSync(join(dir, f.name));

// Writes a day of the hub's backup to a new folder: bun scripts/restore-backup.ts <day|latest> <folder>
// Run it on the Mac that keeps the backup (`hubBackup` in its settings). See docs/assistant.md, Restore.
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupDays, restoreDay } from '../server/src/integrations/hubBackup';

const [day, out] = process.argv.slice(2);
if (!(day && out)) throw new Error(`usage: restore-backup.ts <day|latest> <folder>; days: ${backupDays().join(' ')}`);
if (existsSync(out)) throw new Error(`${out} exists`);
const from = day === 'latest' ? (backupDays().at(-1) ?? '') : day;
console.log(`${restoreDay(path.join(os.homedir(), '.agentview/hub-backup'), from, out)} files of ${from} in ${out}`);

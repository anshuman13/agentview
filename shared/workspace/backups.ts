export type BackupFile = { name: string; size: number; mtime: number };

export const BACKUP_NAME = /^(assistant-\d{4}-\d\d-\d\d\.db|(?:travel|state|transcripts)-\d{4}-\d\d-\d\d\.tgz)$/;

// The mini's backups this Mac lacks or holds an older copy of.
export const toPull = (remote: BackupFile[], local: BackupFile[]) => {
  const have = new Map(local.map((f) => [f.name, f]));
  return remote.filter((f) => {
    const mine = have.get(f.name);
    return BACKUP_NAME.test(f.name) && !(mine && mine.size === f.size && mine.mtime >= f.mtime);
  });
};

const DAY = 86_400_000;

const isoWeek = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * DAY);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return `${thursday.getUTCFullYear()}-${Math.floor((thursday.getTime() - jan1) / (7 * DAY)) + 1}`;
};

// Every copy from the last 3 days, plus the newest copy of each kind per ISO week for 8 weeks.
export const keepBackups = (files: BackupFile[], now: number) => {
  const newest = new Map<string, BackupFile>();
  for (const f of files) {
    const m = f.name.match(/^(\w+)-(\d{4}-\d\d-\d\d)\./);
    if (!m || now - f.mtime > 56 * DAY) continue;
    const key = `${m[1]}:${isoWeek(m[2])}`;
    const prev = newest.get(key);
    if (!prev || f.name > prev.name) newest.set(key, f);
  }
  const weekly = new Set(newest.values());
  return files.filter((f) => now - f.mtime <= 3 * DAY || weekly.has(f));
};

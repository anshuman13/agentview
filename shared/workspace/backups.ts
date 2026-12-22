export type BackupFile = { name: string; size: number; mtime: number };

export const BACKUP_NAME = /^(assistant-\d{4}-\d\d-\d\d\.db|(?:travel|state|transcripts)-\d{4}-\d\d-\d\d\.tgz)$/;

// A copy's time is set through a Date, which drops the fraction of a millisecond the hub's file has.
const SAME_TIME = 2;

export const toPull = (remote: BackupFile[], local: BackupFile[]) => {
  const have = new Map(local.map((f) => [f.name, f]));
  return remote.filter((f) => {
    const mine = have.get(f.name);
    return BACKUP_NAME.test(f.name) && !(mine && mine.size === f.size && mine.mtime > f.mtime - SAME_TIME);
  });
};

const DAY = 86_400_000;

const isoWeek = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * DAY);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return `${thursday.getUTCFullYear()}-${Math.floor((thursday.getTime() - jan1) / (7 * DAY)) + 1}`;
};

// Every copy from the last 3 days, the newest copy of each kind per ISO week for 8 weeks, and the newest copy of each
// kind however old, so a backup job that stopped never leaves this Mac with none.
export const keepBackups = (files: BackupFile[], now: number) => {
  const newest = new Map<string, BackupFile>();
  const latest = new Map<string, BackupFile>();
  const later = (map: Map<string, BackupFile>, key: string, f: BackupFile) => {
    const prev = map.get(key);
    if (!prev || f.name > prev.name) map.set(key, f);
  };
  for (const f of files) {
    const m = f.name.match(/^(\w+)-(\d{4}-\d\d-\d\d)\./);
    if (!m) continue;
    later(latest, m[1], f);
    if (now - f.mtime <= 56 * DAY) later(newest, `${m[1]}:${isoWeek(m[2])}`, f);
  }
  const kept = new Set([...newest.values(), ...latest.values()]);
  return files.filter((f) => now - f.mtime <= 3 * DAY || kept.has(f));
};

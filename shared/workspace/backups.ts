// A file of the hub Mac as its backup lists it. path starts with the group it belongs to: state/, home/ or databases/.
export type HubFile = { path: string; size: number; mtime: number };

// One day's backup: every file with the sha256 of each of its parts, which are stored once however many days use them.
export type Snapshot = { at: number; files: (HubFile & { parts: string[] })[] };

const DAY = 86_400_000;
const KEEP_DAYS = 56;

// The days to delete: older than 8 weeks, but never the newest, so a stopped backup job does not empty the folder.
export const oldDays = (days: string[], now: number) =>
  [...days]
    .sort()
    .slice(0, -1)
    .filter((d) => now - Date.parse(`${d}T00:00:00Z`) > KEEP_DAYS * DAY);

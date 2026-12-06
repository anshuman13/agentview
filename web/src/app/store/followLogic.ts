export const FOLLOW_KEY = 'agentview.follow';

// Files a turn writes that are not worth showing: logs, databases, locks and temp files.
const NOISE = /\.(log|db|sqlite3?|db-journal|db-wal|db-shm|sqlite-journal|lock|pid|tmp|swp|pyc)$|(^|\/)\.DS_Store$/;

type FollowUi = { follow: boolean; openFile: string | null; followed?: string | null; changed?: string[] };

// What a changed file does to the editor. Only the shown chat's own edit tools count: other writes in the folder (a
// shell command, another chat, test screenshots) never move it. The first edited file of a turn takes the editor; the
// editor then stays there, and later files are listed in `changed` until the user opens them.
export function followChange<U extends FollowUi>(ui: U, source: 'tool' | 'watcher', path: string): U {
  if (!ui.follow || source !== 'tool' || NOISE.test(path) || path === ui.openFile) return ui;
  if (!ui.followed) return { ...ui, openFile: path, openLine: null, openFrom: null, followed: path };
  const changed = ui.changed ?? [];
  return changed.includes(path) ? ui : { ...ui, changed: [...changed, path] };
}

// Opens the oldest waiting file and takes it off the list.
export function nextChanged<U extends FollowUi>(ui: U): U {
  const [path, ...changed] = ui.changed ?? [];
  return path ? { ...ui, openFile: path, openLine: null, openFrom: null, followed: path, changed } : ui;
}

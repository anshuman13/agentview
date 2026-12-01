export const FOLLOW_KEY = 'agentview.follow';

// Files a turn writes that are not worth showing: logs, databases, locks and temp files.
const NOISE = /\.(log|db|sqlite3?|db-journal|db-wal|db-shm|sqlite-journal|lock|pid|tmp|swp|pyc)$|(^|\/)\.DS_Store$/;

// Whether a changed file takes the editor: Claude's edit tools always, other writes in the folder only while the
// shown chat's turn runs (shell commands such as a render), so the user's own saves and checkouts never move it.
export const followsChange = (source: 'tool' | 'watcher', path: string, running: boolean) =>
  !NOISE.test(path) && (source === 'tool' || running);

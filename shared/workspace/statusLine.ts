// The Codex status line under the Home title (Android codex/overview/StatusFact.kt): new tasks, running chats, then
// the sync fact (the error, else the paused reason, else the sync time), skipping zeros and empty facts.
export type StatusInput = { newTasks: number; running: number; synced: string; paused: string; error: string };
export type StatusFact = { kind: 'tasks' | 'chats' | 'sync'; text: string };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function statusFacts(s: StatusInput): StatusFact[] {
  const facts: StatusFact[] = [];
  if (s.newTasks > 0) facts.push({ kind: 'tasks', text: count(s.newTasks, 'new task', 'new tasks') });
  if (s.running > 0) facts.push({ kind: 'chats', text: count(s.running, 'chat running', 'chats running') });
  const sync = s.error ? `Sync failed: ${s.error}` : s.paused || (s.synced ? `Synced ${s.synced}` : '');
  if (sync) facts.push({ kind: 'sync', text: sync });
  return facts;
}

import { useEffect } from 'react';
import type { GitStatus } from '../../../../shared/protocol';
import { useCodeDir, useStore } from '../../app/store';
import { createStore } from '../../ui/hooks/createStore';
import { fetchGitStatus } from '../fileApi';

export const git = createStore<{ status: GitStatus | null; error: string }>({ status: null, error: '' });
export const useGit = () => git.use();

let seq = 0;
export async function refresh() {
  const n = ++seq;
  try {
    const r = await fetchGitStatus();
    const d = await r.json().catch(() => null);
    if (n !== seq) return;
    const next =
      r.ok && d ? { status: d, error: '' } : { status: null, error: d?.error ?? `Request failed (${r.status})` };
    // The same status again re-renders nothing.
    if (JSON.stringify(next) !== JSON.stringify(git.get())) git.set(next);
  } catch (err) {
    // A request that never answered must not leave another chat's files on screen.
    if (n === seq) git.set({ status: null, error: (err as Error).message || 'Request failed' });
  }
}

export function ChangesBadge() {
  const n = useGit().status?.files.length ?? 0;
  const id = useStore((s) => s.session.id);
  const recent = useStore((s) => s.recentFiles);
  const dir = useCodeDir();
  // An agent edits files in bursts; one status after the burst is enough.
  // biome-ignore lint/correctness/useExhaustiveDependencies: id, recent and dir are the triggers: edits ask for status after a burst
  useEffect(() => {
    const t = setTimeout(() => void refresh(), 300);
    return () => clearTimeout(t);
  }, [id, recent, dir]);
  return n > 0 ? <span className="badge">{n}</span> : null;
}

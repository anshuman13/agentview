import { useEffect, useRef } from 'react';
import { command } from '../../ui/util';

// The Source Control palette rows, listed while the workspace shows a git repo. Source Control's header, commit box
// and Changes register the handlers while mounted; running one first shows the Source Control view.
export const SCM_COMMANDS = [
  { id: 'git:fetch', label: 'Git: Fetch', key: '' },
  { id: 'git:pull', label: 'Git: Pull', key: '' },
  { id: 'git:push', label: 'Git: Push', key: '' },
  { id: 'git:commit', label: 'Git: Commit', key: '' },
  { id: 'git:commitPush', label: 'Git: Commit & Push', key: '' },
  { id: 'git:commitSync', label: 'Git: Commit & Sync', key: '' },
  { id: 'git:generateMessage', label: 'Git: Generate Commit Message', key: '' },
  { id: 'git:stash', label: 'Git: Stash', key: '' },
  { id: 'git:checkout', label: 'Git: Checkout to...', key: '' },
  { id: 'git:branch', label: 'Git: Create Branch...', key: '' },
  { id: 'git:output', label: 'Git: Show Git Output', key: '' },
];

const handlers = new Map<string, () => void>();

export function useScmCommand(id: string, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const call = () => latest.current();
    handlers.set(id, call);
    return () => {
      if (handlers.get(id) === call) handlers.delete(id);
    };
  }, [id]);
}

// Waits up to 2s for the lazily loaded Source Control view to mount and register the handler.
export function runScmCommand(id: string): boolean {
  if (!SCM_COMMANDS.some((c) => c.id === id)) return false;
  command('view:changes');
  const until = Date.now() + 2000;
  const tryRun = () => {
    const run = handlers.get(id);
    if (run) run();
    else if (Date.now() < until) requestAnimationFrame(tryRun);
  };
  requestAnimationFrame(tryRun);
  return true;
}

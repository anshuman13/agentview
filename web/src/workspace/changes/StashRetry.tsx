import { useState } from 'react';
import { Banner, Button } from '../../ui';

const BLOCKED =
  /^(Local changes to \d+ files?|(?:Local changes and u|U)ntracked files \(\d+ files?\)) block the (checkout|pull)/;

type Blocked = { action: string; body: { ref?: string }; error: string; verb: string; untracked: boolean };

// A checkout or pull git refused over local edits or untracked files. Stash and Retry stashes them (untracked ones
// too when they are in the way), reruns the action and pops the stash; a pop that conflicts goes to the kept stash
// Banner, a rerun that fails keeps the stash. Any other action clears it.
export function useStashRetry(run: (action: string, body: object) => Promise<boolean>) {
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const note = (action: string, body: object, error?: string) => {
    const m = error ? BLOCKED.exec(error) : null;
    if (action.startsWith('stash-')) return false;
    setBlocked(m && error ? { action, body, error, verb: m[2], untracked: /untracked/i.test(m[1]) } : null);
    return Boolean(m);
  };
  const retry = async (b: Blocked) => {
    setBlocked(null);
    const message = `autostash before ${b.verb}${b.body.ref ? ` ${b.body.ref}` : ''}`;
    if (!(await run('stash-push', b.untracked ? { message, untracked: true } : { message }))) return;
    if (await run(b.action, b.body)) await run('stash-pop', { ref: 'stash@{0}' });
  };
  const banner = blocked && (
    <Banner
      look="err"
      className="scm-banner scm-blocked"
      onClose={() => setBlocked(null)}
      action={
        <Button small icon="git-stash" onClick={() => void retry(blocked)}>
          Stash and Retry
        </Button>
      }
    >
      {blocked.error.replace('\n', ': ').replaceAll('\n', ', ')}
    </Banner>
  );
  return { note, banner };
}

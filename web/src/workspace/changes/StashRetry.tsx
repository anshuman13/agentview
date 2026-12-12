import { useState } from 'react';
import { Banner, Button } from '../../ui';

const BLOCKED = /^Local changes to \d+ files? block the (checkout|pull)/;

type Blocked = { action: string; body: { ref?: string }; error: string; verb: string };

// A checkout or pull git refused over local edits. Stash and Retry stashes them, reruns the action and pops the
// stash; a pop that conflicts goes to the kept stash Banner, a rerun that fails keeps the stash. Any other action
// clears it.
export function useStashRetry(run: (action: string, body: object) => Promise<boolean>) {
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const note = (action: string, body: object, error?: string) => {
    const verb = error && BLOCKED.exec(error)?.[1];
    if (action.startsWith('stash-')) return false;
    setBlocked(verb && error ? { action, body, error, verb } : null);
    return Boolean(verb);
  };
  const retry = async (b: Blocked) => {
    setBlocked(null);
    const message = `autostash before ${b.verb}${b.body.ref ? ` ${b.body.ref}` : ''}`;
    if (!(await run('stash-push', { message }))) return;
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

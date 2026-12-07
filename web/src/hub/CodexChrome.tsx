import type { RefObject } from 'react';
import type { AssistantStore, Snapshot } from './data/store';
import { Button, EmptyState } from '../ui';

export function LockedCodex({
  root,
  snap,
  store,
}: {
  root: RefObject<HTMLDivElement | null>;
  snap: Pick<Snapshot, 'phase' | 'message'>;
  store: AssistantStore;
}) {
  return (
    <div className="assistant locked" ref={root}>
      <EmptyState
        icon="lock"
        title="Codex is locked"
        hint={snap.message === 'Locked' ? 'Your tasks and notes are encrypted on this phone.' : snap.message}
        action={
          snap.phase === 'locked' && (
            <Button variant="primary" onClick={() => store.unlock()}>
              {snap.message === 'Locked' ? 'Unlock' : 'Retry'}
            </Button>
          )
        }
      />
    </div>
  );
}

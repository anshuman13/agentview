import { useState } from 'react';
import { Button, Checkbox, Dialog, TextField } from '../../ui';

export type StashRequest = { paths?: string[]; untracked?: boolean };
type Props = {
  run: (action: string, body: object) => Promise<unknown>;
  onClose: () => void;
};

// Asks for an optional stash message and whether untracked files go too, then runs POST stash-push.
export function StashDialog({ request, ...props }: Props & { request: StashRequest | null }) {
  return request && <StashForm {...request} {...props} />;
}

function StashForm({ paths, untracked = false, run, onClose }: StashRequest & Props) {
  const [message, setMessage] = useState('');
  const [withUntracked, setWithUntracked] = useState(untracked);
  const go = (close: () => void) => {
    void run('stash-push', {
      message: message.trim(),
      untracked: withUntracked,
      paths,
    });
    close();
  };
  const what = paths?.length === 1 ? paths[0] : paths ? `${paths.length} files` : 'all changes';
  return (
    <Dialog
      title="Stash changes"
      detail={`Stash ${what} and restore them later from Stashes.`}
      icon="git-stash"
      onClose={onClose}
      actions={(close) => (
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={() => go(close)}>
            Stash
          </Button>
        </>
      )}
    >
      {(close) => (
        <>
          <TextField
            label="Message"
            placeholder="Optional"
            value={message}
            autoFocus
            spellCheck={false}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && go(close)}
          />
          <Checkbox
            label="Include untracked files"
            checked={withUntracked}
            onChange={(e) => setWithUntracked(e.target.checked)}
          />
        </>
      )}
    </Dialog>
  );
}

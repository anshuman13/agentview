import { useEffect, useState } from 'react';
import { Banner, Button } from '../../ui';

const KEPT = /^Applying (stash@\{\d+\}) stopped on conflicts/;

export function useKeptStash(conflicts: number, run: (action: string, body: object) => Promise<boolean>) {
  const [kept, setKept] = useState<{ ref: string; seen: boolean } | null>(null);
  useEffect(() => {
    if (conflicts && kept && !kept.seen) setKept({ ...kept, seen: true });
  }, [conflicts, kept]);
  const note = (action: string, error?: string) => {
    if (!action.startsWith('stash-')) return;
    const ref = error && KEPT.exec(error)?.[1];
    setKept(ref ? { ref, seen: false } : null);
  };
  const banner = kept?.seen && !conflicts && (
    <Banner
      look="info"
      icon="git-stash"
      className="scm-banner"
      onClose={() => setKept(null)}
      action={
        <Button small icon="trash" onClick={() => void run('stash-drop', { ref: kept.ref })}>
          Drop
        </Button>
      }
    >
      {`Drop ${kept.ref}?`}
    </Banner>
  );
  return { note, banner };
}

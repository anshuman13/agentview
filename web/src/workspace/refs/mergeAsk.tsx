import { useState } from 'react';
import { type ConfirmRequest, SegmentedControl } from '../../ui';

type Run = (action: string, body: object) => Promise<boolean>;
type Mode = 'default' | 'ff' | 'no-ff' | 'squash';

const MODES = [
  { value: 'default', label: 'Default' },
  { value: 'ff', label: 'Fast-forward' },
  { value: 'no-ff', label: 'Merge commit' },
  { value: 'squash', label: 'Squash' },
] as const;

function MergeMode({ pick }: { pick: { mode: Mode } }) {
  const [mode, setMode] = useState<Mode>(pick.mode);
  const choose = (m: Mode) => {
    pick.mode = m;
    setMode(m);
  };
  return <SegmentedControl label="Merge kind" options={MODES} value={mode} onChange={choose} />;
}

// "Merge into <current>" asks for the merge kind: git's default, --ff-only, --no-ff or --squash.
export function mergeAsk(name: string, current: string, run: Run): ConfirmRequest {
  const pick: { mode: Mode } = { mode: 'default' };
  return {
    title: `Merge ${name} into ${current}?`,
    detail:
      'A conflict stops the merge and lists the conflicted files under Changes. Squash stages the changes for the commit box without committing.',
    body: <MergeMode pick={pick} />,
    action: 'Merge',
    icon: 'git-merge',
    neutral: true,
    run: () => run('merge', pick.mode === 'default' ? { ref: name } : { ref: name, mode: pick.mode }),
  };
}

// Rebase the checked out branch onto a branch or a commit (`label` names it in the dialog).
export const rebaseAsk = (current: string, ref: string, run: Run, label = ref): ConfirmRequest => ({
  title: `Rebase ${current} onto ${label}?`,
  detail: `The commits on ${current} that ${label} lacks are replayed on top of it, with new hashes.`,
  warning: 'A branch already pushed then needs Force Push (with lease) from the Source Control header.',
  action: 'Rebase',
  icon: 'git-pull-request',
  neutral: true,
  run: () => run('rebase', { ref }),
});

import type { Profile } from './data/sync';
import { useView } from './view';
import { Tooltip } from '../ui';

export function ProfileDot({ profile }: { profile: Profile }) {
  const { filter } = useView();
  if (filter !== 'all') return null;
  const label = profile === 'work' ? 'Work' : 'Personal';
  return (
    <Tooltip text={label}>
      <span className={`prof-dot ${profile}`} aria-label={label} role="img" />
    </Tooltip>
  );
}

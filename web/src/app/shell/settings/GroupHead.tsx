import type { ReactNode } from 'react';
import { IconButton } from '../../../ui';

// The first line of a Settings group page: Back to the group list, the group's name and an optional info button.
export function GroupHead({ title, onBack, actions }: { title: string; onBack: () => void; actions?: ReactNode }) {
  return (
    <div className="st-back">
      <IconButton icon="arrow-left" label="Back to Settings" onClick={onBack} />
      <span className="st-back-title">{title}</span>
      {actions}
    </div>
  );
}

import type { ReactNode } from 'react';
import { IconButton } from '../../../ui';
import { useSettingsSearch } from './settingsSearch';

// The first line of a Settings group page: Back to the group list (narrow only), the group's name and an optional info
// button; while searching, only the name over the group's hits.
export function GroupHead({ title, onBack, actions }: { title: string; onBack: () => void; actions?: ReactNode }) {
  const { query } = useSettingsSearch();
  return (
    <div className="st-back">
      {!query && <IconButton icon="arrow-left" label="Back to Settings" onClick={onBack} />}
      <span className="st-back-name">{title}</span>
      {!query && actions}
    </div>
  );
}

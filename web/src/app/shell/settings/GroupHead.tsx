import type { ReactNode } from 'react';
import { IconButton } from '../../../ui';
import { useSettingsSearch } from './settingsSearch';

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

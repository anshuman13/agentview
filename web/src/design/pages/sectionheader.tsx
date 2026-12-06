import { useState } from 'react';
import { IconButton, ListRow, SectionHeader } from '../../ui';
import { Icon } from '../../ui/Icon';
import { Story } from '../parts';

export default function SectionHeaderDemo() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Story label="plain">
        <div className="ds-list">
          <SectionHeader label="Changes" />
        </div>
      </Story>
      <Story label="count">
        <div className="ds-list">
          <SectionHeader label="Changes" count={3} />
        </div>
      </Story>
      <Story label="foldable">
        <div className="ds-list">
          <SectionHeader label="Staged changes" count={1} open={open} onToggle={() => setOpen(!open)} />
          {open && <ListRow indent={2} icon="file" label="store.ts" />}
        </div>
      </Story>
      <Story label="meta and actions">
        <div className="ds-list">
          <SectionHeader
            label="Source control"
            meta={
              <>
                <Icon name="git-branch" />
                main
              </>
            }
            actions={<IconButton icon="refresh" label="Refresh" />}
          />
        </div>
      </Story>
    </>
  );
}

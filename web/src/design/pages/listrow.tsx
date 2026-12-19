import { useState } from 'react';
import { IconButton, ListRow, RowList, SectionHeader } from '../../ui';
import { Story } from '../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

const acts = (
  <>
    <IconButton icon="add" label="Stage Changes" />
    <IconButton icon="kebab-horizontal" label="More Actions" />
  </>
);

export default function ListRowDemo() {
  const [picked, setPicked] = useState('login.ts');
  const [open, setOpen] = useState(true);
  const file = (name: string, dir: string) => (
    <ListRow
      key={name}
      indent={2}
      icon="file"
      label={name}
      description={dir}
      trailing="M"
      actions={acts}
      selected={picked === name}
      onClick={() => setPicked(name)}
    />
  );
  return (
    <>
      <Story label="tree">
        <RowList label="Files" className="ds-list">
          {file('login.ts', 'src/auth')}
          {file('session.ts', 'src/auth')}
          {file('README.md', '')}
        </RowList>
      </Story>
      <Story label="nav">
        <RowList label="Chats" className="ds-list">
          <ListRow size="nav" icon="comment" label="Fix the login bug" description="repo" trailing="2m" />
          <ListRow size="nav" icon="comment" label="Write the release notes" description="docs" trailing="1h" />
        </RowList>
      </Story>
      <Story label="twistie and indent">
        <RowList label="Tree" className="ds-list">
          <ListRow expanded={open} icon="folder" label="src" onClick={() => setOpen(!open)} />
          {open && <ListRow indent={3} icon="file" label="index.ts" />}
        </RowList>
      </Story>
      <Story label="trailing and actions">
        <RowList label="Counts" className="ds-list">
          <ListRow
            icon="file"
            label="store.ts"
            description="src/session"
            trailing={<span>+3 -1</span>}
            actions={acts}
          />
        </RowList>
      </Story>
      <Story label="selected">
        <RowList label="Selected" className="ds-list">
          <ListRow icon="file" label="selected.ts" selected />
        </RowList>
      </Story>
      <Story label="wrapping">
        <RowList label="Narrow" className="ds-list ds-narrow">
          <ListRow
            className="ds-wrap"
            icon="file"
            label="a-rather-long-file-name-that-wraps-to-a-second-line.ts"
            description="src/session/a-rather-long-folder"
            trailing="A"
          />
        </RowList>
      </Story>
      <Story label="keyboard">
        <div className="ds-focus">
          <RowList label="Focused" className="ds-list">
            <SectionHeader label="Changes" count={1} open onToggle={noop} />
            <ListRow indent={2} icon="file" label="focused.ts" />
          </RowList>
        </div>
      </Story>
    </>
  );
}

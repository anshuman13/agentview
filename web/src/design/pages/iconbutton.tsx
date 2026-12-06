import { CopyButton, IconButton, Inline, ListRow } from '../../ui';
import { Story } from '../parts';

export default function IconButtonDemo() {
  return (
    <>
      <Story label="row">
        <Inline gap="4">
          <IconButton icon="add" label="Stage Changes" />
          <IconButton icon="discard" label="Discard Changes" />
          <IconButton icon="kebab-horizontal" label="More Actions" />
        </Inline>
      </Story>
      <Story label="toolbar">
        <Inline gap="4">
          <IconButton toolbar icon="refresh" label="Refresh" />
          <IconButton toolbar icon="collapse-all" label="Collapse All" />
        </Inline>
      </Story>
      <Story label="on">
        <IconButton icon="filter" label="Filter" on />
      </Story>
      <Story label="disabled">
        <IconButton icon="add" label="Stage Changes" disabled />
      </Story>
      <Story label="in a row">
        <div className="ds-list">
          <ListRow
            icon="file"
            label="login.ts"
            description="src"
            trailing="M"
            actions={<IconButton icon="add" label="Stage Changes" />}
          />
        </div>
      </Story>
      <Story label="copy">
        <CopyButton text="bun test" label="Copy command" />
      </Story>
      <Story label="focused">
        <div className="ds-focus ds-cases">
          <IconButton icon="refresh" label="Refresh" />
        </div>
      </Story>
    </>
  );
}

import { CopyButton, DlIconButton, Inline, ListRow } from '../../ui';
import { Story } from '../parts';

export default function DlIconButtonDemo() {
  return (
    <>
      <Story label="row"><Inline gap="2"><DlIconButton icon="add" label="Stage Changes" /><DlIconButton icon="discard" label="Discard Changes" /><DlIconButton icon="kebab-vertical" label="More Actions" /></Inline></Story>
      <Story label="toolbar"><Inline gap="2"><DlIconButton toolbar icon="refresh" label="Refresh" /><DlIconButton toolbar icon="collapse-all" label="Collapse All" /></Inline></Story>
      <Story label="on"><DlIconButton icon="filter" label="Filter" on /></Story>
      <Story label="disabled"><DlIconButton icon="add" label="Stage Changes" disabled /></Story>
      <Story label="in a row"><div className="ds-list"><ListRow icon="file" label="login.ts" description="src" trailing="M" actions={<DlIconButton icon="add" label="Stage Changes" />} /></div></Story>
      <Story label="copy"><CopyButton text="bun test" label="Copy command" /></Story>
      <Story label="focused"><div className="ds-focus ds-cases"><DlIconButton icon="refresh" label="Refresh" /></div></Story>
    </>
  );
}

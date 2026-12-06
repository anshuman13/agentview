import { ListRow, PageHeader, Pane, SectionHeader } from '../../ui';
import { Story } from '../parts';

export default function PaneDemo() {
  return (
    <Story label="header and body">
      <div className="ds-list">
        <Pane header={<PageHeader title="Explorer" />}>
          <SectionHeader label="Open editors" count={2} />
          <ListRow icon="file" label="store.ts" />
          <ListRow icon="file" label="view.ts" />
          <SectionHeader label="Outline" />
          <ListRow icon="symbol-method" label="render" />
        </Pane>
      </div>
    </Story>
  );
}

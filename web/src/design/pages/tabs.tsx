import { useState } from 'react';
import { EmptyState, ListRow, TabPanel, Tabs, Text } from '../../ui';
import { Story } from '../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

const ITEMS = [
  { id: 'open', label: 'Open' },
  { id: 'done', label: 'Done' },
  { id: 'snoozed', label: 'Snoozed' },
];

function Live({ size, variant }: { size?: 'sm'; variant?: 'bar' }) {
  const [value, setValue] = useState('open');
  const items = variant === 'bar' ? ITEMS.map((t) => ({ ...t, onClose: noop, closeLabel: `Close ${t.label}` })) : ITEMS;
  return <Tabs label="Tasks" items={items} value={value} onChange={setValue} size={size} variant={variant} />;
}

function WithPanel() {
  const [value, setValue] = useState('open');
  return (
    <div>
      <Tabs id="ds-tabs" label="Tasks" items={ITEMS} value={value} onChange={setValue} />
      <TabPanel tabs="ds-tabs" id={value}>
        {value === 'open' ? (
          <ListRow size="nav" label="Reply to Kari" description="Today" />
        ) : (
          <EmptyState size="sm" icon="checklist" title={`No ${value} tasks`} />
        )}
      </TabPanel>
    </div>
  );
}

export default function TabsDemo() {
  return (
    <>
      <Story label="line">
        <Live />
      </Story>
      <Story label="line sm">
        <Live size="sm" />
      </Story>
      <Story label="bar with close">
        <Live variant="bar" />
      </Story>
      <Story label="with panel">
        <WithPanel />
      </Story>
      <Text role="caption" tone="muted">
        Arrow keys, Home and End move between tabs and pick them.
      </Text>
    </>
  );
}

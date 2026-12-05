import { Button, EmptyState, Panel } from '../../ui';

export default function EmptyStateDemo() {
  return (
    <>
      <Panel><EmptyState icon="inbox" title="No items" hint="Items you add show up here" action={<Button size="sm">Add item</Button>} /></Panel>
      <Panel><EmptyState title="No items" /></Panel>
      <Panel><EmptyState size="sm" icon="inbox" title="No items" hint="Items you add show up here" action={<Button size="sm">Add item</Button>} /></Panel>
      <Panel><EmptyState size="sm" title="No items" /></Panel>
      <Panel><EmptyState look="line" title="No items" action={<Button size="sm">Add item</Button>} /></Panel>
    </>
  );
}

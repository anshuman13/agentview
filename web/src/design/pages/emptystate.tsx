import { Button, EmptyState } from '../../ui';

export default function EmptyStateDemo() {
  return (
    <>
      <div className="ds-list">
        <EmptyState
          icon="inbox"
          title="No items"
          hint="Items you add show up here"
          action={<Button small>Add item</Button>}
        />
      </div>
      <div className="ds-list">
        <EmptyState title="No items" />
      </div>
      <div className="ds-list">
        <EmptyState
          size="sm"
          icon="inbox"
          title="No items"
          hint="Items you add show up here"
          action={<Button small>Add item</Button>}
        />
      </div>
      <div className="ds-list">
        <EmptyState size="sm" title="No items" />
      </div>
      <div className="ds-list">
        <EmptyState look="line" title="No items" action={<Button small>Add item</Button>} />
      </div>
    </>
  );
}

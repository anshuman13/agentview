import { useState } from 'react';
import { Dialog, Button, Inline, ListRow, SectionHeader, TextField } from '../../../ui';
import { Story } from '../../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

export default function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Story label="open">
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
      </Story>
      {(['sm', 'md'] as const).map((size) => (
        <Story key={size} label={size}>
          <Dialog
            modal={false}
            size={size}
            title="Share this list"
            detail="People you add can see and edit it"
            onClose={noop}
            actions={
              <>
                <Button>Cancel</Button>
                <Button variant="primary">Share</Button>
              </>
            }
          />
        </Story>
      ))}
      <Story label="alert with icon">
        <Dialog
          modal={false}
          alert
          icon="warning"
          tone="warn"
          title="Delete this list?"
          detail="Its 4 tasks move to Inbox"
          onClose={noop}
          actions={
            <>
              <Button>Cancel</Button>
              <Button variant="danger">Delete</Button>
            </>
          }
        />
      </Story>
      <Story label="bare">
        <Dialog modal={false} bare title="Runs" onClose={noop}>
          <SectionHeader label="Runs" />
          <ListRow size="nav" label="Morning digest" description="Ran 2h ago" />
        </Dialog>
      </Story>
      <Story label="with a field">
        <Dialog
          modal={false}
          icon="edit"
          title="Rename list"
          onClose={noop}
          actions={
            <>
              <Button>Cancel</Button>
              <Button variant="primary">Rename</Button>
            </>
          }
        >
          <TextField label="Name" defaultValue="Groceries" />
        </Dialog>
      </Story>
      {open && (
        <Dialog
          title="Share this list"
          detail="People you add can see and edit it"
          onClose={() => setOpen(false)}
          actions={(close) => (
            <Inline gap="8">
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" onClick={close}>
                Share
              </Button>
            </Inline>
          )}
        >
          <TextField label="Email" placeholder="name@example.com" />
        </Dialog>
      )}
    </>
  );
}

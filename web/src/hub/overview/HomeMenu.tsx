import { useState } from 'react';
import { MenuItem, MoreMenu } from '../../ui';
import { ShowItem } from '../nav';

// Home's header More menu: Plan your day and Show.
export function HomeMenu({ onPlan }: { onPlan: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <MoreMenu open={open} setOpen={setOpen}>
      <MenuItem
        icon="calendar"
        onClick={() => {
          setOpen(false);
          onPlan();
        }}
      >
        Plan your day
      </MenuItem>
      <ShowItem onPick={() => setOpen(false)} />
    </MoreMenu>
  );
}

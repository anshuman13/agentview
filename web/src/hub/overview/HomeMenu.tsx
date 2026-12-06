import { useState } from 'react';
import { MenuItem, MoreMenu } from '../../ui';

// Home's header More menu: Plan your day.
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
    </MoreMenu>
  );
}

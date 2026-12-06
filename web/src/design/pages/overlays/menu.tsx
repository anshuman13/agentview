import { useRef, useState } from 'react';
import { Button, Menu, MenuItem, MenuSeparator, MoreMenu } from '../../../ui';
import { Story } from '../../parts';

function MenuStory() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="ds-anchor">
      <Button ref={trigger} icon="ellipsis" onClick={() => setOpen(!open)}>
        Open menu
      </Button>
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem>Plain</MenuItem>
          <MenuItem icon="edit">With icon</MenuItem>
          <MenuItem href="https://example.com">Link</MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger>
            Danger
          </MenuItem>
        </Menu>
      )}
    </div>
  );
}

function MoreStory() {
  const [open, setOpen] = useState(false);
  return (
    <MoreMenu open={open} setOpen={setOpen}>
      <MenuItem>Rename</MenuItem>
      <MenuItem danger>Delete</MenuItem>
    </MoreMenu>
  );
}

export default function MenuDemo() {
  return (
    <>
      <Story label="trigger">
        <MenuStory />
      </Story>
      <Story label="MoreMenu">
        <MoreStory />
      </Story>
      <Story label="focused">
        <div className="ds-focus">
          <MenuItem>Focused item</MenuItem>
        </div>
      </Story>
    </>
  );
}

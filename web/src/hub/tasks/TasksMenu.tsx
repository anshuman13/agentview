import { useRef, useState } from 'react';
import { IconButton, Menu, MenuItem } from '../../ui';
import { setTasksLayout, setWeekShown, tasksLayout, weekShown } from '../view';
import { ShowItem } from '../nav';

export function TasksMenu({ onSearch, onSelect }: { onSearch: () => void; onSelect: () => void }) {
  const [open, setOpen] = useState(false);
  const layout = tasksLayout.use();
  const week = weekShown.use();
  const more = useRef<HTMLButtonElement>(null);
  const pick = (act: () => void) => () => {
    setOpen(false);
    act();
  };
  return (
    <>
      <IconButton
        ref={more}
        icon="kebab-horizontal"
        label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu trigger={more} onClose={() => setOpen(false)}>
          <MenuItem icon="search" onClick={pick(onSearch)}>
            Search tasks
          </MenuItem>
          <MenuItem icon="tasklist" onClick={pick(onSelect)}>
            Select tasks
          </MenuItem>
          {layout === 'board' ? (
            <MenuItem icon="list-unordered" onClick={pick(() => setTasksLayout('list'))}>
              List view
            </MenuItem>
          ) : (
            <MenuItem icon="project" onClick={pick(() => setTasksLayout('board'))}>
              Board view
            </MenuItem>
          )}
          {layout === 'list' && (
            <MenuItem icon="calendar" onClick={pick(() => setWeekShown(!week))}>
              {week ? 'Hide week' : 'Show week'}
            </MenuItem>
          )}
          <ShowItem onPick={() => setOpen(false)} />
        </Menu>
      )}
    </>
  );
}

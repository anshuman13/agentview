import { Toolbar } from '../../ui';
import { Story } from '../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

const actions = [
  { icon: 'add', label: 'New file', onClick: noop },
  { icon: 'new-folder', label: 'New folder', onClick: noop },
  { icon: 'refresh', label: 'Refresh', onClick: noop },
  { icon: 'collapse-all', label: 'Collapse folders', onClick: noop },
  { icon: 'filter', label: 'Filter', onClick: noop },
];

export default function ToolbarDemo() {
  return (
    <>
      <Story label="three actions">
        <Toolbar label="Explorer" actions={actions.slice(0, 3)} />
      </Story>
      <Story label="more">
        <Toolbar label="Explorer" actions={actions} />
      </Story>
    </>
  );
}

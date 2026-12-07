import { useState } from 'react';
import { SegmentedControl } from '../../../ui';
import { Story } from '../../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

export default function SegmentedControlDemo() {
  const [show, setShow] = useState('all');
  const [scope, setScope] = useState('all');
  return (
    <>
      <Story label="plain">
        <SegmentedControl
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: 'all', label: 'All' },
            { value: 'work', label: 'Work' },
            { value: 'personal', label: 'Personal' },
          ]}
        />
      </Story>
      <Story label="counts">
        <SegmentedControl
          label="Search scope"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'All', count: 12 },
            { value: 'tasks', label: 'Tasks', count: 8 },
            { value: 'meetings', label: 'Meetings', count: 4 },
          ]}
        />
      </Story>
      <Story label="focused">
        <div className="ds-focus ds-cases">
          <SegmentedControl
            label="New chats"
            value="claude"
            onChange={noop}
            options={[
              { value: 'claude', label: 'Claude' },
              { value: 'codex', label: 'Codex' },
            ]}
          />
        </div>
      </Story>
    </>
  );
}

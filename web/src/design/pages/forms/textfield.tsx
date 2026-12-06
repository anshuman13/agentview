import { Stack, TextField } from '../../../ui';
import { Story } from '../../parts';

export default function TextFieldDemo() {
  return (
    <>
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <Story key={size} label={size}>
          <div className="ds-field-w">
            <TextField size={size} label="Title" placeholder="Task title" />
          </div>
        </Story>
      ))}
      <Story label="with hint">
        <div className="ds-field-w">
          <TextField label="Name" hint="As on the invoice" defaultValue="Kari Nordmann" />
        </div>
      </Story>
      <Story label="invalid">
        <div className="ds-field-w">
          <TextField label="Email" defaultValue="kari@" error="Add the part after @" />
        </div>
      </Story>
      <Story label="disabled and read-only">
        <Stack gap="12" className="ds-field-w">
          <TextField label="Disabled" defaultValue="Locked" disabled />
          <TextField label="Read-only" value="From the calendar" readOnly />
        </Stack>
      </Story>
      <Story label="multiline">
        <div className="ds-field-w">
          <TextField multiline rows={3} label="Notes" placeholder="Notes for the meeting" />
        </div>
      </Story>
      <Story label="no label (placeholder as hint)">
        <div className="ds-field-w">
          <TextField aria-label="Search tasks" placeholder="Search tasks" />
        </div>
      </Story>
      <Story label="search and message">
        <Stack gap="12" className="ds-field-w">
          <TextField aria-label="Search" placeholder="Search" />
          <TextField bare multiline className="ui-text" rows={2} aria-label="Commit message" placeholder="Message" />
        </Stack>
      </Story>
    </>
  );
}

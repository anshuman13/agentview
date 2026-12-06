import { Select, TextField } from '../../../ui';
import { Story } from '../../parts';

export default function FieldDemo() {
  return (
    <>
      <Story label="text input">
        <TextField bare aria-label="Text" />
      </Story>
      <Story label="with value">
        <TextField bare aria-label="Value" defaultValue="Sample value" />
      </Story>
      <Story label="placeholder">
        <TextField bare aria-label="Placeholder" placeholder="Placeholder" />
      </Story>
      <Story label="disabled">
        <TextField bare aria-label="Disabled" defaultValue="Disabled" disabled />
      </Story>
      <Story label="textarea">
        <TextField bare multiline aria-label="Textarea" rows={3} defaultValue="Sample text" />
      </Story>
      <Story label="textarea placeholder">
        <TextField bare multiline aria-label="Textarea placeholder" rows={3} placeholder="Placeholder" />
      </Story>
      <Story label="focused">
        <div className="ds-focus ds-cases">
          <TextField bare aria-label="Focused text" defaultValue="Text" />
          <TextField bare multiline aria-label="Focused textarea" rows={3} defaultValue="Text" />
          <Select bare aria-label="Focused select">
            <option>Option</option>
          </Select>
        </div>
      </Story>
    </>
  );
}

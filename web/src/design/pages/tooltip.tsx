import { Button, IconButton, Inline, Tooltip } from '../../ui';
import { Story } from '../parts';

export default function TooltipDemo() {
  return (
    <>
      <Story label="IconButton label"><Inline gap="4"><IconButton icon="trash" label="Delete" /><IconButton icon="copy" label="Copy link" /><IconButton icon="sync" label="Sync" title="Sync now from the calendar" /></Inline></Story>
      {(['top', 'bottom'] as const).map((placement) => (
        <Story key={placement} label={placement}><Tooltip text="Opens the calendar in a new tab" placement={placement}><Button>Calendar</Button></Tooltip></Story>
      ))}
    </>
  );
}

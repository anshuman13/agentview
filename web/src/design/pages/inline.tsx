import { Button, Chip, Heading, IconButton, Inline } from '../../ui';
import { Story } from '../parts';

export default function InlineDemo() {
  return (
    <>
      <Story label="gap 4"><Inline gap="4"><Button size="sm">Cancel</Button><Button size="sm" variant="filled">Save</Button></Inline></Story>
      <Story label="gap 8"><Inline gap="8"><Button size="sm">Cancel</Button><Button size="sm" variant="filled">Save</Button></Inline></Story>
      <Story label="wrap"><Inline gap="4" wrap className="ds-narrow">{['Today', 'Week', 'Month', 'All', 'Done'].map((c, i) => <Chip key={c} on={i === 0}>{c}</Chip>)}</Inline></Story>
      <Story label="between"><Inline justify="between" className="ds-fill"><Heading>Tasks</Heading><Button size="sm" icon="add">New</Button></Inline></Story>
      <Story label="end"><Inline justify="end" className="ds-fill"><Button size="sm">Cancel</Button><Button size="sm" variant="filled">Save</Button></Inline></Story>
      <Story label="start with a leading icon"><Inline gap="2"><IconButton icon="arrow-left" label="Back" size="sm" /><Heading>Snooze</Heading></Inline></Story>
    </>
  );
}

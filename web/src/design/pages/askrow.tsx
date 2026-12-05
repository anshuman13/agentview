import { AskRow, Button, IconButton, Panel } from '../../ui';
import { Story } from '../parts';

export default function AskRowDemo() {
  return (
    <>
      <Panel padding="sm">
        <AskRow title="No actions" meta="Sample" />
        <AskRow title="One action" meta="Sample" actions={<Button size="sm" variant="filled">Approve</Button>} />
        <AskRow title="Primary and More" meta="Sample" actions={<><Button size="sm" variant="filled">Approve</Button><IconButton icon="ellipsis" label="More" /></>} />
      </Panel>
      <Story label="focused"><Panel padding="sm"><div className="ds-focus"><AskRow title="Focused row" meta="Sample" /></div></Panel></Story>
    </>
  );
}

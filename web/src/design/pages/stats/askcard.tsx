import { AskCard, AskHead, Button } from '../../../ui';
import { Story } from '../../parts';

export default function AskCardDemo() {
  return (
    <>
      <Story label="permission">
        <div className="ds-list">
          <AskCard icon="terminal" title="Run bun test">
            <pre className="pd-code">bun test web/src/ui</pre>
            <div className="pd-actions">
              <Button small variant="primary">
                Allow
              </Button>
              <Button small>Deny</Button>
            </div>
          </AskCard>
        </div>
      </Story>
      <Story label="question">
        <div className="ds-list">
          <AskCard title="Layout" muted meta="1 of 2">
            <div className="pd-ask">Which layout should the page use?</div>
          </AskCard>
        </div>
      </Story>
      <Story label="review">
        <div className="ds-list">
          <AskCard icon="diff" title="Review 2 changes">
            <AskHead
              icon="file"
              title={<span className="pd-path">web/src/ui/Tile.tsx</span>}
              meta={
                <Button small variant="primary">
                  Keep file
                </Button>
              }
            />
          </AskCard>
        </div>
      </Story>
    </>
  );
}

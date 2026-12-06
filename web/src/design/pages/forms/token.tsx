import { Inline, Token } from '../../../ui';
import { Story } from '../../parts';

export default function TokenDemo() {
  const drop = () => undefined;
  return (
    <>
      <Story label="attachments">
        <Inline gap="4">
          <Token icon="file" label="store.ts" title="web/src/app/store.ts" onRemove={drop} />
          <Token icon="file-media" label="screenshot.png" onRemove={drop} />
          <Token icon="inspect" label="button.bt-primary" onRemove={drop} code />
        </Inline>
      </Story>
      <Story label="long name">
        <div className="ds-list ds-narrow">
          <Token
            icon="file"
            label="2026-12-06-design-system-foundation-notes.md"
            title=".claude/specs/2026-12-06-design-system-foundation-notes.md"
            onRemove={drop}
          />
        </div>
      </Story>
    </>
  );
}

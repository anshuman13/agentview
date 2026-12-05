import { DlButton, Inline, MenuItem, SplitButton } from '../../ui';
import { Story } from '../parts';

export default function DlButtonDemo() {
  return (
    <>
      {(['primary', 'secondary', 'ghost'] as const).map((v) => (
        <Story key={v} label={v}><Inline gap="8"><DlButton variant={v}>Commit</DlButton><DlButton variant={v} icon="check">Commit</DlButton></Inline></Story>
      ))}
      <Story label="small"><Inline gap="8"><DlButton variant="primary" small>Save</DlButton><DlButton small>Cancel</DlButton></Inline></Story>
      <Story label="disabled"><Inline gap="8"><DlButton variant="primary" disabled>Commit</DlButton><DlButton disabled>Cancel</DlButton></Inline></Story>
      <Story label="loading"><DlButton variant="primary" loading>Committing</DlButton></Story>
      <Story label="split">
        <div className="ds-list">
          <SplitButton label="Commit" icon="check" onClick={() => {}} menu={(close) => <><MenuItem icon="sparkle" onClick={close}>Write message with Claude</MenuItem><MenuItem icon="search" onClick={close}>Review changes with Claude</MenuItem></>} />
        </div>
      </Story>
      <Story label="focused"><div className="ds-focus ds-cases"><DlButton variant="primary">Primary</DlButton><DlButton>Secondary</DlButton></div></Story>
    </>
  );
}

import { Chip } from '../../ui';
import { Story } from '../parts';

export default function ChipDemo() {
  return (
    <>
      {(['md', 'sm'] as const).map((size) => (
        <Story key={size} label={size}>
          <Chip size={size}>Default</Chip>
          <Chip size={size} on>On</Chip>
          <Chip size={size} late>Late</Chip>
          <Chip size={size} tone="work">Work</Chip>
          <Chip size={size} tone="personal">Personal</Chip>
          <Chip size={size} tone="accent">Accent</Chip>
          <Chip size={size} quiet>Quiet</Chip>
          <Chip size={size} icon="tag">With icon</Chip>
          <Chip size={size} href="https://example.com">Link</Chip>
        </Story>
      ))}
      <Story label="focused"><div className="ds-focus ds-cases"><Chip>Button</Chip><Chip href="https://example.com">Link</Chip></div></Story>
      <Story label="static tag"><span className="chip">Tag</span></Story>
    </>
  );
}

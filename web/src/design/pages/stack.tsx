import { Button, Row, Section, Stack } from '../../ui';
import { Story } from '../parts';

const Boxes = () => <><div className="ds-gap-box" /><div className="ds-gap-box" /><div className="ds-gap-box" /></>;

export default function StackDemo() {
  return (
    <>
      {(['2', '6', '12'] as const).map((gap) => <Story key={gap} label={`gap ${gap}`}><Stack gap={gap} className="ds-fill"><Boxes /></Stack></Story>)}
      <Story label="align start"><Stack gap="4" align="start" className="ds-fill"><Button size="sm">Short</Button><Button size="sm">A longer button</Button></Stack></Story>
      <Story label="align center"><Stack gap="4" align="center" className="ds-fill"><Button size="sm">Short</Button><Button size="sm">A longer button</Button></Stack></Story>
      <Story label="as section, groups"><Stack as="section" gap="12" className="ds-fill"><div><Section label="Today" /><Row title="Reply to Kari" meta="14:20" /></div><div><Section label="Tomorrow" /><Row title="Book the Bergen trip" meta="Tue" /></div></Stack></Story>
    </>
  );
}

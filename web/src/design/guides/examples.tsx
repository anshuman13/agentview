import type { ComponentType } from 'react';
import { Badge, Button, Chip, IconButton, Loading, MenuItem, MenuSeparator, Panel, Row, Section, ShowAll } from '../../ui';

// Live examples for the ```do and ```dont blocks of docs/design/*.md, by the id after "example:".
// Don't examples break one rule each and use ds-bad-* classes in design.css for the broken part.

const Menu = ({ icons }: { icons: 'all' | 'some' }) => (
  <div className="ui-menu ds-static-menu">
    <MenuItem icon="edit">Rename</MenuItem>
    <MenuItem icon={icons === 'all' ? 'copy' : undefined}>Copy link</MenuItem>
    <MenuItem icon={icons === 'all' ? 'clock' : undefined}>Snooze</MenuItem>
    <MenuSeparator />
    <MenuItem icon="trash" danger>Delete</MenuItem>
  </div>
);

const ROWS = ['Prep the planning meeting', 'Reply to Kari', 'Book the Bergen trip', 'Review the spec', 'Pay the electricity bill', 'Renew the passport', 'Call the dentist', 'Water the plants'];

export const EXAMPLES: Record<string, ComponentType> = {
  'calm-row': () => <Panel padding="sm"><Row title="Autopilot" meta="Away" /></Panel>,
  'loud-row': () => <Panel padding="sm"><Row className="ds-bad-loud" title="AUTOPILOT" meta="Currently set to away" trailing={<Chip on>Away</Chip>} /></Panel>,
  'one-primary': () => <div className="ds-cases"><Button variant="filled">Save</Button><Button>Cancel</Button></div>,
  'many-primaries': () => <div className="ds-cases"><Button variant="filled">Save</Button><Button variant="filled">Preview</Button><Button variant="filled">Cancel</Button></div>,
  'space-groups': () => (
    <div className="ds-guide-stack">
      <div><Section label="Today" /><Row title="Reply to Kari" meta="14:20" /><Row title="Review the spec" meta="16:00" /></div>
      <div><Section label="Tomorrow" /><Row title="Book the Bergen trip" meta="Tue" /></div>
    </div>
  ),
  'boxed-groups': () => (
    <Panel title="Tasks">
      <Panel padding="sm" title="Today"><Row title="Reply to Kari" meta="14:20" /><Row title="Review the spec" meta="16:00" /></Panel>
      <Panel padding="sm" title="Tomorrow"><Row title="Book the Bergen trip" meta="Tue" /></Panel>
    </Panel>
  ),
  'status-badges': () => <Panel padding="sm"><Row title="Reply to Kari" meta="someone else answered" state={<Badge status="skipped" />} /><Row title="Weekly digest" meta="09:00" state={<Badge status="failed" />} /></Panel>,
  'status-prose': () => <Panel padding="sm"><Row title="Reply to Kari" meta="This reply was skipped because someone else already answered the thread" /><Row title="Weekly digest" meta="Unfortunately the digest could not be generated this morning" /></Panel>,
  'colour-only': () => <Panel padding="sm"><Row title="Reply to Kari" meta="14:20" state={<span className="ds-bad-dot ds-bad-dot-ok" />} /><Row title="Weekly digest" meta="09:00" state={<span className="ds-bad-dot ds-bad-dot-err" />} /></Panel>,
  'two-sizes': () => <Panel padding="sm"><Row title="Planning meeting" meta="10:00 · Room 4 · 6 people" /><Row title="Reply to Kari" meta="14:20" /></Panel>,
  'many-sizes': () => <div className="ds-bad-sizes"><h3>Planning meeting</h3><h4>10:00</h4><p>Room 4</p><small>6 people</small></div>,
  'muted-meta': () => <Panel padding="sm"><Row title="Notifications" meta="DMs and 3 channels" /></Panel>,
  'muted-title': () => <Panel padding="sm"><Row className="ds-bad-muted" title="Notifications" meta="DMs and 3 channels" /></Panel>,
  'icon-labelled': () => <div className="ds-cases"><IconButton icon="trash" label="Delete" /><IconButton icon="copy" label="Copy link" /></div>,
  'icon-unlabelled': () => <div className="ds-cases"><Button icon="trash" /><Button icon="copy" /></div>,
  'menu-icons-all': () => <Menu icons="all" />,
  'menu-icons-some': () => <Menu icons="some" />,
  'folded-list': () => <Panel padding="sm">{ROWS.slice(0, 5).map((t) => <Row key={t} title={t} meta="Today" />)}<ShowAll count={ROWS.length} onClick={() => {}} /></Panel>,
  'long-list': () => <Panel padding="sm">{ROWS.map((t) => <Row key={t} title={t} meta="Today" />)}</Panel>,
  'spinner-with-text': () => <Loading text="Loading tasks…" />,
  'spinner-alone': () => <IconButton icon="loading" label="" spin />,
  'contrast-text': () => <Panel padding="sm"><Row title="Weekly digest" meta="Sent · 09:00" /></Panel>,
  'contrast-faint': () => <Panel padding="sm"><Row className="ds-bad-faint" title="Weekly digest" meta="Sent · 09:00" /></Panel>,
};

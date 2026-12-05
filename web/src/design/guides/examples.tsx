import { useState, type ComponentType, type ReactNode } from 'react';
import { Badge, Button, Chip, EmptyState, IconButton, Loading, MenuItem, MenuSeparator, Panel, Row, SearchBox, Section, ShowAll, Skeleton } from '../../ui';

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

const noop = () => {};
const chevron = <span className="ds-template-chevron" aria-hidden="true">›</span>;

// Page templates (docs/design/templates.md), built from the real components; the e2e captures each [data-template].
function Template({ name, children }: { name: string; children: ReactNode }) {
  return <div className="ds-template" data-template={name}>{children}</div>;
}

export function TemplateList() {
  const [query, setQuery] = useState('');
  return (
    <Template name="list">
      <div className="ds-template-head"><h2 className="ds-template-title">Tasks</h2><Button size="sm" icon="add">New</Button></div>
      <SearchBox value={query} onChange={setQuery} label="Search tasks" />
      <div><Section label="Today" count={ROWS.length} /><Panel padding="sm">{ROWS.slice(0, 5).map((t) => <Row key={t} title={t} meta="Today" onClick={noop} />)}<ShowAll count={ROWS.length} onClick={noop} /></Panel></div>
      <div><Section label="Tomorrow" count={2} /><Panel padding="sm"><Row title="Send the release notes" meta="09:00" onClick={noop} /><Row title="Sort travel receipts" meta="Wed" onClick={noop} /></Panel></div>
    </Template>
  );
}

export function TemplateDetail() {
  return (
    <Template name="detail">
      <div className="ds-template-head"><h2 className="ds-template-title">Planning meeting</h2><IconButton icon="kebab-vertical" label="More" size="sm" /></div>
      <p className="ds-template-meta">Tue 10:00 · Room 4 · 6 people</p>
      <div><Button variant="filled">Prep</Button></div>
      <div><Section label="Agenda" count={3} /><Panel padding="sm"><Row title="Q1 budget" meta="Kari" /><Row title="Offsite venue" meta="Ola" /><Row title="Hiring plan" meta="You" /></Panel></div>
      <div><Section label="Actions" count={1} /><Panel padding="sm"><Row title="Share the outline of the two sessions" meta="Due Fri" state={<Badge status="waiting" />} onClick={noop} /></Panel></div>
      <Panel padding="sm"><Row title="Past meetings" meta="12 in this series" trailing={chevron} onClick={noop} /></Panel>
    </Template>
  );
}

export function TemplateSettings() {
  return (
    <Template name="settings">
      <h2 className="ds-template-title">Settings</h2>
      <div><Section label="Codex" /><Panel padding="sm"><Row title="Autopilot" meta="Away" trailing={chevron} onClick={noop} /><Row title="Notifications" meta="DMs and 3 channels" trailing={chevron} onClick={noop} /><Row title="Working hours" meta="08:00 to 16:00" trailing={chevron} onClick={noop} /></Panel></div>
      <div><Section label="Appearance" /><Panel padding="sm"><Row title="Theme" meta="System" trailing={chevron} onClick={noop} /><Row title="Text size" meta="Default" trailing={chevron} onClick={noop} /></Panel></div>
    </Template>
  );
}

export function TemplateSheet() {
  return (
    <Template name="sheet">
      <div className="as-sheet ds-static-sheet">
        <div className="sheet-handle" />
        <div className="ds-template-head"><IconButton icon="arrow-left" label="Back" size="sm" /><h2 className="ds-template-title">Snooze</h2></div>
        <Panel padding="sm"><Row title="Later today" meta="16:00" onClick={noop} /><Row title="Tomorrow" meta="Wed 09:00" onClick={noop} /><Row title="Next week" meta="Mon 09:00" onClick={noop} /></Panel>
        <Button variant="filled">Pick a date</Button>
      </div>
    </Template>
  );
}

export const TEMPLATES = { list: TemplateList, detail: TemplateDetail, settings: TemplateSettings, sheet: TemplateSheet };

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
  'empty-one-line': () => <Panel><EmptyState size="sm" icon="checklist" title="No tasks today" action={<Button size="sm" variant="filled">New task</Button>} /></Panel>,
  'empty-prose': () => <Panel><EmptyState size="sm" icon="checklist" title="You don't have any tasks yet." hint="Tasks are created from meetings, Slack and chats. Once the hub finds something for you, it shows up here and you can snooze, move or complete it." action={<div className="ds-cases"><Button size="sm" variant="filled">New task</Button><Button size="sm" variant="filled">Learn more</Button></div>} /></Panel>,
  'skeleton-rows': () => <Panel padding="sm"><Skeleton rows={3} /></Panel>,
  'undo-snack': () => <div className="as-snack ds-static-snack"><span>Task done</span><Button size="sm" variant="plain">Undo</Button></div>,
  'confirm-reversible': () => (
    <Panel title="Mark this task as done?">
      <p className="ds-template-meta">You can reopen it later from the Done list.</p>
      <div className="ds-cases"><Button>Cancel</Button><Button variant="filled">OK</Button></div>
    </Panel>
  ),
  'template-list': TemplateList,
  'template-detail': TemplateDetail,
  'template-settings': TemplateSettings,
  'template-sheet': TemplateSheet,
  'settings-prose': () => (
    <Panel title="Autopilot">
      <p className="ds-template-meta">Autopilot answers Slack messages for you while you are away. It reads each message, decides whether it can answer, and drafts a reply in your voice.</p>
      <div className="ds-cases"><Chip on>Away</Chip><Chip>Always</Chip><Chip>Off</Chip></div>
    </Panel>
  ),
  'sheet-many-actions': () => (
    <div className="as-sheet ds-static-sheet">
      <div className="sheet-handle" />
      <h2 className="ds-template-title">Snooze</h2>
      <div className="ds-cases"><Button variant="filled">Later today</Button><Button variant="filled">Tomorrow</Button><Button variant="filled">Next week</Button><Button variant="filled">Pick a date</Button></div>
    </div>
  ),
};

import { useState, type ComponentType, type ReactNode } from 'react';
import {
  Badge,
  Dialog,
  Button,
  IconButton,
  EmptyState,
  FilterChip,
  Heading,
  Inline,
  ListRow,
  Loading,
  MenuItem,
  MenuSeparator,
  SearchBox,
  SectionHeader,
  ShowAll,
  Skeleton,
  Spinner,
  Stack,
  TabPanel,
  Tabs,
  Text,
  Toast,
} from '../../ui';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

// Live examples for the ```do and ```dont blocks of docs/design/*.md, by the id after "example:".
// Don't examples break one rule each and use ds-bad-* classes in design.css for the broken part.

const Menu = ({ icons }: { icons: 'all' | 'some' }) => (
  <div className="ui-menu ds-static-menu">
    <MenuItem icon="edit">Rename</MenuItem>
    <MenuItem icon={icons === 'all' ? 'copy' : undefined}>Copy link</MenuItem>
    <MenuItem icon={icons === 'all' ? 'clock' : undefined}>Snooze</MenuItem>
    <MenuSeparator />
    <MenuItem icon="trash" danger>
      Delete
    </MenuItem>
  </div>
);

const ROWS = [
  'Prep the planning meeting',
  'Reply to Kari',
  'Book the Bergen trip',
  'Review the spec',
  'Pay the electricity bill',
  'Renew the passport',
  'Call the dentist',
  'Water the plants',
];

const chevron = (
  <Text as="span" tone="muted" aria-hidden="true">
    ›
  </Text>
);

// Page templates (docs/design/templates.md), built from the real components; the e2e captures each [data-template].
function Template({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Stack gap="12" className="ds-template" data-template={name}>
      {children}
    </Stack>
  );
}

export function TemplateList() {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('open');
  return (
    <Template name="list">
      <Inline justify="between">
        <Heading>Tasks</Heading>
        <Button small icon="add">
          New
        </Button>
      </Inline>
      <Tabs
        id="template-list"
        label="Tasks"
        items={[
          { id: 'open', label: 'Open' },
          { id: 'done', label: 'Done' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <SearchBox value={query} onChange={setQuery} label="Search tasks" />
      <TabPanel tabs="template-list" id={tab}>
        {tab === 'open' ? (
          <Stack gap="12">
            <div>
              <SectionHeader label="Today" count={ROWS.length} />
              <div className="ds-list">
                {ROWS.slice(0, 5).map((t) => (
                  <ListRow size="nav" key={t} label={t} description="Today" onClick={noop} tabIndex={0} />
                ))}
                <ShowAll count={ROWS.length} onClick={noop} />
              </div>
            </div>
            <div>
              <SectionHeader label="Tomorrow" count={2} />
              <div className="ds-list">
                <ListRow size="nav" label="Send the release notes" description="09:00" onClick={noop} tabIndex={0} />
                <ListRow size="nav" label="Sort travel receipts" description="Wed" onClick={noop} tabIndex={0} />
              </div>
            </div>
          </Stack>
        ) : (
          <div className="ds-list">
            <EmptyState size="sm" icon="checklist" title="No done tasks yet" />
          </div>
        )}
      </TabPanel>
    </Template>
  );
}

export function TemplateDetail() {
  return (
    <Template name="detail">
      <Inline justify="between">
        <Heading>Planning meeting</Heading>
        <IconButton icon="kebab-horizontal" label="More" />
      </Inline>
      <Text tone="muted">Tue 10:00 · Room 4 · 6 people</Text>
      <div>
        <Button variant="primary">Prep</Button>
      </div>
      <div>
        <SectionHeader label="Agenda" count={3} />
        <div className="ds-list">
          <ListRow size="nav" label="Q1 budget" description="Kari" />
          <ListRow size="nav" label="Offsite venue" description="Ola" />
          <ListRow size="nav" label="Hiring plan" description="You" />
        </div>
      </div>
      <div>
        <SectionHeader label="Actions" count={1} />
        <div className="ds-list">
          <ListRow
            size="nav"
            label="Share the outline of the two sessions"
            description="Due Fri"
            trailing={<Badge status="waiting" />}
            onClick={noop}
            tabIndex={0}
          />
        </div>
      </div>
      <div className="ds-list">
        <ListRow
          size="nav"
          label="Past meetings"
          description="12 in this series"
          trailing={chevron}
          onClick={noop}
          tabIndex={0}
        />
      </div>
    </Template>
  );
}

export function TemplateSettings() {
  return (
    <Template name="settings">
      <Heading>Settings</Heading>
      <div>
        <SectionHeader label="Codex" />
        <div className="ds-list">
          <ListRow size="nav" label="Autopilot" description="Away" trailing={chevron} onClick={noop} tabIndex={0} />
          <ListRow
            size="nav"
            label="Notifications"
            description="DMs and 3 channels"
            trailing={chevron}
            onClick={noop}
            tabIndex={0}
          />
          <ListRow
            size="nav"
            label="Working hours"
            description="08:00 to 16:00"
            trailing={chevron}
            onClick={noop}
            tabIndex={0}
          />
        </div>
      </div>
      <div>
        <SectionHeader label="Appearance" />
        <div className="ds-list">
          <ListRow size="nav" label="Theme" description="System" trailing={chevron} onClick={noop} tabIndex={0} />
          <ListRow size="nav" label="Text size" description="Default" trailing={chevron} onClick={noop} tabIndex={0} />
        </div>
      </div>
    </Template>
  );
}

export function TemplateSheet() {
  return (
    <Template name="sheet">
      <div className="ui-dialog ui-dialog-bare ds-static-sheet">
        <Inline gap="8">
          <IconButton icon="arrow-left" label="Back" />
          <Heading>Snooze</Heading>
        </Inline>
        <div className="ds-list">
          <ListRow size="nav" label="Later today" description="16:00" onClick={noop} tabIndex={0} />
          <ListRow size="nav" label="Tomorrow" description="Wed 09:00" onClick={noop} tabIndex={0} />
          <ListRow size="nav" label="Next week" description="Mon 09:00" onClick={noop} tabIndex={0} />
        </div>
        <Button variant="primary">Pick a date</Button>
      </div>
    </Template>
  );
}

export const TEMPLATES = {
  list: TemplateList,
  detail: TemplateDetail,
  settings: TemplateSettings,
  sheet: TemplateSheet,
};

export const EXAMPLES: Record<string, ComponentType> = {
  'calm-row': () => (
    <div className="ds-list">
      <ListRow size="nav" label="Autopilot" description="Away" />
    </div>
  ),
  'loud-row': () => (
    <div className="ds-list">
      <ListRow
        size="nav"
        className="ds-bad-loud"
        label="AUTOPILOT"
        description="Currently set to away"
        trailing={<FilterChip on>Away</FilterChip>}
      />
    </div>
  ),
  'one-primary': () => (
    <Inline gap="8" wrap>
      <Button variant="primary">Save</Button>
      <Button>Cancel</Button>
    </Inline>
  ),
  'many-primaries': () => (
    <Inline gap="8" wrap>
      <Button variant="primary">Save</Button>
      <Button variant="primary">Preview</Button>
      <Button variant="primary">Cancel</Button>
    </Inline>
  ),
  'space-groups': () => (
    <Stack gap="12">
      <div>
        <SectionHeader label="Today" />
        <ListRow size="nav" label="Reply to Kari" description="14:20" />
        <ListRow size="nav" label="Review the spec" description="16:00" />
      </div>
      <div>
        <SectionHeader label="Tomorrow" />
        <ListRow size="nav" label="Book the Bergen trip" description="Tue" />
      </div>
    </Stack>
  ),
  'boxed-groups': () => (
    <div className="ds-list">
      <SectionHeader label="Tasks" />
      <div className="ds-list">
        <SectionHeader label="Today" />
        <ListRow size="nav" label="Reply to Kari" description="14:20" />
        <ListRow size="nav" label="Review the spec" description="16:00" />
      </div>
      <div className="ds-list">
        <SectionHeader label="Tomorrow" />
        <ListRow size="nav" label="Book the Bergen trip" description="Tue" />
      </div>
    </div>
  ),
  'status-badges': () => (
    <div className="ds-list">
      <ListRow
        size="nav"
        label="Reply to Kari"
        description="someone else answered"
        trailing={<Badge status="skipped" />}
      />
      <ListRow size="nav" label="Weekly digest" description="09:00" trailing={<Badge status="failed" />} />
    </div>
  ),
  'status-prose': () => (
    <div className="ds-list">
      <ListRow
        size="nav"
        label="Reply to Kari"
        description="This reply was skipped because someone else already answered the thread"
      />
      <ListRow
        size="nav"
        label="Weekly digest"
        description="Unfortunately the digest could not be generated this morning"
      />
    </div>
  ),
  'colour-only': () => (
    <div className="ds-list">
      <ListRow
        size="nav"
        label="Reply to Kari"
        description="14:20"
        trailing={<span className="ds-bad-dot ds-bad-dot-ok" />}
      />
      <ListRow
        size="nav"
        label="Weekly digest"
        description="09:00"
        trailing={<span className="ds-bad-dot ds-bad-dot-err" />}
      />
    </div>
  ),
  'two-sizes': () => (
    <div className="ds-list">
      <ListRow size="nav" label="Planning meeting" description="10:00 · Room 4 · 6 people" />
      <ListRow size="nav" label="Reply to Kari" description="14:20" />
    </div>
  ),
  'many-sizes': () => (
    <div className="ds-bad-sizes">
      <h3>Planning meeting</h3>
      <h4>10:00</h4>
      <p>Room 4</p>
      <small>6 people</small>
    </div>
  ),
  'muted-meta': () => (
    <div className="ds-list">
      <ListRow size="nav" label="Notifications" description="DMs and 3 channels" />
    </div>
  ),
  'muted-title': () => (
    <div className="ds-list">
      <ListRow size="nav" className="ds-bad-muted" label="Notifications" description="DMs and 3 channels" />
    </div>
  ),
  'icon-labelled': () => (
    <Inline gap="8" wrap>
      <IconButton icon="trash" label="Delete" />
      <IconButton icon="copy" label="Copy link" />
    </Inline>
  ),
  'icon-unlabelled': () => (
    <Inline gap="8" wrap>
      <Button icon="trash" />
      <Button icon="copy" />
    </Inline>
  ),
  'menu-icons-all': () => <Menu icons="all" />,
  'menu-icons-some': () => <Menu icons="some" />,
  'folded-list': () => (
    <div className="ds-list">
      {ROWS.slice(0, 5).map((t) => (
        <ListRow size="nav" key={t} label={t} description="Today" />
      ))}
      <ShowAll count={ROWS.length} onClick={noop} />
    </div>
  ),
  'long-list': () => (
    <div className="ds-list">
      {ROWS.map((t) => (
        <ListRow size="nav" key={t} label={t} description="Today" />
      ))}
    </div>
  ),
  'spinner-with-text': () => <Loading text="Loading tasks…" />,
  'spinner-alone': () => <Spinner />,
  'contrast-text': () => (
    <div className="ds-list">
      <ListRow size="nav" label="Weekly digest" description="Sent · 09:00" />
    </div>
  ),
  'contrast-faint': () => (
    <div className="ds-list">
      <ListRow size="nav" className="ds-bad-faint" label="Weekly digest" description="Sent · 09:00" />
    </div>
  ),
  'empty-one-line': () => (
    <div className="ds-list">
      <EmptyState
        size="sm"
        icon="checklist"
        title="No tasks today"
        action={
          <Button small variant="primary">
            New task
          </Button>
        }
      />
    </div>
  ),
  'empty-prose': () => (
    <div className="ds-list">
      <EmptyState
        size="sm"
        icon="checklist"
        title="You don't have any tasks yet."
        hint="Tasks are created from meetings, Slack and chats. Once the hub finds something for you, it shows up here and you can snooze, move or complete it."
        action={
          <Inline gap="8" wrap>
            <Button small variant="primary">
              New task
            </Button>
            <Button small variant="primary">
              Learn more
            </Button>
          </Inline>
        }
      />
    </div>
  ),
  'skeleton-rows': () => (
    <div className="ds-list">
      <Skeleton rows={3} />
    </div>
  ),
  'undo-snack': () => <Toast inline text="Task done" action="Undo" />,
  'confirm-reversible': () => (
    <Dialog
      modal={false}
      title="Mark this task as done?"
      detail="You can reopen it later from the Done list."
      onClose={noop}
      actions={
        <>
          <Button>Cancel</Button>
          <Button variant="primary">OK</Button>
        </>
      }
    />
  ),
  'template-list': TemplateList,
  'template-detail': TemplateDetail,
  'template-settings': TemplateSettings,
  'template-sheet': TemplateSheet,
  'settings-prose': () => (
    <div className="ds-list">
      <SectionHeader label="Autopilot" />
      <Text tone="muted">
        Autopilot answers Slack messages for you while you are away. It reads each message, decides whether it can
        answer, and drafts a reply in your voice.
      </Text>
      <Inline gap="8" wrap>
        <FilterChip on>Away</FilterChip>
        <Button small>Always</Button>
        <Button small>Off</Button>
      </Inline>
    </div>
  ),
  'sheet-many-actions': () => (
    <div className="ui-dialog ui-dialog-bare ds-static-sheet">
      <Heading>Snooze</Heading>
      <Inline gap="8" wrap>
        <Button variant="primary">Later today</Button>
        <Button variant="primary">Tomorrow</Button>
        <Button variant="primary">Next week</Button>
        <Button variant="primary">Pick a date</Button>
      </Inline>
    </div>
  ),
};

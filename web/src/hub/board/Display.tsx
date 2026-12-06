import { useRef, useState } from 'react';
import {
  repoName,
  type BoardView,
  type Field,
  type Layout,
  type Order,
  type Period,
  type Rows,
} from '../../../../shared/board/board';
import {
  Button,
  FilterChip,
  FormRow,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  SectionHeader,
  SegmentedControl,
  Select,
} from '../../ui';

const FIELD_LABEL: Record<Field, string> = {
  repo: 'Repo',
  priority: 'Priority',
  spec: 'Spec progress',
  tokens: 'Tokens',
  pr: 'Pull request',
  tags: 'Tags',
  created: 'Created',
};
const FIELD_ORDER: Field[] = ['repo', 'priority', 'spec', 'tokens', 'pr', 'tags', 'created'];

// One Display menu holds every view choice; each change saves the view for every device.
// In a narrow pane the trigger is an icon button, so the header keeps room for the title and the repo filter.
export function Display({
  view,
  save,
  compact,
}: {
  view: BoardView;
  save: (patch: Partial<BoardView>) => void;
  compact?: boolean;
}) {
  const toggle = (f: Field) =>
    save({ fields: view.fields.includes(f) ? view.fields.filter((x) => x !== f) : [...view.fields, f] });
  return (
    <Popover
      label="Display"
      placement="bottom-end"
      width={320}
      className="bd-display"
      trigger={(t) =>
        compact ? (
          <IconButton {...t} icon="settings" label="Display" />
        ) : (
          <Button {...t} small variant="ghost" icon="settings">
            Display
          </Button>
        )
      }
    >
      <SegmentedControl<Layout>
        block
        label="Layout"
        value={view.layout}
        onChange={(layout) => save({ layout })}
        options={[
          { value: 'board', label: 'Board' },
          { value: 'list', label: 'List' },
        ]}
      />
      <FormRow label="Rows">
        <Select
          aria-label="Rows"
          size="sm"
          value={view.rows}
          onChange={(e) => save({ rows: e.target.value as Rows })}
          options={[
            { value: 'none', label: 'None' },
            { value: 'repo', label: 'Repo' },
          ]}
        />
      </FormRow>
      <FormRow label="Ordering">
        <Select
          aria-label="Ordering"
          size="sm"
          value={view.order}
          onChange={(e) => save({ order: e.target.value as Order })}
          options={[
            { value: 'manual', label: 'Manual' },
            { value: 'priority', label: 'Priority' },
            { value: 'newest', label: 'Newest' },
          ]}
        />
      </FormRow>
      <FormRow label="Completed">
        <Select
          aria-label="Completed"
          size="sm"
          value={view.period}
          onChange={(e) => save({ period: e.target.value as Period })}
          options={[
            { value: 'week', label: 'This week' },
            { value: 'month', label: 'This month' },
            { value: 'all', label: 'All' },
          ]}
        />
      </FormRow>
      <SectionHeader label="Card fields" />
      <div className="bd-fields">
        {FIELD_ORDER.map((f) => (
          <FilterChip key={f} on={view.fields.includes(f)} onClick={() => toggle(f)}>
            {FIELD_LABEL[f]}
          </FilterChip>
        ))}
      </div>
    </Popover>
  );
}

// The repo filter: All repos, then each repo the cards use; saved in the view.
export function RepoFilter({
  repos,
  value,
  onChange,
}: {
  repos: string[];
  value: string | null;
  onChange: (repo: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pick = (r: string | null) => {
    setOpen(false);
    onChange(r);
  };
  return (
    <>
      <Button
        ref={btn}
        small
        variant="ghost"
        icon="repo"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {value ? repoName(value) : 'All repos'}
      </Button>
      {open && (
        <Menu trigger={btn} onClose={() => setOpen(false)}>
          <MenuItem icon={value ? undefined : 'check'} onClick={() => pick(null)}>
            All repos
          </MenuItem>
          {repos.length > 0 && <MenuSeparator />}
          {repos.map((r) => (
            <MenuItem key={r} icon={value === r ? 'check' : undefined} onClick={() => pick(r)}>
              {repoName(r)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

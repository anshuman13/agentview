import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ChatEvent } from '../../../shared/protocol';
import { getState, useStore } from '../app/store';
import { Button, IconButton, EmptyState, LoadingBar, Menu, MenuItem, MenuSeparator, SearchBox } from '../ui';
import { Icon } from '../ui/Icon';
import { useCan } from '../chat/useCan';
import { ago, save, stored, useTick } from '../ui/util';
import {
  accountGroup,
  filterCounts,
  groupKey,
  hideKey,
  mcpCalls,
  mcpList,
  mcpMatches,
  rowKey,
  noMatchText,
  SHOWS,
  slug,
  validFilter,
  whereLabel,
  type Group,
  type McpFilter,
  type Row,
} from './mcpHelpers';
import { mcpRows } from './mcpRows';
import { useMcpGroups, useMcpProbe } from './useMcpPage';
import { Detail } from './McpDetail';
import { SetupButton } from './SetupButton';
import { ServiceRow } from './McpServiceRow';
import { openConnectors } from './mcpActions';
import { askChat } from '../chat/chatActions';
import { providerLabel } from '../../../shared/workspace/providers';
import { setupPrompt } from '../../../shared/build/setupPrompt';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';
import '../styles/features/mcp.css';

const FILTER = 'agentview.mcp.filter';
const toolKeys = new WeakMap<readonly ChatEvent[], string>();

function toolKeyOf(events: readonly ChatEvent[]): string {
  let key = toolKeys.get(events);
  if (key === undefined) {
    const n = events.reduce((n, e) => n + (e.kind === 'tool_use' || e.kind === 'tool_result' ? 1 : 0), 0);
    key = `${events[0]?.id}:${n}`;
    toolKeys.set(events, key);
  }
  return key;
}
const ALL: McpFilter = { show: 'all', where: 'all' };

// The funnel menu of Claude's Connectors page: what to show, then where it comes from, each with a count and a check on the current one.
// Claude's Add button with a chevron: add a server through the chat, or a claude.ai connector on claude.ai.
function AddMenu({ claudeAi, account }: { claudeAi: boolean; account?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
  const provider = useStore((s) => s.session.provider);
  const cwd = useStore((s) => s.session.cwd);
  return (
    <span ref={trigger} className="mcp-add">
      <Button variant="primary" icon="add" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Add
        <Icon name="chevron-down" small />
      </Button>
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <MenuItem
            icon="terminal"
            onClick={() => {
              setOpen(false);
              askChat(
                setupPrompt(
                  'mcp',
                  cwd.split('/').pop() ?? '',
                  provider === 'codex' ? 'codex mcp add' : 'claude mcp add',
                ),
              );
            }}
          >
            Add MCP server with {providerLabel(provider)}
          </MenuItem>
          {claudeAi && (
            <MenuItem
              icon="globe"
              onClick={() => {
                setOpen(false);
                void openConnectors(account);
              }}
            >
              Add claude.ai connector
            </MenuItem>
          )}
        </Menu>
      )}
    </span>
  );
}

function FilterMenu({
  counts,
  filter,
  onChange,
}: {
  counts: ReturnType<typeof filterCounts>;
  filter: McpFilter;
  onChange: (f: McpFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const narrowed = filter.show !== 'all' || filter.where !== 'all';
  const item = (on: boolean, label: string, pick: () => void) => (
    <MenuItem
      key={label}
      className="mcp-fitem"
      aria-checked={on}
      role="menuitemradio"
      onClick={() => {
        pick();
        setOpen(false);
      }}
    >
      <span className="l">{label}</span>
      {on ? <Icon name="check" small /> : <span className="ck" />}
    </MenuItem>
  );
  return (
    <div className="mcp-filter">
      <IconButton
        ref={trigger}
        icon="list-filter"
        label="Filter"
        toolbar
        on={narrowed}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <Menu trigger={trigger} onClose={() => setOpen(false)}>
          <div className="mcp-fhead">Show</div>
          {counts.show.map(([k]) =>
            item(filter.show === k, SHOWS.find(([s]) => s === k)?.[1] ?? k, () => onChange({ ...filter, show: k })),
          )}
          {counts.where.length > 2 && (
            <>
              <MenuSeparator />
              <div className="mcp-fhead">Source</div>
              {counts.where.map(([k]) =>
                item(filter.where === k, whereLabel(k), () => onChange({ ...filter, where: k })),
              )}
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

export function McpPage() {
  const mcp = useStore((s) => s.session.mcp);
  const account = useStore((s) => s.session.account);
  const id = useStore((s) => s.session.id);
  const provider = useStore((s) => s.session.provider);
  const toolKey = useStore((s) => toolKeyOf(s.events));
  const connectors = useCan('connectors');
  const { probed, busy, at, error, groups: connectorGroups, load, toggle } = useMcpProbe(account, id, connectors);
  const { groups, setGroup } = useMcpGroups();
  const [sel, setSel] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  useTick(15000);

  const rows = useMemo(
    () => mcpRows(probed, mcp, account, connectorGroups, connectors),
    [probed, mcp, account, connectorGroups, connectors],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: recounts calls when the tool events change; it reads them from the store
  const usage = useMemo(() => mcpCalls(getState().events), [toolKey]);
  const usageOf = (r: Row) => usage.get(slug(r.name));
  const current = rows.find((r) => rowKey(r) === sel) ?? null;
  const groupOf = (r: Row): Group =>
    r.account ? accountGroup(r.account) : groups[groupKey(r)] === 'personal' ? 'personal' : 'work';
  const hidden = (r: Row) => groups[hideKey({ name: groupKey(r) })] === 'hidden';
  const [saved, setSaved] = useState<McpFilter>(() => ({ ...ALL, ...stored<Partial<McpFilter>>(FILTER, {}) }));
  const setFilter = (f: McpFilter) => {
    setSaved(f);
    save(FILTER, f);
  };
  const searched = useMemo(() => rows.filter((r) => mcpMatches(r, query)), [rows, query]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hidden only reads groups, which is listed
  const counts = useMemo(() => filterCounts(searched, saved, hidden), [searched, saved, groups]);
  const filter = validFilter(saved, counts);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hidden only reads groups, and only the filter fields used are listed
  const list = useMemo(() => mcpList(searched, filter, hidden), [searched, filter.show, filter.where, groups]);
  const narrowed = query.trim() !== '' || filter.show !== 'all' || filter.where !== 'all';
  const close = () => {
    const key = sel;
    flushSync(() => setSel(null));
    const row = key ? document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) : null;
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  };

  return (
    <div className="mcp-page">
      <div className="mcp-main wk">
        <div className="wk-scroll">
          <div className="mt-page">
            {current ? (
              <Detail
                row={current}
                usage={usageOf(current)}
                group={groupOf(current)}
                onGroup={(to) => setGroup(groupKey(current), to)}
                hidden={hidden(current)}
                onHide={() => setGroup(hideKey({ name: groupKey(current) }), hidden(current) ? 'shown' : 'hidden')}
                onClose={close}
                onToggle={toggle}
              />
            ) : (
              <>
                {error && (
                  <div className="mcp-error" role="alert">
                    <Icon name="error" small /> {error}
                  </div>
                )}
                {probed !== null && rows.length === 0 && (
                  <EmptyState
                    look="line"
                    title="No MCP servers yet"
                    action={
                      <SetupButton kind="mcp" mcpCommand={provider === 'codex' ? 'codex mcp add' : 'claude mcp add'} />
                    }
                  />
                )}
                {!connectors && (
                  <div className="muted">Connectors are not available in {providerLabel(provider)} chats</div>
                )}
                {(rows.length > 0 || (probed === null && !error)) && (
                  <div className="mcp-bar">
                    <h2>MCP servers</h2>
                    <SearchBox value={query} onChange={setQuery} label="Search" />
                    <FilterMenu counts={counts} filter={filter} onChange={setFilter} />
                    <IconButton
                      icon="refresh"
                      label={busy ? 'Checking' : at ? `Check again (checked ${ago(at, ' ago')})` : 'Check'}
                      toolbar
                      spin={busy}
                      disabled={busy}
                      onClick={() => load(true)}
                    />
                    <AddMenu claudeAi={provider === 'claude'} account={account} />
                  </div>
                )}
                {probed === null && !error && !rows.length && <LoadingBar label="Loading servers" />}
                {narrowed && !list.length && (
                  <div className="mcp-nomatch">
                    {noMatchText(query)}
                    {filter.show !== 'all' || filter.where !== 'all' ? (
                      <Button
                        variant="ghost"
                        small
                        onClick={() => {
                          setQuery('');
                          setFilter(ALL);
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : null}
                  </div>
                )}
                {list.length > 0 && (
                  <div className="mcp-table" role="table" aria-label="MCP servers">
                    {/* biome-ignore lint/a11y/useFocusableInteractive: the header row of a static table, not a grid */}
                    <div className="mcp-tr mcp-th" role="row">
                      {/* biome-ignore lint/a11y/useFocusableInteractive: a column header of a static table, not a grid */}
                      <span role="columnheader">Server</span>
                      {/* biome-ignore lint/a11y/useFocusableInteractive: a column header of a static table, not a grid */}
                      <span role="columnheader" className="c-type">
                        Type
                      </span>
                      {/* biome-ignore lint/a11y/useFocusableInteractive: a column header of a static table, not a grid */}
                      <span role="columnheader" className="c-src">
                        Source
                      </span>
                      {/* biome-ignore lint/a11y/useFocusableInteractive: a column header of a static table, not a grid */}
                      <span role="columnheader" className="c-st">
                        Status
                      </span>
                      <span />
                    </div>
                    {list.map((r) => (
                      <ServiceRow
                        key={rowKey(r)}
                        row={r}
                        usage={usageOf(r)}
                        onPick={() => setSel(rowKey(r))}
                        group={groupOf(r)}
                        onGroup={(to) => setGroup(groupKey(r), to)}
                        onHide={() => setGroup(hideKey({ name: groupKey(r) }), hidden(r) ? 'shown' : 'hidden')}
                        isHidden={hidden(r)}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

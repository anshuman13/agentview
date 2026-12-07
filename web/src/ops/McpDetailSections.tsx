import { useEffect, useRef, useState } from 'react';
import { ACCOUNT_LABEL, type Account } from '../../../shared/protocol';
import { send } from '../app/store';
import { Icon } from '../ui/Icon';
import {
  CopyButton,
  Button,
  IconButton,
  EmptyState,
  Menu,
  MenuItem,
  SectionHeader,
  SegmentedControl,
  TextField,
  Tooltip,
} from '../ui';
import { ServerIcon, StatusCell } from './McpServiceRow';
import { openConnectors, use } from './mcpActions';
import {
  runnable,
  scopeInfo,
  shortName,
  toolGroups,
  toolInputParts,
  usageText,
  type Group,
  type Row,
  type Usage,
} from './mcpHelpers';
import { CallRow } from './McpCallRow';
import type { McpDetailState } from './mcpLogic';
import { AddToChat, ClaudeAiLogin, Login } from './McpLogin';
import { RunForm } from './McpRunForm';
import { Code } from '../ui/code/codeHighlight';

const GROUPS = [
  { value: 'work' as Group, label: 'Work' },
  { value: 'personal' as Group, label: 'Personal' },
];

// Name, status, the action buttons and the More menu.
export function DetailHead({
  row,
  st,
  label,
  canEdit,
  group,
  onGroup,
  hidden,
  onHide,
  onToggle,
}: {
  row: Row;
  st: McpDetailState;
  label: string;
  canEdit: boolean;
  group: Group;
  onGroup: (g: Group) => void;
  hidden: boolean;
  onHide: () => void;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const url = row.command?.startsWith('http');
  const connector = row.connector;
  return (
    <div className="mcp-detail-head">
      <ServerIcon row={row} />
      <h2 className="mcp-detail-name">{shortName(row.name)}</h2>
      <span className="mcp-detail-st">
        <StatusCell row={row} />
        {row.version && <span className="muted mono"> v{row.version}</span>}
      </span>
      <span className="spacer" />
      <div className="mcp-detail-acts">
        {st.login &&
          (st.login === 'claudeai' ? (
            <ClaudeAiLogin name={row.name} live={Boolean(row.live)} account={row.account} />
          ) : (
            <Login name={row.name} live={Boolean(row.live)} />
          ))}
        {st.reconnect && (
          <Button icon="debug-restart" onClick={() => send({ type: 'mcp_reconnect', name: row.name })}>
            Reconnect in chat
          </Button>
        )}
        {st.toggle === 'enable' && (
          <Button icon="debug-start" onClick={() => send({ type: 'mcp_toggle', name: row.name, enabled: true })}>
            Enable
          </Button>
        )}
        {st.toggle === 'disable' && (
          <Button icon="circle-slash" onClick={() => send({ type: 'mcp_toggle', name: row.name, enabled: false })}>
            Disable for this chat
          </Button>
        )}
        {st.use && (
          <Tooltip text={`Ask ${label} to use this server in your next message`}>
            <Button icon="comment" onClick={() => use(row.name)}>
              Add to chat
            </Button>
          </Tooltip>
        )}
        {canEdit && !row.live && !row.account && <AddToChat name={row.name} />}
        {st.manage && (
          <Button icon="key" onClick={() => openConnectors(row.account)}>
            Manage on claude.ai
          </Button>
        )}
        {row.connector?.signInUrl && (
          <a className="bt bt-secondary" href={row.connector.signInUrl} target="_blank" rel="noreferrer">
            <Icon name="key" small />
            <span className="bt-label">Sign in</span>
          </a>
        )}
        {connector && (
          <Button
            icon={connector.enabled ? 'circle-slash' : 'debug-start'}
            onClick={() => onToggle(connector.id, !connector.enabled)}
          >
            {connector.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        )}
        {url && (
          <a className="bt bt-secondary" href={row.command} target="_blank" rel="noreferrer">
            <Icon name="link-external" small />
            <span className="bt-label">Open URL</span>
          </a>
        )}
      </div>
      <IconButton
        ref={more}
        icon="kebab-horizontal"
        label="More"
        toolbar
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((v) => !v)}
      />
      {menu && (
        <Menu trigger={more} onClose={() => setMenu(false)}>
          <MenuItem
            icon={hidden ? 'eye' : 'eye-closed'}
            onClick={() => {
              setMenu(false);
              onHide();
            }}
          >
            {hidden ? 'Show' : 'Hide'}
          </MenuItem>
          {!row.account && (
            <MenuItem
              icon="arrow-swap"
              onClick={() => {
                setMenu(false);
                onGroup(group === 'work' ? 'personal' : 'work');
              }}
            >
              Move to {group === 'work' ? 'Personal' : 'Work'}
            </MenuItem>
          )}
        </Menu>
      )}
    </div>
  );
}

// Command line, edit hint and the key/value list (error, env, source, account or group).
export function DetailInfo({
  row,
  st,
  canEdit,
  group,
  onGroup,
}: {
  row: Row;
  st: McpDetailState;
  canEdit: boolean;
  group: Group;
  onGroup: (g: Group) => void;
}) {
  const [, scope, where] = scopeInfo(row.scope ?? 'other');
  return (
    <>
      {row.command && (
        <div className="mcp-detail-cmd mono">
          {row.command}
          <CopyButton text={row.command} label="Copy command" />
        </div>
      )}
      {!canEdit && !row.connector && <div className="muted">Edit ~/.codex/config.toml, then Reconnect</div>}
      <dl className="mcp-kv">
        {st.showError && (
          <>
            <dt>Error</dt>
            <dd className="bad mono wrap">{row.error}</dd>
          </>
        )}
        {row.env && (
          <>
            <dt>Env</dt>
            <dd className="mono wrap">{row.env.join('  ')}</dd>
          </>
        )}
        {row.source ? (
          <>
            <dt>From</dt>
            <dd>{row.source}</dd>
          </>
        ) : (
          <>
            <dt>From</dt>
            <dd>
              {scope}
              {where ? <span className="muted mono"> · {where}</span> : null}
            </dd>
          </>
        )}
        <dt>In chat</dt>
        <dd>{st.inChat}</dd>
        {row.account ? (
          <>
            <dt>Account</dt>
            <dd>{ACCOUNT_LABEL[row.account as Account] ?? row.account} Claude account</dd>
          </>
        ) : (
          <>
            <dt>Group</dt>
            <dd>
              <SegmentedControl
                label="Group"
                options={GROUPS}
                value={group}
                onChange={(g) => g !== group && onGroup(g)}
              />
            </dd>
          </>
        )}
      </dl>
    </>
  );
}

export function DetailUsage({ usage }: { usage: Usage }) {
  return (
    <>
      <SectionHeader label="Used in this chat" meta={usageText(usage)} />
      <div className="mcp-calls">
        {[...usage.calls].reverse().map((c) => (
          <CallRow key={c.id} call={c} />
        ))}
      </div>
    </>
  );
}

// Tools list with its filter, collapsible groups, run form and description expansion; resets when the server changes.
export function DetailTools({ row, st, label }: { row: Row; st: McpDetailState; label: string }) {
  const [q, setQ] = useState('');
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const [run, setRun] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // biome-ignore lint/correctness/useExhaustiveDependencies: row.name is the trigger: another server clears the search
  useEffect(() => {
    setQ('');
    setRun(null);
    setExpanded(new Set());
  }, [row.name]);
  const tools = (row.tools ?? []).filter(
    (t) =>
      !q ||
      t.name.toLowerCase().includes(q.toLowerCase()) ||
      t.title?.toLowerCase().includes(q.toLowerCase()) ||
      t.description?.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="mcp-tools">
      {row.tools?.length ? (
        <div className="mcp-tools-head">
          <h3>Tools</h3>
          {row.tools.length > 6 && (
            <TextField
              bare
              className="mcp-tool-filter ui-text"
              placeholder="Filter tools"
              aria-label="Filter tools"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              spellCheck={false}
            />
          )}
        </div>
      ) : null}
      {tools.length > 0 &&
        toolGroups(tools).map(([name, list]) => (
          <div key={name} className="mcp-tool-group">
            <SectionHeader
              label={name}
              count={list.length}
              open={!shut.has(name)}
              onToggle={() =>
                setShut((s) => {
                  const n = new Set(s);
                  if (!n.delete(name)) n.add(name);
                  return n;
                })
              }
            />
            {!shut.has(name) && (
              <>
                {list.map((t) => (
                  <div key={t.name} className={`mcp-tool ${run === t.name ? 'open' : ''}`}>
                    <div className="t">
                      <Tooltip text={t.title ? t.name : undefined}>
                        <span className="n">{t.title || t.name}</span>
                      </Tooltip>
                      <span className="spacer" />
                      {t.inputSchema && runnable(row) && (
                        <IconButton
                          icon={run === t.name ? 'close' : 'play'}
                          className="mcp-insert"
                          on={run === t.name}
                          label={run === t.name ? 'Close' : 'Run this tool'}
                          onClick={() => setRun((r) => (r === t.name ? null : t.name))}
                        />
                      )}
                      {row.live && (
                        <IconButton
                          icon="comment"
                          className="mcp-insert"
                          label={`Ask ${label} to use ${t.name} in your next message`}
                          onClick={() => use(row.name, t.name)}
                        />
                      )}
                    </div>
                    {t.description && <div className={`d ${expanded.has(t.name) ? 'all' : ''}`}>{t.description}</div>}
                    {t.description && t.description.length > 140 && !expanded.has(t.name) && (
                      <Button
                        variant="ghost"
                        small
                        className="mcp-more"
                        onClick={() => setExpanded((m) => new Set(m).add(t.name))}
                      >
                        Show more
                      </Button>
                    )}
                    <ToolInputs schema={t.inputSchema} />
                    {run === t.name && <RunForm key={`${row.name}:${t.name}`} server={row.name} tool={t} />}
                  </div>
                ))}
              </>
            )}
          </div>
        ))}
      {row.tools && row.tools.length > 0 && tools.length === 0 && <EmptyState look="line" title="No tool matches" />}
      {!row.tools?.length && (
        <EmptyState
          look="line"
          title={
            st.noTools.hint ? (
              <>
                {st.noTools.title}. {st.noTools.hint}
              </>
            ) : (
              st.noTools.title
            )
          }
        />
      )}
    </div>
  );
}

type Schema = { properties?: Record<string, { type?: unknown; description?: string }>; required?: string[] };

// Claude's inputs line: "Takes 3 inputs: a, b, and c" opens to each input's type and description, then the raw schema.
function ToolInputs({ schema }: { schema?: Schema }) {
  const parts = toolInputParts(schema);
  if (!parts) return null;
  return (
    <details className="mcp-inputs">
      <summary>
        <Icon name="chevron-right" small />
        {/* biome-ignore lint/suspicious/noArrayIndexKey: input names in a fixed sentence, no state */}
        {parts.map((p, i) => (typeof p === 'string' ? p : <code key={i}>{p.name}</code>))}
      </summary>
      <dl className="mcp-input-list">
        {Object.entries(schema?.properties ?? {}).map(([name, p]) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
              {typeof p?.type === 'string' && <span className="ty">{p.type}</span>}
              {schema?.required?.includes(name) && <span className="ty">required</span>}
            </dt>
            {p?.description && <dd>{p.description}</dd>}
          </div>
        ))}
      </dl>
      <details className="mcp-raw">
        <summary>
          <Icon name="chevron-right" small />
          Raw schema
        </summary>
        <pre>
          <Code lang="json" text={JSON.stringify(schema, null, 2)} />
        </pre>
      </details>
    </details>
  );
}

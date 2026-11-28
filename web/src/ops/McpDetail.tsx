import { useEffect, useRef, useState } from 'react';
import { ACCOUNT_LABEL, MCP_BAD, type Account } from '../../../shared/protocol';
import { send, useStore } from '../app/store';
import { providerLabel } from '../../../shared/providers';
import { useCan } from '../chat/useCan';
import { Icon } from '../ui/Icon';
import { Button, Chip, IconButton } from '../ui/Button';
import { EmptyState } from '../ui/Panel';
import { Menu, MenuItem } from '../ui/Menu';
import { ServerIcon, StatusCell } from './McpServiceRow';
import { Section } from '../ui/Section';
import { openConnectors, use } from './mcpActions';
import { runnable, scopeInfo, shortName, toolGroups, toolInputParts, usageText, type Group, type Row, type Usage } from './mcpHelpers';
import { CallRow } from './McpCallRow';
import { AddToChat, ClaudeAiLogin, Login } from './McpLogin';
import { RunForm } from './McpRunForm';
import { Code } from '../ui/codeHighlight';

export function Detail({ row, usage, group, onGroup, hidden, onHide, onClose, onToggle }: { row: Row; usage?: Usage; group: Group; onGroup: (g: Group) => void; hidden: boolean; onHide: () => void; onClose: () => void; onToggle: (id: string, enabled: boolean) => void }) {
  const [, scope, where] = scopeInfo(row.scope ?? 'other');
  const label = providerLabel(useStore((s) => s.session.provider));
  const canEdit = useCan('mcpEdit');
  const connectors = useCan('connectors');
  const [q, setQ] = useState('');
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const [run, setRun] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => { setQ(''); setRun(null); setExpanded(new Set()); }, [row.name]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || t?.closest('input, textarea, select, [contenteditable]') || document.querySelector('[role=dialog], [role=menu]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const url = row.command?.startsWith('http');
  const tools = (row.tools ?? []).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()) || t.title?.toLowerCase().includes(q.toLowerCase()) || t.description?.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="mcp-detail" aria-label={shortName(row.name)}>
      <Button variant="quiet" size="sm" icon="arrow-left" className="mcp-back" onClick={onClose}>MCP servers</Button>
      <div className="mcp-detail-head">
        <ServerIcon row={row} />
        <h2 className="mcp-detail-name">{shortName(row.name)}</h2>
        <span className="mcp-detail-st"><StatusCell row={row} />{row.version && <span className="muted mono"> v{row.version}</span>}</span>
        <span className="spacer" />
        <div className="mcp-detail-acts">
          {canEdit && row.status === 'needs-auth' && (row.type === 'claudeai' ? <ClaudeAiLogin name={row.name} live={Boolean(row.live)} account={row.account} /> : <Login name={row.name} live={Boolean(row.live)} />)}
          {row.live && MCP_BAD.includes(row.status) && <Button icon="debug-restart" onClick={() => send({ type: 'mcp_reconnect', name: row.name })}>Reconnect in chat</Button>}
          {canEdit && row.live && row.status === 'disabled' && <Button icon="debug-start" onClick={() => send({ type: 'mcp_toggle', name: row.name, enabled: true })}>Enable</Button>}
          {canEdit && row.live && row.status !== 'disabled' && <Button icon="circle-slash" onClick={() => send({ type: 'mcp_toggle', name: row.name, enabled: false })}>Disable for this chat</Button>}
          {row.live && row.status === 'connected' && <Button icon="comment" onClick={() => use(row.name)} title={`Ask ${label} to use this server in your next message`}>Add to chat</Button>}
          {canEdit && !row.live && !row.account && <AddToChat name={row.name} />}
          {connectors && row.type === 'claudeai' && row.status !== 'needs-auth' && <Button icon="key" onClick={() => openConnectors(row.account)}>Manage on claude.ai</Button>}
          {row.connector?.signInUrl && <Button icon="key" href={row.connector.signInUrl} target="_blank" rel="noreferrer">Sign in</Button>}
          {row.connector && <Button icon={row.connector.enabled ? 'circle-slash' : 'debug-start'} onClick={() => onToggle(row.connector!.id, !row.connector!.enabled)}>{row.connector.enabled ? 'Turn off' : 'Turn on'}</Button>}
          {url && <Button icon="link-external" href={row.command} target="_blank" rel="noreferrer">Open URL</Button>}
        </div>
        <IconButton ref={more} icon="ellipsis" label="More" size="sm" onClick={() => setMenu((v) => !v)} />
        {menu && (
          <Menu trigger={more} onClose={() => setMenu(false)}>
            <MenuItem icon={hidden ? 'eye' : 'eye-closed'} onClick={() => { setMenu(false); onHide(); }}>{hidden ? 'Show' : 'Hide'}</MenuItem>
            {!row.account && <MenuItem icon="arrow-swap" onClick={() => { setMenu(false); onGroup(group === 'work' ? 'personal' : 'work'); }}>Move to {group === 'work' ? 'Personal' : 'Work'}</MenuItem>}
          </Menu>
        )}
      </div>
      {row.command && <div className="mcp-detail-cmd mono">{row.command}<IconButton icon="copy" label="Copy" size="sm" small onClick={() => void navigator.clipboard.writeText(row.command!)} /></div>}
      {!canEdit && !row.connector && <div className="muted">Edit ~/.codex/config.toml, then Reconnect</div>}
      <dl className="mcp-kv">
        {row.error && (row.live || row.status !== 'needs-auth') && <><dt>Error</dt><dd className="bad mono wrap">{row.error}</dd></>}
        {row.env && <><dt>Env</dt><dd className="mono wrap">{row.env.join('  ')}</dd></>}
        {row.source ? <><dt>From</dt><dd>{row.source}</dd></> : <><dt>From</dt><dd>{scope}{where ? <span className="muted mono"> · {where}</span> : null}</dd></>}
        <dt>In chat</dt><dd>{row.live ? 'Loaded' : 'Not loaded'}</dd>
        {row.account ? <><dt>Account</dt><dd>{ACCOUNT_LABEL[row.account as Account] ?? row.account} Claude account</dd></> : <>
          <dt>Group</dt>
          <dd className="mcp-seg">
            {(['work', 'personal'] as Group[]).map((g) => <Chip key={g} on={g === group} onClick={() => g !== group && onGroup(g)}>{g === 'work' ? 'Work' : 'Personal'}</Chip>)}
          </dd>
        </>}
      </dl>
      {usage && (
        <>
          <Section label="Used in this chat" count={usageText(usage)} />
          <div className="mcp-calls">{[...usage.calls].reverse().map((c) => <CallRow key={c.id} call={c} />)}</div>
        </>
      )}
      <div className="mcp-tools">
        {row.tools?.length ? <div className="mcp-tools-head"><h3>Tools</h3>{row.tools.length > 6 && <input className="mcp-tool-filter" placeholder="Filter tools" aria-label="Filter tools" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />}</div> : null}
        {tools.length > 0 && toolGroups(tools).map(([name, list]) => (
          <div key={name} className="mcp-tool-group">
            <Section label={name} count={list.length} open={!shut.has(name)} onToggle={() => setShut((s) => { const n = new Set(s); if (!n.delete(name)) n.add(name); return n; })} />
            {!shut.has(name) && <>
              {list.map((t) => (
                <div key={t.name} className={`mcp-tool ${run === t.name ? 'open' : ''}`}>
                  <div className="t"><span className="n" title={t.title ? t.name : undefined}>{t.title || t.name}</span><span className="spacer" />{t.inputSchema && runnable(row) && <IconButton icon={run === t.name ? 'close' : 'play'} small className="mcp-insert" on={run === t.name} label={run === t.name ? 'Close' : 'Run this tool'} onClick={() => setRun((r) => (r === t.name ? null : t.name))} />}{row.live && <IconButton icon="comment" small className="mcp-insert" label="Add to chat" title={`Ask ${label} to use ${t.name} in your next message`} onClick={() => use(row.name, t.name)} />}</div>
                  {t.description && <div className={`d ${expanded.has(t.name) ? 'all' : ''}`}>{t.description}</div>}
                  {t.description && t.description.length > 140 && !expanded.has(t.name) && <button type="button" className="mcp-more" onClick={() => setExpanded((m) => new Set(m).add(t.name))}>Show more</button>}
                  <ToolInputs schema={t.inputSchema} />
                  {run === t.name && <RunForm key={`${row.name}:${t.name}`} server={row.name} tool={t} />}
                </div>
              ))}
            </>}
          </div>
        ))}
        {row.tools && row.tools.length > 0 && tools.length === 0 && <EmptyState size="sm" title="No tool matches" />}
        {!row.tools?.length && <EmptyState size="sm" title={row.status === 'connected' ? 'No tools reported' : 'No tools yet'} hint={row.status === 'connected' ? undefined : row.status === 'needs-auth' ? 'Connect to load them' : 'They load once the server connects'} />}
      </div>
    </section>
  );
}

type Schema = { properties?: Record<string, { type?: unknown; description?: string }>; required?: string[] };

// Claude's inputs line: "Takes 3 inputs: a, b, and c" opens to each input's type and description, then the raw schema.
function ToolInputs({ schema }: { schema?: Schema }) {
  const parts = toolInputParts(schema);
  if (!parts) return null;
  return (
    <details className="mcp-inputs">
      <summary><Icon name="chevron-right" small />{parts.map((p, i) => (typeof p === 'string' ? p : <code key={i}>{p.name}</code>))}</summary>
      <dl className="mcp-input-list">
        {Object.entries(schema?.properties ?? {}).map(([name, p]) => (
          <div key={name}><dt><code>{name}</code>{typeof p?.type === 'string' && <span className="ty">{p.type}</span>}{schema?.required?.includes(name) && <span className="ty">required</span>}</dt>{p?.description && <dd>{p.description}</dd>}</div>
        ))}
      </dl>
      <details className="mcp-raw"><summary><Icon name="chevron-right" small />Raw schema</summary><pre><Code lang="json" text={JSON.stringify(schema, null, 2)} /></pre></details>
    </details>
  );
}

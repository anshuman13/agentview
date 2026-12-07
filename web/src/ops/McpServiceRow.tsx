import { useRef, useState } from 'react';
import { IconButton, Menu, MenuItem, Pressable, Tooltip } from '../ui';
import { Icon } from '../ui/Icon';
import { cx } from '../ui/util';
import { mcpIconUrl } from './opsApi';
import {
  rowKey,
  shortName,
  sourceOf,
  stateOf,
  statusGroup,
  tagOf,
  typeOf,
  usageText,
  type Group,
  type Row,
  type Usage,
} from './mcpHelpers';

// The Status cell: a check when connected, a spinner while connecting, else the reason in its tone.
export function StatusCell({ row }: { row: Row }) {
  const [status, reason] = stateOf(row);
  if (row.status === 'pending' || row.status === 'probing')
    return (
      <Tooltip text={reason}>
        <span className="mcp-st-ico">
          <Icon name="loading" small spin />
          <span className="sr-only">{reason}</span>
        </span>
      </Tooltip>
    );
  if (status === 'done')
    return (
      <Tooltip text="Connected">
        <span className="mcp-st-ico">
          <Icon name="check" small />
          <span className="sr-only">Connected</span>
        </span>
      </Tooltip>
    );
  // A failed status always shows its error; any other status shows its full text once the column cuts it.
  const failed = row.status === 'failed';
  return (
    <Tooltip text={failed ? row.error : reason} whenTruncated={!failed} describe={failed}>
      <span className={cx('mcp-st-text', status === 'failed' ? 'bad' : status === 'waiting' ? 'warn' : 'muted')}>
        {reason}
      </span>
    </Tooltip>
  );
}

// The service's logo when its site has one, else the Web or Local glyph.
export function ServerIcon({ row }: { row: Row }) {
  const [failed, setFailed] = useState(false);
  const web = typeOf(row) === 'Web';
  const src = row.connector?.icon ?? mcpIconUrl(row.name, row.command);
  return (
    <span className={`mcp-ico ${web && !failed ? 'logo' : ''}`} aria-hidden>
      {web && !failed ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <Icon name={web ? 'globe' : 'terminal'} small />
      )}
    </span>
  );
}

// One table row like Claude's Connectors page: icon and name, Type with a tag, Source, Status, and a menu.
export function ServiceRow({
  row,
  usage,
  onPick,
  group,
  onGroup,
  onHide,
  isHidden,
}: {
  row: Row;
  usage?: Usage;
  onPick: () => void;
  group: Group;
  onGroup: (g: Group) => void;
  onHide: () => void;
  isHidden?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const other: Group = group === 'work' ? 'personal' : 'work';
  const tag = tagOf(row);
  const off = statusGroup(row) === 'Off';
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: a row of a static table, not a grid; the server name button in it takes focus
    <div className={`mcp-tr ${off ? 'mcp-off' : ''}`} role="row">
      <span role="cell" className="c-name">
        <ServerIcon row={row} />
        <span className="nm">
          <Tooltip text={usage ? usageText(usage) : undefined}>
            <Pressable type="button" className="mcp-hit" data-row={rowKey(row)} onClick={onPick}>
              {shortName(row.name)}
            </Pressable>
          </Tooltip>
          <span className="sub">
            {typeOf(row)} · {sourceOf(row)}
          </span>
        </span>
      </span>
      <span role="cell" className="c-type">
        <span className="t">{typeOf(row)}</span>
        {tag && <span className="mcp-tag">{tag}</span>}
      </span>
      <span role="cell" className="c-src">
        <span className="t">{sourceOf(row)}</span>
        {!row.account && group === 'personal' && <span className="mcp-tag">Personal</span>}
      </span>
      <span role="cell" className="c-st">
        {/* Above the row's click overlay, so the status tooltips show on hover; it opens the row too. One tab stop per row. */}
        <Pressable type="button" className="mcp-st" tabIndex={-1} onClick={onPick}>
          <StatusCell row={row} />
        </Pressable>
      </span>
      <span role="cell" className="c-more">
        <IconButton
          ref={more}
          icon="kebab-horizontal"
          label="More"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        />
        {open && (
          <Menu trigger={more} onClose={() => setOpen(false)}>
            <MenuItem
              icon={isHidden ? 'eye' : 'eye-closed'}
              onClick={() => {
                setOpen(false);
                onHide();
              }}
            >
              {isHidden ? 'Show' : 'Hide'}
            </MenuItem>
            {!row.account && (
              <MenuItem
                icon="arrow-swap"
                onClick={() => {
                  setOpen(false);
                  onGroup(other);
                }}
              >
                Move to {other === 'work' ? 'Work' : 'Personal'}
              </MenuItem>
            )}
          </Menu>
        )}
      </span>
    </div>
  );
}

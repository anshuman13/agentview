import { useRef, useState } from 'react';
import { send } from '../app/store';
import { Button, IconButton, Menu, MenuItem, Pressable, Tooltip } from '../ui';
import { Icon } from '../ui/Icon';
import { cx } from '../ui/util';
import { mcpIconUrl } from './opsApi';
import { openConnectors } from './mcpActions';
import {
  rowKey,
  shortName,
  stateOf,
  statusGroup,
  subtitleOf,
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
  // A failed status shows its error on hover; the status text itself wraps.
  const failed = row.status === 'failed';
  return (
    <Tooltip text={failed ? row.error : undefined} describe>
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

// The mark after a row's name: Claude's verified check when connected, a spinner while connecting, else the state as a pill.
function NameMark({ row }: { row: Row }) {
  const [status, reason] = stateOf(row);
  if (row.status === 'pending' || row.status === 'probing')
    return (
      <Tooltip text={reason}>
        <span className="mcp-mark">
          <Icon name="loading" small spin />
          <span className="sr-only">{reason}</span>
        </span>
      </Tooltip>
    );
  if (status === 'done')
    return (
      <Tooltip text="Connected">
        <span className="mcp-mark">
          <Icon name="verified" small />
          <span className="sr-only">Connected</span>
        </span>
      </Tooltip>
    );
  const tone = status === 'failed' ? 'bad' : status === 'waiting' ? 'warn' : '';
  return (
    <Tooltip text={row.status === 'failed' ? row.error : undefined} describe>
      <span className={cx('mcp-pill', tone)}>{row.status === 'needs-auth' && tone ? 'Sign-in expired' : reason}</span>
    </Tooltip>
  );
}

// The grey line under the name: the pills, then the parts, split by dots.
function Subtitle({ row, personal }: { row: Row; personal: boolean }) {
  const sub = subtitleOf(row);
  const bits: [text: string, pill: boolean][] = [
    ...(sub.pill ? [[sub.pill, true] as [string, boolean]] : []),
    ...(personal ? [['Personal', true] as [string, boolean]] : []),
    ...sub.parts.map((p): [string, boolean] => [p, false]),
  ];
  return (
    <span className="sub">
      {bits.map(([text, pill], i) => (
        <span key={text} className="part">
          {i > 0 && <span className="sep">·</span>}
          {pill ? <span className="mcp-tag">{text}</span> : text}
        </span>
      ))}
    </span>
  );
}

// A claude.ai connector signs in on claude.ai; a live server that failed reconnects in the chat; the rest log in on their page.
function reconnectOf(row: Row, onPick: () => void) {
  if (row.status === 'needs-auth' && stateOf(row)[0] === 'waiting')
    return () => (row.type === 'claudeai' ? void openConnectors(row.account) : onPick());
  if (row.status === 'failed') return () => (row.live ? send({ type: 'mcp_reconnect', name: row.name }) : onPick());
  return null;
}

// One row like Claude's Connectors list: logo, name with its mark, the grey line under it, Reconnect when it needs you, and a menu.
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
  const off = statusGroup(row) === 'Off';
  const reconnect = reconnectOf(row, onPick);
  return (
    <li className={cx('mcp-tr', off && 'mcp-off')}>
      <ServerIcon row={row} />
      <span className="c-name">
        <span className="nm">
          <Tooltip text={usage ? usageText(usage) : undefined}>
            <Pressable type="button" className="mcp-hit" data-row={rowKey(row)} onClick={onPick}>
              {shortName(row.name)}
            </Pressable>
          </Tooltip>
          <NameMark row={row} />
        </span>
        <Subtitle row={row} personal={!row.account && group === 'personal'} />
      </span>
      {reconnect && (
        <Button small className="mcp-reconnect" onClick={reconnect}>
          Reconnect
        </Button>
      )}
      <span className="c-more">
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
    </li>
  );
}

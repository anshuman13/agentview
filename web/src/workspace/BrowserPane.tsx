import { useEffect, useRef, useState } from 'react';
import {
  Button,
  IconButton,
  EmptyState,
  ListRow,
  LoadingBar,
  Menu,
  MenuItem,
  RowList,
  Select,
  TextField,
  Tooltip,
} from '../ui';
import { useLoad, type Load } from '../ui/hooks/useLoad';
import { ago } from '../ui/util';
import type { DevServer } from '../../../shared/protocol';
import { fetchDevServers } from './fileApi';
import { useChromeSocket, type ChromeState, type Tab } from './useChromeSocket';
import { useFrameInput } from './useFrameInput';
import { Markup } from './docs/Markup';

type Send = (m: object) => unknown;

const devServerUrl = (port: number) => `http://localhost:${port}`;
const startedText = (at: number) => (at ? `Started ${ago(at, ' ago').replace(/^now$/, 'just now')}` : '');

// Dev servers (Claude.app's servers button): TCP ports listening on localhost whose process runs in the chat's folder.
function ServersButton({ open }: { open: (url: string) => void }) {
  const [shown, setShown] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [load] = useLoad(shown ? fetchDevServers : null, String(shown));
  const pick = (url: string) => {
    setShown(false);
    open(url);
  };
  return (
    <div className="browser-servers">
      <IconButton
        toolbar
        ref={trigger}
        icon="server-process"
        label="Dev servers running from this chat's folder"
        aria-haspopup="menu"
        aria-expanded={shown}
        onClick={() => setShown((v) => !v)}
      />
      {shown && (
        <Menu trigger={trigger} onClose={() => setShown(false)}>
          {load.busy || !load.data ? (
            <MenuItem icon={load.error ? 'warning' : 'loading'} spin={!load.error} disabled>
              {load.error || 'Looking for dev servers…'}
            </MenuItem>
          ) : !load.data.length ? (
            <MenuItem icon="server-process" disabled>
              No dev servers running in this folder
            </MenuItem>
          ) : (
            load.data.map((s) => (
              <MenuItem
                key={s.port}
                icon="server-process"
                className="dev-server-row"
                title={`${devServerUrl(s.port)} · ${s.cwd}`}
                onClick={() => pick(devServerUrl(s.port))}
              >
                {s.name} :{s.port}
                <span className="muted">{startedText(s.startedAt)}</span>
              </MenuItem>
            ))
          )}
        </Menu>
      )}
    </div>
  );
}

function DevServerList({ load, open }: { load: Load<DevServer[]>; open: (url: string) => void }) {
  if (!load.data?.length) return null;
  return (
    <RowList className="dev-servers" label="Dev servers">
      {load.data.map((s) => (
        <ListRow
          key={s.port}
          size="nav"
          icon="server-process"
          label={`${s.name} :${s.port}`}
          description={startedText(s.startedAt)}
          onClick={() => open(devServerUrl(s.port))}
        />
      ))}
    </RowList>
  );
}

type BarProps = {
  picking: boolean;
  setPicking: (v: boolean) => void;
  marking: boolean;
  setMarking: (v: boolean) => void;
  send: Send;
  tabs: Tab[];
  tab: Tab | undefined;
  pinned: string | null;
};

function BrowserBar({ picking, setPicking, marking, setMarking, send, tabs, tab, pinned }: BarProps) {
  const [url, setUrl] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setUrl(tab?.url ?? '');
  }, [tab?.url, editing]);
  const go = () => {
    setEditing(false);
    if (url.trim()) send({ t: 'nav', url: url.trim() });
  };
  return (
    <div className="pane-bar browser-bar">
      <IconButton toolbar icon="arrow-left" label="Back" onClick={() => send({ t: 'back' })} />
      <IconButton toolbar icon="arrow-right" label="Forward" onClick={() => send({ t: 'forward' })} />
      <IconButton toolbar icon="refresh" label="Reload" onClick={() => send({ t: 'reload' })} />
      <TextField
        bare
        className="url ui-text"
        placeholder="Address"
        aria-label="Address"
        value={url}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            go();
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
      />
      <Tooltip text="Which Chrome tab to show">
        <Select
          bare
          className="tab-pick"
          value={pinned ?? ''}
          onChange={(e) => send({ t: 'tab', id: e.target.value || null })}
        >
          <option value="">Follow Claude</option>
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.url}
            </option>
          ))}
        </Select>
      </Tooltip>
      <ServersButton open={(u) => send({ t: 'nav', url: u })} />
      <IconButton
        toolbar
        icon="inspect"
        label={
          picking
            ? 'Click an element to add it to the prompt. Esc ends picking'
            : 'Pick an element on the page and add it to the prompt'
        }
        on={picking}
        onClick={() => setPicking(!picking)}
      />
      <IconButton
        toolbar
        icon="edit"
        label={marking ? 'Close markup. Esc also closes it' : 'Draw on the page and add it to the chat'}
        on={marking}
        onClick={() => setMarking(!marking)}
      />
      {tab && (
        <IconButton
          toolbar
          icon="close"
          label="Close this tab in Chrome"
          onClick={() => send({ t: 'close', id: tab.id })}
        />
      )}
    </div>
  );
}

export function BrowserPane({ onEmpty }: { onEmpty?: () => void }) {
  const img = useRef<HTMLImageElement>(null);
  const kbd = useRef<HTMLTextAreaElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const { send, vp, state, tabs, current, pinned, hasFrame } = useChromeSocket({ img, kbd, host }, onEmpty);
  const input = useFrameInput(send, img, kbd, vp);
  const [picking, setPickingNow] = useState(false);
  const [marking, setMarkingNow] = useState(false);
  const setPicking = (v: boolean) => {
    setPickingNow(v);
    if (v) setMarkingNow(false);
  };
  const setMarking = (v: boolean) => {
    setMarkingNow(v);
    if (v) setPickingNow(false);
  };
  const on = state.state === 'on';
  const [servers] = useLoad(on && !hasFrame ? fetchDevServers : null, `${on}-${hasFrame}`);

  // Pick mode: the pointer outlines the element under it in Chrome, a click or tap adds it to the prompt, Esc ends it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: restarts pick mode on a new tab; send and setPicking are stable
  useEffect(() => {
    if (!picking || !on) return;
    send({ t: 'pick', on: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setPicking(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      send({ t: 'pick', on: false });
    };
  }, [picking, on, current]);
  const frameEvents = picking
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          e.preventDefault();
          send({ t: 'pickAt', ...input.pos(e) });
        },
        onPointerMove: (e: React.PointerEvent) =>
          e.pointerType === 'mouse' && send({ t: 'pickHover', ...input.pos(e) }),
      }
    : {
        onPointerDown: input.onDown,
        onPointerMove: input.onMove,
        onPointerUp: input.onUp,
        onPointerCancel: input.onCancel,
      };

  if (state.state !== 'on') return <Connect state={state} onSetup={() => send({ t: 'setup' })} />;

  return (
    <div className="browser-pane">
      <BrowserBar
        picking={picking}
        setPicking={setPicking}
        marking={marking}
        setMarking={setMarking}
        send={send}
        tabs={tabs}
        tab={tabs.find((t) => t.id === current)}
        pinned={pinned}
      />
      <div className="frame-host" ref={host}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the page screencast takes pointer input; keys go through the chrome-kbd field */}
        <img
          ref={img}
          className={`chrome-frame${picking ? ' picking' : ''}`}
          alt=""
          hidden={!hasFrame}
          draggable={false}
          {...frameEvents}
          onWheel={input.onWheel}
          onContextMenu={(e) => e.preventDefault()}
        />
        {marking && hasFrame && <Markup img={img} onClose={() => setMarkingNow(false)} />}
        {!hasFrame && (
          <div className="browser-idle">
            <EmptyState
              look="line"
              title={
                tabs.length
                  ? 'Waiting for the tab to draw. Chrome only draws the tab in front'
                  : 'No tab open in Chrome'
              }
            />
            <DevServerList load={servers} open={(u) => send({ t: 'nav', url: u })} />
          </div>
        )}
        <TextField
          bare
          multiline
          ref={kbd}
          className="chrome-kbd"
          aria-label="Type into the page"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          onKeyDown={input.onKey}
          onInput={input.onText}
          onPaste={(e) => {
            e.preventDefault();
            send({ t: 'text', text: e.clipboardData.getData('text') });
          }}
        />
      </div>
    </div>
  );
}

const REASONS: Record<string, string> = {
  nofda:
    'macOS blocks AgentView from finding Chrome. AgentView needs Full Disk Access, and macOS forgets it each time AgentView is rebuilt.',
  nochrome: 'Chrome is not running.',
  disabled: 'Chrome is running, but remote debugging is off.',
  denied: 'Chrome refused the connection.',
  timeout: 'Chrome did not answer in time.',
  closed: 'The connection to Chrome closed.',
  server: 'The AgentView server is not reachable.',
};

function Connect({ state, onSetup }: { state: ChromeState; onSetup: () => void }) {
  const [asked, setAsked] = useState(false);
  if (state.state === 'connecting') {
    return (
      <div className="browser-pane">
        <LoadingBar label="Connecting to Chrome" />
        <div className="browser-idle">
          <EmptyState
            look="line"
            title={
              state.own
                ? 'Connecting to Chrome…'
                : 'Connecting to Chrome… If Chrome asks to allow remote debugging, click Allow'
            }
          />
        </div>
      </div>
    );
  }
  const fda = state.reason === 'nofda';
  return (
    <div className="browser-pane">
      <div className="browser-idle">
        <EmptyState
          look="line"
          title={
            state.own && state.reason === 'nochrome'
              ? 'The AgentView Chrome is not running.'
              : (REASONS[state.reason] ?? state.reason)
          }
          action={
            state.reason !== 'server' ? (
              <Button
                small
                variant="primary"
                onClick={() => {
                  setAsked(true);
                  onSetup();
                }}
              >
                {fda ? 'Open Full Disk Access settings' : 'Connect Chrome'}
              </Button>
            ) : undefined
          }
        />
        {asked && (
          <p className="browser-help">
            {state.own
              ? 'AgentView opens its own Chrome window and connects on its own.'
              : fda
                ? 'If AgentView is already in the Full Disk Access list, select it and remove it with the minus button. Then drag AgentView from the Finder window into the list and turn it on. AgentView connects on its own; if it does not, quit and reopen it from the menu bar.'
                : 'In the Chrome tab that opened, tick "Allow remote debugging for this browser instance", then click Allow. AgentView connects on its own.'}
          </p>
        )}
      </div>
    </div>
  );
}

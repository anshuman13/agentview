import { useLayoutEffect, useRef, type RefObject } from 'react';
import { setUi, useStore } from '../../store';
import { Icon } from '../../../ui/Icon';
import { Pressable, Tooltip } from '../../../ui';
import { AppUpdateItem, CacheItem, QuickEntryItem, RunsItem, UsageItem } from './StatusItems';
import { canNotify, toggleNotify, useNotify } from '../../runtime/notify';
import { headerState } from '../../../sessions/runs/runLogic';
import { THEME_NAMES, type Theme } from '../../theme';
import { ariaKeys, keyText } from '../workbench/keys';

const ICON = { running: 'loading', needs: 'bell', failed: 'error', warn: 'debug-pause', idle: 'check' } as const;

type Props = {
  project?: string;
  theme: Theme;
  toggleTheme: () => void;
  macName: string;
  onPhone: () => void;
  onMacs: () => void;
};

export function StatusBar({ project, theme, toggleTheme, macName, onPhone, onMacs }: Props) {
  const connected = useStore((s) => s.ui.connected);
  const running = useStore((s) => s.session.running);
  const cwd = useStore((s) => s.session.cwd);
  const status = useStore((s) => s.status);
  const live = useStore((s) => s.live.find((c) => c.id === s.session.id));
  const state = headerState({
    pending: live?.pending ?? 0,
    failed: live?.failed,
    stalled: live?.stalled,
    running,
    status,
    agentList: live?.agentList,
    run: live?.run,
  });
  const notifying = useNotify();
  const bar = useRef<HTMLElement>(null);
  useFit(bar);
  return (
    <footer ref={bar} className="statusbar">
      <Tooltip text={`${cwd}\nStart a chat in another repo (${keyText('⌘O')})`}>
        <Pressable
          className="item project"
          aria-keyshortcuts={ariaKeys('⌘O')}
          onClick={() => setUi({ repoPicker: true })}
        >
          <Icon name="folder" small /> {project}
        </Pressable>
      </Tooltip>
      {connected ? (
        <span className="item">
          <Icon name={ICON[state.tone]} small spin={state.tone === 'running'} /> {state.text}
        </span>
      ) : (
        <Tooltip text="Lost the connection to the server. Showing the last data; prompts you send are queued">
          <span className="item">
            <Icon name="loading" small spin /> Reconnecting
          </span>
        </Tooltip>
      )}
      <span className="spacer" />
      <AppUpdateItem />
      <QuickEntryItem />
      <span data-drop="6">
        <RunsItem />
      </span>
      <span data-drop="7">
        <UsageItem />
      </span>
      <span data-drop="1">
        <CacheItem />
      </span>
      {canNotify && (
        <span data-drop="2">
          <Tooltip
            text={
              notifying
                ? 'Notifying you when the agent finishes or needs you. Click to turn off'
                : 'Notify me when the agent finishes or needs you'
            }
            describe={false}
          >
            <Pressable
              className="item"
              aria-label={
                notifying
                  ? 'Notifying you when the agent finishes or needs you. Click to turn off'
                  : 'Notify me when the agent finishes or needs you'
              }
              onClick={toggleNotify}
            >
              <Icon name={notifying ? 'bell' : 'bell-slash'} small />
            </Pressable>
          </Tooltip>
        </span>
      )}
      <span data-drop="4">
        <Tooltip text={`Theme: ${THEME_NAMES[theme]}. Click to switch`} describe={false}>
          <Pressable
            className="item"
            aria-label={`Theme: ${THEME_NAMES[theme]}. Click to switch`}
            onClick={toggleTheme}
          >
            <Icon name="color-mode" small />
          </Pressable>
        </Tooltip>
      </span>
      <span data-drop="3">
        <Tooltip text="Open on phone" describe={false}>
          <Pressable className="item" aria-label="Open on phone" onClick={onPhone}>
            <Icon name="device-mobile" small />
          </Pressable>
        </Tooltip>
      </span>
      <span data-drop="8">
        <Tooltip text="Switch to another Mac">
          <Pressable className="item" onClick={onMacs}>
            <Icon name="vm" small /> {macName}
          </Pressable>
        </Tooltip>
      </span>
    </footer>
  );
}

// Shows every [data-drop] item, then hides them lowest number first until the bar no longer overflows. Items never
// shrink, so the project, the turn state and "Desktop update ready" (no data-drop) are never cut while others fit.
export function fitStatusBar(bar: HTMLElement) {
  const items = [...bar.querySelectorAll<HTMLElement>('[data-drop]')].sort(
    (a, b) => Number(a.dataset.drop) - Number(b.dataset.drop),
  );
  for (const item of items) item.removeAttribute('data-dropped');
  for (const item of items) {
    if (bar.scrollWidth <= bar.clientWidth) return;
    item.setAttribute('data-dropped', '');
  }
}

function useFit(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => fitStatusBar(el);
    fit();
    const size = new ResizeObserver(fit);
    size.observe(el);
    const content = new MutationObserver(fit);
    content.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      size.disconnect();
      content.disconnect();
    };
  }, [bar]);
}

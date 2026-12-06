import { setUi, useStore } from '../../store';
import { Icon } from '../../../ui/Icon';
import { Pressable, Tooltip } from '../../../ui';
import { AppUpdateItem, CacheItem, McpItem, RunsItem, UsageItem } from './StatusItems';
import { canNotify, toggleNotify, useNotify } from '../../runtime/notify';
import { headerState } from '../../../sessions/runs/runLogic';
import { THEME_NAMES, type Theme } from '../../theme';
import { ariaKeys, keyText } from '../workbench/keys';

const ICON = { running: 'loading', needs: 'bell', failed: 'error', warn: 'debug-pause', idle: 'check' } as const;

type Props = { project?: string; theme: Theme; toggleTheme: () => void; macName: string; onPhone: () => void; onMacs: () => void };

export function StatusBar({ project, theme, toggleTheme, macName, onPhone, onMacs }: Props) {
  const connected = useStore((s) => s.ui.connected);
  const running = useStore((s) => s.session.running);
  const cwd = useStore((s) => s.session.cwd);
  const status = useStore((s) => s.status);
  const live = useStore((s) => s.live.find((c) => c.id === s.session.id));
  const state = headerState({ pending: live?.pending ?? 0, failed: live?.failed, stalled: live?.stalled, running, status, agentList: live?.agentList, run: live?.run });
  const notifying = useNotify();
  return (
    <footer className="statusbar">
      <Tooltip text={`${cwd}\nStart a chat in another repo (${keyText('⌘O')})`}><Pressable className="item project" aria-keyshortcuts={ariaKeys('⌘O')} onClick={() => setUi({ repoPicker: true })}><Icon name="folder" small /> {project}</Pressable></Tooltip>
      <span className={`item ${state.tone === 'running' ? 'busy' : 'idle'}`}>
        <Icon name={ICON[state.tone]} small spin={state.tone === 'running'} /> {state.text}
      </span>
      <span className="spacer" />
      <AppUpdateItem />
      <RunsItem />
      <McpItem />
      <UsageItem />
      <CacheItem />
      {canNotify && (
        <Tooltip text={notifying ? 'Notifying you when the agent finishes or needs you. Click to turn off' : 'Notify me when the agent finishes or needs you'} describe={false}>
          <Pressable className="item" aria-label={notifying ? 'Notifying you when the agent finishes or needs you. Click to turn off' : 'Notify me when the agent finishes or needs you'} onClick={toggleNotify}>
            <Icon name={notifying ? 'bell' : 'bell-slash'} small />
          </Pressable>
        </Tooltip>
      )}
      <Tooltip text={`Theme: ${THEME_NAMES[theme]}. Click to switch`} describe={false}><Pressable className="item" aria-label={`Theme: ${THEME_NAMES[theme]}. Click to switch`} onClick={toggleTheme}><Icon name="color-mode" small /></Pressable></Tooltip>
      <Tooltip text="Open on phone" describe={false}><Pressable className="item" aria-label="Open on phone" onClick={onPhone}><Icon name="device-mobile" small /></Pressable></Tooltip>
      <Tooltip text="Switch to another Mac"><Pressable className="item" onClick={onMacs}><Icon name="vm" small /> {macName}</Pressable></Tooltip>
      {!connected && <span className="item error"><Icon name="plug" small /> Disconnected</span>}
    </footer>
  );
}

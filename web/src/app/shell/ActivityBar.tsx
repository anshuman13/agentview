import { useRef, useState } from 'react';
import { Icon } from '../../ui/Icon';
import { cssVars, Menu, MenuItem, Pressable, Tooltip } from '../../ui';
import { ChangesBadge } from '../../workspace/changes/gitStatus';
import { GitHubBadge } from '../../ops/pulls';
import { useCounts } from './statusbar/counts';
import { usePages, type Page } from '../pages';
import type { View } from './workbench/workbenchLogic';
import { ariaKeys, keyText } from './workbench/keys';
import { canHideView, hiddenViews, shownViews, toggleHiddenView } from './settings/hiddenViews';

export const VIEWS: { id: View; icon: string; title: string }[] = [
  { id: 'assistant', icon: 'sparkle', title: 'Codex' },
  { id: 'explorer', icon: 'files', title: 'Explorer' },
  { id: 'changes', icon: 'source-control', title: 'Source control' },
  { id: 'github', icon: 'github', title: 'GitHub pull requests' },
  { id: 'chats', icon: 'comment-discussion', title: 'Sessions' },
  { id: 'sessions', icon: 'repo', title: 'Workspace' },
];

type Props = {
  showing: string;
  sidebar: boolean;
  view: View;
  browserShown: boolean;
  showView: (v: View) => void;
  openPage: (p: Page) => void;
  switchEditor: () => void;
  toggleSidebar: () => void;
};

export function ActivityBar({
  showing,
  sidebar,
  view,
  browserShown,
  showView,
  openPage,
  switchEditor,
  toggleSidebar,
}: Props) {
  const pages = usePages();
  const { chats } = useCounts();
  const hidden = hiddenViews.use();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <aside
      className="activitybar"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <Tooltip text={`${sidebar ? 'Hide' : 'Show'} the sidebar (${keyText('⌘B')})`} describe={false}>
        <Pressable
          className="side-toggle"
          aria-label={`${sidebar ? 'Hide' : 'Show'} the sidebar`}
          aria-keyshortcuts={ariaKeys('⌘B')}
          aria-pressed={sidebar}
          onClick={toggleSidebar}
        >
          <Icon name={sidebar ? 'layout-sidebar-left' : 'layout-sidebar-left-off'} />
        </Pressable>
      </Tooltip>
      <span className="divider" />
      {shownViews(VIEWS, hidden).map((v) => (
        <Tooltip key={v.id} text={v.id === 'assistant' ? `Codex (${keyText('⌘I')})` : v.title} describe={false}>
          <Pressable
            data-view={v.id}
            className={(v.id === 'assistant' ? showing === 'assistant' : sidebar && view === v.id) ? 'active' : ''}
            aria-label={v.title}
            aria-keyshortcuts={v.id === 'assistant' ? ariaKeys('⌘I') : undefined}
            onClick={() => showView(v.id)}
          >
            <Icon name={v.icon} />
            {v.id === 'chats' && chats > 0 && <span className="badge">{chats}</span>}
            {v.id === 'changes' && <ChangesBadge />}
            {v.id === 'github' && <GitHubBadge />}
          </Pressable>
        </Tooltip>
      ))}
      <span className="divider" />
      {pages.map((p) => (
        <Tooltip key={p.id} text={p.title} describe={false}>
          <Pressable
            data-view={p.id}
            className={showing === p.id ? 'active' : ''}
            aria-label={p.title}
            onClick={() => openPage(p.id)}
          >
            <Icon name={p.icon} />
          </Pressable>
        </Tooltip>
      ))}
      <span className="spacer" />
      <Tooltip text={`Switch between the file and the browser (${keyText('⌘E')})`} describe={false}>
        <Pressable
          className={browserShown ? 'active' : ''}
          aria-label="Switch between the file and the browser"
          aria-keyshortcuts={ariaKeys('⌘E')}
          onClick={switchEditor}
        >
          <Icon name="globe" />
        </Pressable>
      </Tooltip>
      {menu && <ViewsMenu at={menu} hidden={hidden} onClose={() => setMenu(null)} />}
    </aside>
  );
}

function ViewsMenu({ at, hidden, onClose }: { at: { x: number; y: number }; hidden: string[]; onClose: () => void }) {
  const anchor = useRef<HTMLDivElement>(null);
  return (
    <div ref={anchor} className="ui-menu-anchor" style={cssVars({ '--x': `${at.x}px`, '--y': `${at.y}px` })}>
      <Menu trigger={anchor} onClose={onClose}>
        {VIEWS.map((v) => {
          const shown = !hidden.includes(v.id);
          return (
            <MenuItem
              key={v.id}
              icon={shown ? 'check' : 'blank'}
              aria-checked={shown}
              disabled={!canHideView(v.id)}
              onClick={() => toggleHiddenView(v.id)}
            >
              {v.title}
            </MenuItem>
          );
        })}
      </Menu>
    </div>
  );
}

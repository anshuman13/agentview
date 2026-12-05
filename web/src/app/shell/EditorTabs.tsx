import { setUi, useStore } from '../store';
import { FileIcon } from '../../workspace/FileIcon';
import { Icon } from '../../ui/Icon';
import { Pressable, Tabs, Tooltip, type TabItem } from '../../ui';
import { pageOf, type Page } from '../pages';
import { ariaKeys, keyText } from './keys';

type Props = {
  showing: string;
  page: Page | null;
  work: boolean;
  showWork: () => void;
  closeWork: () => void;
  mobileExplorer: boolean;
  chatOpen: boolean;
  showFile: () => void;
  showPage: (p: Page) => void;
  showExplorer: () => void;
  closeBrowser: () => void;
  closePage: () => void;
  toggleChat: () => void;
};

export function EditorTabs({ showing, page, work, showWork, closeWork, mobileExplorer, chatOpen, showFile, showPage, showExplorer, closeBrowser, closePage, toggleChat }: Props) {
  const openFile = useStore((s) => s.ui.openFile);
  const pendingCount = useStore((s) => s.pending.length);
  const fileName = openFile ? openFile.split('/').pop() : null;
  const items: TabItem[] = [{ id: 'explorer', label: null, title: 'Explorer', icon: <Icon name="files" small />, className: 'ui-tab-icon mobile-only' }];
  if (openFile || showing === 'file') {
    items.push({
      id: 'file', label: fileName ?? 'File', title: openFile ?? `Files (${keyText('⌘E')} to switch)`,
      icon: fileName ? <FileIcon name={fileName} /> : <Icon name="file" small />,
      onClose: openFile ? () => setUi({ openFile: null }) : undefined, closeLabel: 'Close file',
    });
  }
  if (showing === 'browser') items.push({ id: 'browser', label: 'Browser', title: `Browser (${keyText('⌘E')} to switch)`, icon: <Icon name="globe" small />, className: 'browser', onClose: closeBrowser, closeLabel: 'Close the browser' });
  if (work) items.push({ id: 'work', label: 'Tool calls', title: "This turn's tool calls", icon: <Icon name="list-tree" small />, onClose: closeWork, closeLabel: 'Close tool calls' });
  if (page) items.push({ id: page, label: pageOf(page).title, title: pageOf(page).title, icon: <Icon name={pageOf(page).icon} small />, className: `ptab ptab-${page}`, onClose: closePage });
  const pick = (id: string) => {
    if (id === 'explorer') showExplorer();
    else if (id === 'file') showFile();
    else if (id === 'work') showWork();
    else if (id === page) showPage(page);
  };
  return (
    <Tabs
      variant="bar"
      label="Editor"
      items={items}
      value={mobileExplorer ? 'explorer' : showing}
      onChange={pick}
      trailing={
        <Tooltip text={`${chatOpen ? 'Hide' : 'Show'} the chat (${keyText('⌥⌘B')})`}><Pressable className="ui-tabs-tool desktop-only" aria-keyshortcuts={ariaKeys('⌥⌘B')} onClick={toggleChat}>
          <Icon name={chatOpen ? 'layout-sidebar-right' : 'layout-sidebar-right-off'} small />
          {!chatOpen && pendingCount > 0 && <span className="badge">{pendingCount}</span>}
        </Pressable></Tooltip>
      }
    />
  );
}

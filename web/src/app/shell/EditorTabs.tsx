import { useStore } from '../store';
import { Icon } from '../../ui/Icon';
import { IconButton, Tabs, type TabItem } from '../../ui';
import { FILE_TAB, GroupTabs, useFileTabs } from '../../workspace/editor/tabs/FileTabs';
import { pageOf, type Page } from '../pages';
import { useGroups } from '../../workspace/editor/tabs/tabStore';
import { ariaKeys, keyText } from './workbench/keys';

type Props = {
  showing: string;
  page: Page | null;
  work: boolean;
  showWork: () => void;
  closeWork: () => void;
  chatOpen: boolean;
  showFile: () => void;
  showPage: (p: Page) => void;
  closeBrowser: () => void;
  closePage: () => void;
  toggleChat: () => void;
};

export function EditorTabs({
  showing,
  page,
  work,
  showWork,
  closeWork,
  chatOpen,
  showFile,
  showPage,
  closeBrowser,
  closePage,
  toggleChat,
}: Props) {
  const pendingCount = useStore((s) => s.pending.length);
  const split = useGroups().split;
  const fileShown = showing === 'file';
  const files = useFileTabs(fileShown, showFile);
  const openFile = files.shown;
  const items: TabItem[] = [...files.items];
  if (fileShown && !openFile)
    items.push({
      id: 'file',
      label: 'File',
      title: `Files (${keyText('⌘E')} to switch)`,
      icon: <Icon name="file" small />,
    });
  if (showing === 'browser')
    items.push({
      id: 'browser',
      label: 'Browser',
      title: `Browser (${keyText('⌘E')} to switch)`,
      icon: <Icon name="globe" small />,
      className: 'browser',
      onClose: closeBrowser,
      closeLabel: 'Close the browser',
    });
  if (work)
    items.push({
      id: 'work',
      label: 'Tool calls',
      title: "This turn's tool calls",
      icon: <Icon name="list-tree" small />,
      onClose: closeWork,
      closeLabel: 'Close tool calls',
    });
  if (page)
    items.push({
      id: page,
      label: pageOf(page).title,
      title: pageOf(page).title,
      icon: <Icon name={pageOf(page).icon} small />,
      className: `ptab ptab-${page}`,
      onClose: closePage,
    });
  const pick = (id: string) => {
    if (id.startsWith(FILE_TAB)) {
      files.pick(id.slice(FILE_TAB.length));
    } else if (id === 'file') showFile();
    else if (id === 'work') showWork();
    else if (id === page) showPage(page);
  };
  const right = split && fileShown;
  const chatToggle = (
    <span className="ed-tool">
      <IconButton
        toolbar
        icon={chatOpen ? 'layout-sidebar-right' : 'layout-sidebar-right-off'}
        label={`${chatOpen ? 'Hide' : 'Show'} the chat (${keyText('⌥⌘B')})`}
        aria-keyshortcuts={ariaKeys('⌥⌘B')}
        onClick={toggleChat}
      />
      {!chatOpen && pendingCount > 0 && <span className="badge">{pendingCount}</span>}
    </span>
  );
  return (
    <div className="ed-strips">
      <Tabs
        variant="bar"
        label="Editor"
        items={items}
        value={fileShown ? (openFile ? FILE_TAB + openFile : 'file') : showing}
        onChange={pick}
        trailing={right ? undefined : chatToggle}
        className={files.strip.className}
        attrs={files.strip.attrs}
      />
      {right && <GroupTabs group={1} trailing={chatToggle} />}
      {files.overlay}
    </div>
  );
}

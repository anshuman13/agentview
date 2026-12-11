import { setUi, useStore } from '../store';
import { FileIcon } from '../../workspace/files/FileIcon';
import { Icon } from '../../ui/Icon';
import { IconButton, Tabs, type TabItem } from '../../ui';
import { useCloseGuard } from '../../workspace/editor/closeDirty';
import { pageOf, type Page } from '../pages';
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
  const openFile = useStore((s) => s.ui.openFile);
  const pendingCount = useStore((s) => s.pending.length);
  const { guard, dialog } = useCloseGuard();
  const fileName = openFile ? openFile.split('/').pop() : null;
  const items: TabItem[] = [];
  if (openFile || showing === 'file') {
    items.push({
      id: 'file',
      label: fileName ?? 'File',
      title: openFile ?? `Files (${keyText('⌘E')} to switch)`,
      icon: fileName ? <FileIcon name={fileName} /> : <Icon name="file" small />,
      onClose: openFile ? () => guard([openFile], () => setUi({ openFile: null })) : undefined,
      closeLabel: 'Close file',
    });
  }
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
    if (id === 'file') showFile();
    else if (id === 'work') showWork();
    else if (id === page) showPage(page);
  };
  return (
    <>
      <Tabs
        variant="bar"
        label="Editor"
        items={items}
        value={showing}
        onChange={pick}
        trailing={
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
        }
      />
      {dialog}
    </>
  );
}

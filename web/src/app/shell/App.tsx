import { Suspense } from 'react';
import { embedded, useStore } from '../store';
import { EmptyState, Toaster } from '../../ui';
import { ActivityBar } from './ActivityBar';
import { EditorTabs } from './EditorTabs';
import { SideChat, useSideChat } from './SideChat';
import { SidebarPane } from './SidebarPane';
import { useResize } from './workbench/useResize';
import { Unreachable } from './Unreachable';
import { SwitchedNotice, useMacName } from './statusbar/macName';
import { Guard } from './Guard';
import { PageView } from '../pages';
import {
  Brief,
  AgentsPane,
  WorkPane,
  FileSwitcher,
  Palette,
  Shortcuts,
  RepoPicker,
  Assistant,
  FocusBar,
  CodePane,
  BrowserPane,
  ConnectPopover,
  MacsPopover,
  Loading,
} from '../lazy';
import { Restarting } from './statusbar/StatusItems';
import { StatusBar } from './statusbar/StatusBar';
import { TitleBar } from './TitleBar';
import { BadgeMount } from './statusbar/BadgeMount';
import { tauriInvoke } from '../runtime/tauri';
import { useOpenedChat } from '../runtime/openedChat';
import { EmbeddedApp, TerminalPanel } from './AppParts';
import { useWorkbench } from './workbench/useWorkbench';

export function App() {
  const repoPicker = useStore((s) => s.ui.repoPicker);
  const cwd = useStore((s) => s.session.cwd);
  const macName = useMacName();
  const beside = useSideChat();
  useOpenedChat();
  const {
    openFile,
    chatId,
    editor,
    setEditor,
    seenAssistant,
    agentSel,
    setAgentSel,
    workTurn,
    closeWork,
    page,
    sidebar,
    setSidebar,
    chatOpen,
    setChatOpen,
    view,
    phone,
    setPhone,
    macs,
    setMacs,
    terminal,
    setTerminal,
    theme,
    toggleTheme,
    showView,
    openPage,
    closePage,
    active,
    unreachable,
  } = useWorkbench();
  const editorShown = active !== 'empty' || terminal || !chatOpen;
  const { chatW, termH, sideW, startResize, startTermResize, startSideResize } = useResize({
    sidebar,
    chat: chatOpen && editorShown,
    fit: setSidebar,
  });
  const project = cwd ? cwd.split('/').pop() : 'AgentView';

  if (embedded) return <EmbeddedApp />;

  return (
    <div
      className="workbench"
      data-sidebar={sidebar}
      data-chat={chatOpen}
      data-editor={editorShown}
      data-codex={active === 'assistant'}
      style={{ '--chat-w': `${chatW}px`, '--sidebar-w': `${sideW}px` } as React.CSSProperties}
    >
      {tauriInvoke() && <BadgeMount />}
      <TitleBar tauri={!!tauriInvoke()} title={project ?? 'AgentView'} />
      <SwitchedNotice />
      <Restarting />
      <div className="body">
        <ActivityBar
          showing={editor}
          sidebar={sidebar}
          view={view}
          browserShown={editor === 'browser'}
          showView={showView}
          openPage={openPage}
          switchEditor={() => setEditor((v) => (v === 'file' ? 'browser' : 'file'))}
          toggleSidebar={() => setSidebar((v) => !v)}
        />

        <SidebarPane view={view} />
        <div className="sash side-sash" onPointerDown={startSideResize} />

        <section className="editor-group pane code">
          <EditorTabs
            showing={editor}
            page={page}
            work={workTurn !== null}
            showWork={() => setEditor('work')}
            closeWork={closeWork}
            chatOpen={chatOpen}
            showFile={() => setEditor('file')}
            showPage={(p) => setEditor(p)}
            closeBrowser={() => setEditor('file')}
            closePage={closePage}
            toggleChat={() => setChatOpen((v) => !v)}
          />
          <div className={`editor ${active === 'file' ? 'shown' : ''}`}>
            <Suspense fallback={<Loading />}>
              <CodePane />
            </Suspense>
          </div>
          <div className={`editor ${active === 'agents' ? 'shown' : ''}`}>
            {active === 'agents' && (
              <Suspense fallback={<Loading />}>
                <AgentsPane selected={agentSel} onSelect={setAgentSel} />
              </Suspense>
            )}
          </div>
          <div className={`editor ${active === 'work' ? 'shown' : ''}`}>
            {workTurn && (
              <Suspense fallback={<Loading />}>
                <WorkPane turn={workTurn} onBack={closeWork} />
              </Suspense>
            )}
          </div>
          <div className={`editor browser ${active === 'browser' ? 'shown' : ''}`}>
            {active === 'browser' && (
              <Suspense fallback={<Loading />}>
                <BrowserPane onEmpty={() => setEditor('file')} />
              </Suspense>
            )}
          </div>
          {page && <PageView key={page} page={page} shown={active === page} />}
          <div className={`editor as-editor ${active === 'assistant' ? 'shown' : ''}`}>
            {seenAssistant && (
              <Guard>
                <Suspense fallback={null}>
                  <FocusBar />
                </Suspense>
                <Suspense fallback={<Loading />}>
                  <Assistant />
                </Suspense>
              </Guard>
            )}
          </div>
          <div className={`editor ${active === 'offline' ? 'shown' : ''}`}>{unreachable && <Unreachable />}</div>
          <div className={`editor ${active === 'empty' ? 'shown' : ''}`}>
            <EmptyState
              size="md"
              icon="files"
              title="No file open"
              hint={`Pick a file in the Explorer or press ⌘P. Files the agent edits open here`}
            />
          </div>
          <TerminalPanel
            chat={chatId}
            project={project}
            height={termH}
            open={terminal}
            startResize={startTermResize}
            toggle={() => setTerminal((v) => !v)}
          />
        </section>

        <div className="sash" onPointerDown={startResize} />

        <section className="main pane center">
          <Guard retry key={chatId}>
            <Suspense fallback={<Loading />}>
              <Brief />
            </Suspense>
          </Guard>
        </section>
        {beside && <SideChat beside={beside} />}
      </div>

      <StatusBar
        project={project}
        theme={theme}
        toggleTheme={toggleTheme}
        macName={macName}
        onPhone={() => setPhone((v) => !v)}
        onMacs={() => setMacs((v) => !v)}
      />

      <Suspense fallback={null}>
        <FileSwitcher />
        <Palette />
        <Shortcuts />
      </Suspense>
      {repoPicker && (
        <Suspense fallback={null}>
          <RepoPicker />
        </Suspense>
      )}
      {phone && (
        <Suspense fallback={null}>
          <ConnectPopover onClose={() => setPhone(false)} />
        </Suspense>
      )}
      {macs && (
        <Suspense fallback={null}>
          <MacsPopover onClose={() => setMacs(false)} />
        </Suspense>
      )}
      <Toaster />
    </div>
  );
}

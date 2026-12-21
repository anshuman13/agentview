import { lazy, Suspense } from 'react';
import { Toaster } from '../../ui';
import { Brief, Loading, Terminal } from '../lazy';
import { isPage, PageView } from '../pages';
import { Guard } from './Guard';
import { Restarting } from './statusbar/StatusItems';
import { SwitchedNotice } from './statusbar/macName';

export function EmbeddedApp() {
  return (
    <div className="workbench embed" data-sidebar="false" data-chat="true" data-editor="false">
      <SwitchedNotice />
      <Restarting />
      <div className="body">
        <section className="main pane center">
          <Suspense fallback={<Loading />}>
            <Brief />
          </Suspense>
        </section>
      </div>
      <Toaster />
    </div>
  );
}

const HubFrame = lazy(() => import('../../hub/Codex').then((m) => ({ default: m.HubFrame })));

// ?page=<page>&frame: a workbench page or a hub list filling the window, without the shell around it.
export function FramedApp({ page }: { page: string | null }) {
  const hub = !page || !isPage(page);
  return (
    <div className="workbench embed" data-sidebar="false" data-chat="false" data-codex={hub}>
      <Restarting />
      <div className="body">
        <section className="editor-group pane code">
          {page && isPage(page) ? (
            <PageView page={page} shown />
          ) : (
            <div className="editor as-editor shown">
              <Guard retry>
                <Suspense fallback={<Loading />}>
                  <HubFrame list={page} />
                </Suspense>
              </Guard>
            </div>
          )}
        </section>
      </div>
      <Toaster />
    </div>
  );
}

type PanelProps = {
  chat: string;
  project: string | undefined;
  height: number;
  open: boolean;
  startResize: (e: React.PointerEvent) => void;
  toggle: () => void;
};

export function TerminalPanel({ chat, project, height, open, startResize, toggle }: PanelProps) {
  return (
    <div className="panel" style={open ? { height } : undefined}>
      {open && <div className="panel-sash" onPointerDown={startResize} />}
      <Suspense fallback={null}>
        <Terminal key={chat} chat={chat} project={project} open={open} onToggle={toggle} />
      </Suspense>
    </div>
  );
}

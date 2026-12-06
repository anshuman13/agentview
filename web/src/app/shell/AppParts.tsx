import { Suspense } from 'react';
import { Toaster } from '../../ui';
import { Brief, Loading, Terminal } from '../lazy';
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

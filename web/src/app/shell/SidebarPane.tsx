import { Suspense } from 'react';
import { AssistantNav, Changes, Explorer, GitHub, OpenChats, Sessions } from '../lazy';
import { Guard } from './Guard';
import { VIEWS } from './ActivityBar';
import type { View } from './workbenchLogic';

function SidebarBody({ view }: { view: View }) {
  if (view === 'assistant') return <Guard><Suspense fallback={null}><AssistantNav /></Suspense></Guard>;
  const Body = view === 'explorer' ? Explorer : view === 'changes' ? Changes : view === 'github' ? GitHub : view === 'chats' ? OpenChats : Sessions;
  return <Suspense fallback={null}><Body /></Suspense>;
}

export function SidebarPane({ view }: { view: View }) {
  return (
    <section className="sidebar pane side">
      {view !== 'changes' && <div className="sidebar-title">{VIEWS.find((v) => v.id === view)!.title}</div>}
      <SidebarBody view={view} />
    </section>
  );
}

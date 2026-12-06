import { Suspense } from 'react';
import { AssistantNav, Changes, Explorer, GitHub, OpenChats, Sessions } from '../lazy';
import { Guard } from './Guard';
import { SectionHeader } from '../../ui';
import { VIEWS } from './ActivityBar';
import type { View } from './workbench/workbenchLogic';

function SidebarBody({ view }: { view: View }) {
  if (view === 'assistant')
    return (
      <Guard>
        <Suspense fallback={null}>
          <AssistantNav />
        </Suspense>
      </Guard>
    );
  const Body =
    view === 'explorer'
      ? Explorer
      : view === 'changes'
        ? Changes
        : view === 'github'
          ? GitHub
          : view === 'chats'
            ? OpenChats
            : Sessions;
  return (
    <Suspense fallback={null}>
      <Body />
    </Suspense>
  );
}

export function SidebarPane({ view }: { view: View }) {
  return (
    <section className="sidebar pane side">
      {view !== 'changes' && (
        <SectionHeader className="sidebar-title" label={VIEWS.find((v) => v.id === view)!.title} />
      )}
      <SidebarBody view={view} />
    </section>
  );
}

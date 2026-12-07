import { Suspense } from 'react';
import { AssistantNav, Changes, Explorer, GitHub, OpenChats, Sessions } from '../lazy';
import { Guard } from './Guard';
import { PageHeader, Pane } from '../../ui';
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

// Source control and the two chat lists render their own Pane with the title in their PageHeader.
const OWN_PANE = new Set<View>(['changes', 'chats', 'sessions']);

export function SidebarPane({ view }: { view: View }) {
  const body = (
    <Guard retry key={view}>
      <SidebarBody view={view} />
    </Guard>
  );
  return (
    <section className="sidebar side">
      {OWN_PANE.has(view) ? (
        body
      ) : (
        <Pane header={<PageHeader title={VIEWS.find((v) => v.id === view)?.title} />}>{body}</Pane>
      )}
    </section>
  );
}

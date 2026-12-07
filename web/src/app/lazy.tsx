import { lazy, useState, type ComponentType } from 'react';

// WebKit (Safari, the desktop window) has no requestIdleCallback: start 200 ms after the load event instead, so a pane
// opened in the first seconds is not caught by React's 300 ms Suspense throttle (PERF-07).
function afterLoad(run: () => void) {
  const later = () => setTimeout(run, 200);
  if (typeof document === 'undefined' || document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
}

// Loads when the browser is idle, or at once when the component renders first, and renders without suspending once loaded, so a page's enter animation never follows a skeleton.
export function prefetch<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined;
  let p: Promise<ComponentType<P>> | undefined;
  const start = () => (p ??= load().then((c) => (ready = c)));
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start);
  else afterLoad(start);
  const Lazy = lazy(() => start().then((c) => ({ default: c }))) as unknown as ComponentType<P>;
  // biome-ignore lint/correctness/noComponentHookFactories: called once per view at module load, never during a render
  return function Prefetched(props: P) {
    const [C] = useState(() => ready ?? Lazy);
    return <C {...props} />;
  };
}

// Views that render chat markdown wait for marked too, so replies never show as plain text first.
const withMd = <T,>(view: Promise<T>) => Promise.all([view, import('../chat/transcript/md')]).then(([m]) => m);

export const Brief = lazy(() => withMd(import('../sessions/brief/Brief')).then((m) => ({ default: m.Brief })));
export const WorkPane = prefetch(() => withMd(import('../chat/transcript/rows/WorkPane')).then((m) => m.WorkPane));
export const AgentsPane = lazy(() => withMd(import('../sessions/AgentsPane')).then((m) => ({ default: m.AgentsPane })));
export const FileSwitcher = lazy(() =>
  import('../workspace/files/FileSwitcher').then((m) => ({ default: m.FileSwitcher })),
);
export const Palette = lazy(() => import('./palette/Palette').then((m) => ({ default: m.Palette })));
export const Shortcuts = lazy(() => import('./shell/workbench/Shortcuts').then((m) => ({ default: m.Shortcuts })));
export const OpenChats = prefetch(() => import('../sessions/OpenChats').then((m) => m.OpenChats));
export const RepoPicker = prefetch(() => import('../sessions/pickers/RepoPicker').then((m) => m.RepoPicker));
export const Sessions = prefetch(() => import('../sessions/Sessions').then((m) => m.Sessions));
export const AssistantNav = prefetch(() => import('../hub/nav').then((m) => m.AssistantNav));
export const AssistantCounts = lazy(() => import('../hub/nav').then((m) => ({ default: m.AssistantCounts })));
export const Assistant = prefetch(() => import('../hub/Codex').then((m) => m.Assistant));
export const FocusBar = lazy(() => import('../hub/focus').then((m) => ({ default: m.FocusBar })));
export const Explorer = prefetch(() => import('../workspace/files/Explorer').then((m) => m.Explorer));
export const Changes = prefetch(() => import('../workspace/changes/Changes').then((m) => m.Changes));
export const GitHub = prefetch(() => withMd(import('../ops/GitHub')).then((m) => m.GitHub));
export const Terminal = lazy(() => import('../workspace/terminal/Terminal').then((m) => ({ default: m.Terminal })));
export const CodePane = lazy(() => import('../workspace/CodePane').then((m) => ({ default: m.CodePane })));
export const BrowserPane = prefetch(() => import('../workspace/BrowserPane').then((m) => m.BrowserPane));
export const Deploy = lazy(() => import('../ops/Deploy').then((m) => ({ default: m.Deploy })));
export const Finance = lazy(() => import('../finance/Finance').then((m) => ({ default: m.Finance })));
export const Travel = lazy(() => import('../travel/Travel').then((m) => ({ default: m.Travel })));
export const Usage = lazy(() => import('../ops/Usage').then((m) => ({ default: m.Usage })));
export const Sketches = prefetch(() => import('../workspace/docs/Sketches').then((m) => m.Sketches));
export const McpPage = prefetch(() => import('../ops/McpStatus').then((m) => m.McpPage));
export const Settings = lazy(() => import('./shell/settings/Settings').then((m) => ({ default: m.Settings })));
export const ConnectPopover = lazy(() =>
  import('./shell/settings/ConnectPopover').then((m) => ({ default: m.ConnectPopover })),
);
export const MacsPopover = lazy(() =>
  import('./shell/statusbar/MacsPopover').then((m) => ({ default: m.MacsPopover })),
);
export { Loading } from '../ui';
export const DesignPage = lazy(() => import('../design/Site').then((m) => ({ default: m.DesignPage })));

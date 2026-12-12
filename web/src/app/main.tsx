/// <reference types="vite/client" />
import { Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@vscode/codicons/dist/codicon.css?used';
import '../styles/index.css';
import { Guard } from './shell/Guard';
import { openExternal } from './shell/statusbar/macApi';
import './deepLinks';
import '../ui/code/codeFont';
import { connect } from './store';
import { DesignPage } from './lazy';
import { watchStill } from './stillLoops';
import { watchChrome } from './runtime/chrome';
import { reportClientError } from './api';
import { startHotExit } from '../workspace/editor/tabs/hotExit';
import { startNavHistory } from '../workspace/editor/nav/navHistory';
import { startAutoSave } from '../workspace/editor/save/saveActions';
import { startProblems } from '../workspace/editor/problems/problemStore';

// The app chunk is imported before the first render rather than through lazy: a root that suspends shows its fallback,
// and React then holds the content back until 300 ms after that fallback, which delayed first paint by about 300 ms.
const isDesign = /^\/design(\/|$)/.test(location.pathname);
const app = isDesign ? null : import('./shell/App');

watchStill();
if (!isDesign) {
  startHotExit();
  startNavHistory();
  startAutoSave();
  startProblems();
}
watchChrome();
window.addEventListener('error', (e) => reportClientError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => reportClientError(e.reason));

// A rebuild replaces the hashed chunks; a page from the previous build reloads instead of failing to open a pane. A chunk
// cut off by leaving the page fails too, and reloading then would cancel the navigation.
let leaving = false;
window.addEventListener('beforeunload', () => (leaving = true));
window.addEventListener('pageshow', () => (leaving = false));
window.addEventListener('vite:preloadError', () => !leaving && location.reload());

// The Mac app's WKWebView drops target=_blank links, so the server opens them in Chrome.
if (/Macintosh/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent)) {
  window.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (
      !(a instanceof HTMLAnchorElement) ||
      e.defaultPrevented ||
      e.button !== 0 ||
      !/^https?:$/.test(a.protocol) ||
      a.origin === location.origin
    )
      return;
    e.preventDefault();
    openExternal(a.href);
  });
}

if (import.meta.hot) {
  const nav = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  const log = (ev: string) =>
    navigator.sendBeacon(
      '/__log',
      JSON.stringify({
        ev,
        nav,
        ua: /; wv\)/.test(navigator.userAgent) ? 'app' : 'browser',
        w: innerWidth,
        up: Math.round(performance.now() / 1000),
      }),
    );
  log('load');
  Object.assign(window, { avlog: log });
  document.addEventListener('visibilitychange', () => log(document.visibilityState));
  addEventListener('pagehide', (e: PageTransitionEvent) => log(`pagehide persisted=${e.persisted}`));
  addEventListener('pageshow', (e: PageTransitionEvent) => e.persisted && log('pageshow bfcache'));
  import.meta.hot.on('vite:beforeFullReload', () => log('vite full-reload'));
  import.meta.hot.on('vite:ws:disconnect', () => log('vite ws lost'));
}

if (!isDesign) connect();

// biome-ignore lint/style/noNonNullAssertion: index.html has the root element
const root = createRoot(document.getElementById('root')!);
const render = (body: ReactNode) =>
  root.render(
    <Guard>
      <Suspense fallback={null}>{body}</Suspense>
    </Guard>,
  );
function Failed({ error }: { error: unknown }): never {
  throw error;
}
if (!app) render(<DesignPage />);
else
  app.then(
    ({ App }) => render(<App />),
    (error: unknown) => render(<Failed error={error} />),
  );

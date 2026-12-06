/// <reference types="vite/client" />
import { Suspense, lazy } from 'react';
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

const App = lazy(() => import('./shell/App').then((m) => ({ default: m.App })));

watchStill();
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

const isDesign = /^\/design(\/|$)/.test(location.pathname);
if (!isDesign) connect();

createRoot(document.getElementById('root')!).render(
  <Guard>
    <Suspense fallback={null}>{isDesign ? <DesignPage /> : <App />}</Suspense>
  </Guard>,
);

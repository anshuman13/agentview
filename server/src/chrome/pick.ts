import { call, connected } from './cdp.js';
import { viewers } from './frames.js';
import { watch } from './screencast.js';
import { otherTabs, sendTabs, tabs, view } from './tabs.js';

let picking = 0;
let settled = 0;
let shown = true;
let pickTimer: NodeJS.Timeout | null = null;

async function isVisible(targetId: string) {
  const own = view.watching?.target === targetId ? view.watching.session : null;
  let session = own;
  try {
    session ??= (await call('Target.attachToTarget', { targetId, flatten: true }, undefined, 3000)).sessionId as string;
    const { result } = await call(
      'Runtime.evaluate',
      { expression: 'document.visibilityState', returnByValue: true },
      session,
      3000,
    );
    return result?.value === 'visible';
  } catch {
    return false;
  } finally {
    if (session && !own)
      void call('Target.detachFromTarget', { sessionId: session }).catch(() => {
        /* the tab may have closed meanwhile */
      });
  }
}

export function pick() {
  sendTabs();
  if (pickTimer) clearTimeout(pickTimer);
  pickTimer = setTimeout(() => void choose(), 250);
}

// The first visible tab in list, null when none is, undefined when a newer pick started meanwhile.
async function firstVisible(list: { id: string }[], seq: number) {
  for (const t of list) {
    if (await isVisible(t.id)) return t.id;
    if (seq !== picking) return undefined;
  }
  return null;
}

async function choose() {
  if (!viewers.size || !connected()) return;
  const seq = ++picking;
  const list = otherTabs().sort((a, b) => b.at - a.at);
  let target = view.pinned && tabs.has(view.pinned) ? view.pinned : null;
  if (!target) {
    const found = await firstVisible(list, seq);
    if (found === undefined) return;
    target = found;
  }
  if (!target && view.watching && tabs.has(view.watching.target) && !view.pinned) target = view.watching.target;
  target ??= list[0]?.id ?? null;
  if (seq !== picking) return;
  if (target && target !== view.watching?.target) await watch(target);
  if (seq === picking) settled = seq;
  sendTabs();
}

export async function selectTab(id: unknown) {
  view.pinned = typeof id === 'string' && tabs.has(id) ? id : null;
  if (view.pinned)
    await call('Target.activateTarget', { targetId: view.pinned }).catch(() => {
      /* the tab may have closed meanwhile */
    });
  return pick();
}

// Chrome never handles input sent to a background tab, so the user's click or key brings the watched tab forward.
export function showWatched() {
  if (shown || !view.watching) return;
  shown = true;
  return call('Target.activateTarget', { targetId: view.watching.target }).catch(() => {
    /* the tab may have closed meanwhile */
  });
}

setInterval(async () => {
  if (!viewers.size || !connected() || picking !== settled) return;
  if (!view.watching) return tabs.size && pick();
  const was = shown;
  shown = await isVisible(view.watching.target);
  if (!view.pinned && was && !shown) pick();
}, 2000).unref();

import { readText, saveText } from '../../ui/util';
import { createStore } from '../../ui/hooks/createStore';

const KEY = 'agentview.notify';
export const canNotify = typeof Notification !== 'undefined';
let on = readText(KEY) !== 'off';

const active = () => on && canNotify && Notification.permission === 'granted';
const state = createStore(active());
const changed = () => state.set(active());

function ask() {
  if (on && canNotify && Notification.permission === 'default')
    Promise.resolve(Notification.requestPermission())
      .catch(() => {
        // A refused or failed prompt leaves the permission as it was; changed() reads it either way.
      })
      .finally(changed);
}

globalThis.document?.addEventListener('click', ask, { capture: true, once: true });

export function toggleNotify() {
  on = !active();
  saveText(KEY, on ? 'on' : 'off');
  ask();
  changed();
}

export const useNotify = () => state.use();

export function notify(title: string, body: string, onClick: () => void) {
  if (!active() || document.visibilityState === 'visible') return;
  try {
    const n = new Notification(title, { body });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    // Some browsers only notify from a service worker; the unread mark in the list still shows the reply.
  }
}

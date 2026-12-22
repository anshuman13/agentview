import { existsSync } from 'node:fs';
import path from 'node:path';
import { writeJsonSync } from '../../shared/node/json.js';
import { STATE_DIR } from './config.js';
import { log } from './log.js';

const DESKTOP_ACTIVE_MS = 3 * 60_000;

const PHONE_UA = /Android|iPhone|iPad|iPod/i;

export function isPhone(client: string | null | undefined, userAgent: string | undefined) {
  return client === 'phone' || PHONE_UA.test(userAgent ?? '');
}

// The last time the desktop app connected or sent a command. The menu bar app reports nothing, so a Mac with only the menu bar open counts as away.
export function createPresence(now: () => number = Date.now) {
  let last = 0;
  return {
    touch: () => {
      last = now();
    },
    at: () => last,
  };
}

export function desktopActive(at: number, now = Date.now()) {
  return at > 0 && now - at < DESKTOP_ACTIVE_MS;
}

// Written the first time the phone app connects and kept, so an offline phone still counts as set up.
const PHONE = path.join(STATE_DIR, 'phone-seen.json');

export const phoneSeen = () => existsSync(PHONE);

export function notePhone(now = Date.now()) {
  if (phoneSeen()) return;
  try {
    writeJsonSync(PHONE, { at: now });
  } catch (err) {
    log('phone', 'first connect not saved', err);
  }
}

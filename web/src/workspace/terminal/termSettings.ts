import { readText, save } from '../../ui/util';

export type TermSettings = { copyOnSelect: boolean; scrollback: number };

export const SCROLLBACKS = [5000, 10000];
const KEY = 'agentview.terminal';
const EVENT = 'agentview:term-settings';
const DEFAULTS: TermSettings = { copyOnSelect: false, scrollback: 5000 };

export function parseTermSettings(raw: string | null): TermSettings {
  try {
    const v = JSON.parse(raw ?? '{}');
    return {
      copyOnSelect: v.copyOnSelect === true,
      scrollback: SCROLLBACKS.includes(v.scrollback) ? v.scrollback : DEFAULTS.scrollback,
    };
  } catch {
    return DEFAULTS;
  }
}

export const termSettings = () => parseTermSettings(readText(KEY));

export function setTermSettings(change: Partial<TermSettings>) {
  const next = { ...termSettings(), ...change };
  save(KEY, next);
  window.dispatchEvent(new Event(EVENT));
}

export function onTermSettings(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

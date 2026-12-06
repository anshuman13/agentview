import type { KeyboardEvent } from 'react';
import { send } from '../../app/store';
import { accept, nextMode } from './composerLogic';
import type { useAutocomplete } from './useAutocomplete';
import type { usePromptHistory } from './usePromptHistory';

type Input = {
  text: string;
  full: string;
  mode: string;
  modes: { value: string }[];
  ghost: string;
  ac: ReturnType<typeof useAutocomplete>;
  h: ReturnType<typeof usePromptHistory>;
  apply: (next: string, caret?: number) => void;
  applyFull: (next: string) => void;
  submit: (stop: boolean) => void;
};

export function useComposerKeys({ text, full, mode, modes, ghost, ac, h, apply, applyFull, submit }: Input) {
  const choose = (i: number) => {
    if (!ac.trigger || ac.trigger.kind === 'shell' || !ac.items[i]) return;
    const it = ac.items[i].item;
    const value =
      ac.trigger.kind === 'command'
        ? `/${(it as { name: string }).name}`
        : typeof it === 'object' && 'sessionId' in it
          ? `@chat:${it.sessionId}`
          : `@${it as string}`;
    const r = accept(text, ac.trigger.start, ac.at, value);
    apply(r.text, r.caret);
  };

  const rows = (e: KeyboardEvent<HTMLTextAreaElement>): [boolean, () => void][] => {
    const el = e.currentTarget;
    const k = e.key;
    const onEntry = h.hist !== null && full === h.hist.list[h.hist.index];
    const exact =
      ac.trigger?.kind === 'command' &&
      (ac.items[ac.sel]?.item as { name: string } | undefined)?.name === ac.trigger.query;
    const n = ac.items.length;
    return [
      [ac.open && k === 'ArrowDown', () => ac.setSel((i) => (i + 1) % n)],
      [ac.open && k === 'ArrowUp', () => ac.setSel((i) => (i - 1 + n) % n)],
      [ac.open && k === 'Escape', () => ac.setDismissed(ac.popKey)],
      [ac.open && !e.shiftKey && (k === 'Tab' || (k === 'Enter' && !exact)), () => choose(ac.sel)],
      [k === 'Tab' && e.shiftKey, () => send({ type: 'set_permission_mode', mode: nextMode(modes, mode) })],
      [!!ghost && (k === 'Tab' || k === 'ArrowRight') && el.selectionStart === text.length, () => apply(text + ghost)],
      [
        k === 'ArrowUp' && (text === '' || onEntry) && !text.slice(0, el.selectionStart).includes('\n'),
        () => h.step(1, full, applyFull),
      ],
      [k === 'ArrowDown' && onEntry && !text.slice(el.selectionEnd).includes('\n'), () => h.step(-1, full, applyFull)],
      [k === 'Enter' && !e.shiftKey, () => submit(e.metaKey || e.ctrlKey)],
    ];
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const run = rows(e).find(([hit]) => hit)?.[1];
    if (!run) return;
    e.preventDefault();
    run();
  };

  return { choose, onKeyDown };
}
